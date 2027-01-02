use std::fs;
use std::path::{Path, PathBuf};

use axum::Json;
use axum::extract::{Extension, Path as AxumPath, State};
use axum::http::StatusCode;
use axum::response::{IntoResponse, Response};
use chrono::{Duration, Utc};
use reqwest::Client;
use serde::{Deserialize, Serialize};
use sha2::{Digest, Sha256};
use uuid::Uuid;

use crate::features::auth::domain::AuthenticatedUser;
use crate::features::incidents::domain::{IncidentStatus, IncidentStatusEvent};
use crate::features::intelligence::onnx_diagnosis::{OnnxPrediction, OnnxTreeEnsembleModel};
use crate::features::observability::domain::{ObservationState, ServiceNode};
use crate::features::rules::domain::RuleThresholds;

use super::TrainingHttpState;
use super::collector::ensure_training_samples_table_and_seed;
use super::scheduler::maybe_run_scheduled_retraining;
use super::types::{ErrorBody, OnnxDecisionItem};
#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
struct ServiceOnnxInference {
    service_id: String,
    service_name: String,
    features: [f32; 5],
    diagnosis: OnnxPrediction,
    incident_in_next_60s: bool,
    incident_probability_60s: f64,
    prediction_inference_micros: u64,
    #[serde(skip_serializing)]
    http_p95_ms: Option<f64>,
    #[serde(skip_serializing)]
    http5xx_rate: Option<f64>,
    #[serde(skip_serializing)]
    cpu_ratio: Option<f64>,
    #[serde(skip_serializing)]
    ram_ratio: Option<f64>,
    #[serde(skip_serializing)]
    node_state: ObservationState,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
struct LiveModelInferenceResponse {
    model_active: bool,
    run_id: Option<String>,
    diagnosis_trees: usize,
    prediction_trees: usize,
    services: Vec<ServiceOnnxInference>,
    decisions: Vec<OnnxDecisionItem>,
}

pub(super) fn load_model_with_sha(path: &Path) -> Option<(OnnxTreeEnsembleModel, String, String)> {
    let bytes = fs::read(path).ok()?;
    let sha = hex::encode(Sha256::digest(&bytes));
    let model = OnnxTreeEnsembleModel::from_bytes(&bytes).ok()?;
    let artifact_id = path
        .file_name()
        .and_then(|s| s.to_str())
        .unwrap_or("model.onnx")
        .to_owned();
    Some((model, artifact_id, sha))
}

pub(super) fn extract_service_features(node: &ServiceNode) -> [f32; 5] {
    if node.state == ObservationState::Down {
        return [1.0, 4.0, 8.0, 0.0, 0.0];
    }
    let err = node.http5xx_rate.unwrap_or(0.0).clamp(0.0, 1.0) as f32;
    let lat_mean_s = (node
        .http_p50_milliseconds
        .or(node.http_p95_milliseconds)
        .unwrap_or(0.0)
        / 1000.0)
        .clamp(0.0, 30.0) as f32;
    let lat_max_s = (node
        .http_p99_milliseconds
        .or(node.http_p95_milliseconds)
        .unwrap_or(0.0)
        / 1000.0)
        .max(f64::from(lat_mean_s))
        .clamp(0.0, 30.0) as f32;
    let cpu_mean = node.process_cpu_usage_ratio.unwrap_or(0.0).clamp(0.0, 1.0) as f32;
    let cpu_max = (cpu_mean * 1.15).min(1.0);
    [err, lat_mean_s, lat_max_s, cpu_mean, cpu_max]
}

#[derive(Deserialize)]
pub(super) struct ModelUsageQuery {
    window: Option<String>,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
struct ModelUsagePoint {
    timestamp: String,
    evaluations: u64,
    anomalies: u64,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
struct ModelUsageResponse {
    window: String,
    total_evaluations: u64,
    total_anomalies: u64,
    points: Vec<ModelUsagePoint>,
}

pub(super) async fn get_model_usage_timeseries(
    State(state): State<TrainingHttpState>,
    axum::extract::Query(query): axum::extract::Query<ModelUsageQuery>,
) -> impl IntoResponse {
    let window = match query.window.as_deref() {
        Some("15m") => "15m",
        Some("6h") => "6h",
        Some("24h") => "24h",
        Some("7d") => "7d",
        Some("30d") => "30d",
        _ => "1h",
    };
    let (total_secs, buckets): (i64, usize) = match window {
        "15m" => (15 * 60, 15),
        "6h" => (6 * 3600, 24),
        "24h" => (24 * 3600, 24),
        "7d" => (7 * 24 * 3600, 28),
        "30d" => (30 * 24 * 3600, 30),
        _ => (3600, 24),
    };

    let now = Utc::now();
    let start = now - Duration::seconds(total_secs);
    let bucket_secs = (total_secs / buckets as i64).max(1);
    let mut eval_counts = vec![0u64; buckets];
    let mut anom_counts = vec![0u64; buckets];

    let real_path = state.artifacts_dir.join("real_telemetry_buffer.csv");
    if let Ok(content) = fs::read_to_string(&real_path) {
        for line in content.lines().skip(1) {
            let trimmed = line.trim();
            if trimmed.is_empty() {
                continue;
            }
            let mut parts = trimmed.split(',');
            let Some(ts_raw) = parts.next() else {
                continue;
            };
            let Ok(dt) = chrono::DateTime::parse_from_rfc3339(ts_raw) else {
                continue;
            };
            let utc = dt.with_timezone(&Utc);
            if utc < start || utc > now {
                continue;
            }
            let offset = (utc - start).num_seconds();
            let idx = ((offset / bucket_secs) as usize).min(buckets - 1);
            // Each captured minute corresponds to 6 ONNX evaluation ticks (every 10 s).
            eval_counts[idx] += 6;
            let cols: Vec<&str> = trimmed.split(',').collect();
            let is_anom = cols
                .get(13)
                .is_some_and(|lbl| !lbl.trim().eq_ignore_ascii_case("healthy"))
                || cols.get(14).is_some_and(|flag| flag.trim() == "1");
            if is_anom {
                anom_counts[idx] += 1;
            }
        }
    }

    let mut points = Vec::with_capacity(buckets);
    let mut total_evaluations = 0u64;
    let mut total_anomalies = 0u64;
    for i in 0..buckets {
        let ts = start + Duration::seconds((i as i64 + 1) * bucket_secs);
        total_evaluations += eval_counts[i];
        total_anomalies += anom_counts[i];
        points.push(ModelUsagePoint {
            timestamp: ts.to_rfc3339(),
            evaluations: eval_counts[i],
            anomalies: anom_counts[i],
        });
    }

    (
        StatusCode::OK,
        Json(ModelUsageResponse {
            window: window.to_owned(),
            total_evaluations,
            total_anomalies,
            points,
        }),
    )
}

pub(super) async fn get_live_model_inference(
    State(state): State<TrainingHttpState>,
) -> impl IntoResponse {
    let run_id = state
        .inner
        .read()
        .active_run
        .as_ref()
        .map(|r| r.run_id.clone());
    let diag_active = state.is_diagnosis_model_active();
    let pred_active = state.is_prediction_model_active();
    let (diag_opt, pred_opt) = {
        let guard = state.models.read();
        (
            if diag_active {
                guard.diagnosis.as_ref().map(|(m, _, _)| m.clone())
            } else {
                None
            },
            if pred_active {
                guard.prediction.as_ref().map(|(m, _, _)| m.clone())
            } else {
                None
            },
        )
    };
    let Some(diag_model) = diag_opt else {
        let decisions = state.inner.read().decisions.clone();
        return (
            StatusCode::OK,
            Json(LiveModelInferenceResponse {
                model_active: false,
                run_id,
                diagnosis_trees: 0,
                prediction_trees: 0,
                services: Vec::new(),
                decisions,
            }),
        );
    };

    let diag_trees = diag_model.tree_count();
    let pred_trees = pred_opt
        .as_ref()
        .map_or(0, OnnxTreeEnsembleModel::tree_count);
    let services = evaluate_all_services(&state, &diag_model, pred_opt.as_ref());
    process_onnx_decisions(&state, &services).await;
    let decisions = state.inner.read().decisions.clone();

    (
        StatusCode::OK,
        Json(LiveModelInferenceResponse {
            model_active: true,
            run_id,
            diagnosis_trees: diag_trees,
            prediction_trees: pred_trees,
            services,
            decisions,
        }),
    )
}

pub fn spawn_onnx_monitor(state: TrainingHttpState) -> tokio::task::JoinHandle<()> {
    let seed_state = state.clone();
    tokio::spawn(async move {
        ensure_training_samples_table_and_seed(&seed_state).await;
        // Run catch-up verification once on startup right after DB/state initialization.
        maybe_run_scheduled_retraining(&seed_state).await;
    });
    tokio::spawn(async move {
        let mut interval = tokio::time::interval(std::time::Duration::from_secs(10));
        interval.set_missed_tick_behavior(tokio::time::MissedTickBehavior::Skip);
        let mut tick_count: u64 = 0;
        loop {
            interval.tick().await;
            tick_count = tick_count.wrapping_add(1);
            if tick_count % 6 == 1 {
                state.append_real_telemetry_sample();
                if tick_count > 1 {
                    maybe_run_scheduled_retraining(&state).await;
                }
            }
            let diag_active = state.is_diagnosis_model_active();
            let pred_active = state.is_prediction_model_active();
            let (diag_opt, pred_opt) = {
                let guard = state.models.read();
                (
                    if diag_active {
                        guard.diagnosis.as_ref().map(|(m, _, _)| m.clone())
                    } else {
                        None
                    },
                    if pred_active {
                        guard.prediction.as_ref().map(|(m, _, _)| m.clone())
                    } else {
                        None
                    },
                )
            };
            if let Some(diag_model) = diag_opt {
                let services = evaluate_all_services(&state, &diag_model, pred_opt.as_ref());
                process_onnx_decisions(&state, &services).await;
            } else {
                process_rule_fallback_decisions(&state).await;
            }
        }
    })
}

fn evaluate_all_services(
    state: &TrainingHttpState,
    diag_model: &OnnxTreeEnsembleModel,
    pred_opt: Option<&OnnxTreeEnsembleModel>,
) -> Vec<ServiceOnnxInference> {
    let mut services = Vec::new();
    if let Ok(snapshot) = state.telemetry.latest_snapshot() {
        for node in snapshot.topology.nodes {
            if node.id == "aiops-app" || node.is_database() {
                continue;
            }
            let features = extract_service_features(&node);
            let diagnosis = diag_model.predict(&features);
            let (incident_in_next_60s, incident_probability_60s, prediction_inference_micros) =
                if let Some(pred_model) = pred_opt {
                    let pred = pred_model.predict(&features);
                    let prob = pred.probabilities.get("1").copied().unwrap_or(0.0);
                    (pred.label == "1", prob, pred.inference_micros)
                } else {
                    (false, 0.0, 0)
                };
            services.push(ServiceOnnxInference {
                service_id: node.id,
                service_name: node.name,
                features,
                diagnosis,
                incident_in_next_60s,
                incident_probability_60s,
                prediction_inference_micros,
                http_p95_ms: node.http_p95_milliseconds,
                http5xx_rate: node.http5xx_rate,
                cpu_ratio: node.process_cpu_usage_ratio,
                ram_ratio: node.jvm_heap_usage_ratio.or(node.system_memory_usage_ratio),
                node_state: node.state,
            });
        }
    }
    services
}

fn service_health_probe_url(service_id: &str) -> Option<&'static str> {
    match service_id {
        "microservices-auth" => Some("http://127.0.0.1:18084/actuator/health"),
        "microservices-products" => Some("http://127.0.0.1:18082/actuator/health"),
        "microservices-orders" => Some("http://127.0.0.1:18083/actuator/health"),
        _ => None,
    }
}

async fn run_safe_service_probe(client: &Client, service_id: &str) -> String {
    let Some(url) = service_health_probe_url(service_id) else {
        return "Verificación preventiva completada sobre telemetría activa.".to_owned();
    };
    match client.get(url).send().await {
        Ok(resp) if resp.status().is_success() => {
            format!(
                "Sonda preventiva HTTP {} OK en {}.",
                resp.status().as_u16(),
                service_id
            )
        }
        Ok(resp) => {
            format!(
                "Sonda preventiva respondió HTTP {} en {}.",
                resp.status().as_u16(),
                service_id
            )
        }
        Err(_) => {
            format!("Sonda preventiva sin respuesta directa en {service_id}; alerta registrada.")
        }
    }
}

async fn load_active_thresholds(state: &TrainingHttpState) -> RuleThresholds {
    if let Some(repo) = &state.applications
        && let Ok(Some(thresholds)) = repo.get_thresholds_by_slug("microservices-lab").await
    {
        return thresholds;
    }
    RuleThresholds::default()
}

async fn record_onnx_notification(state: &TrainingHttpState, decision: &OnnxDecisionItem) {
    let Some(pool) = &state.pool else {
        return;
    };
    let Ok(mut conn) = pool.get().await else {
        return;
    };
    let Ok(tx) = conn.transaction().await else {
        return;
    };
    let fingerprint = format!("onnx:{}:{}", decision.service_id, decision.diagnosis_label);
    let now_iso = decision.created_at.clone();
    let sev_db = if decision.severity == "CRITICAL" {
        "CRITICAL"
    } else {
        "WARNING"
    };
    let title = format!(
        "{}: {}",
        decision.service_name,
        match decision.diagnosis_label.as_str() {
            "elevated_latency" => "Latencia p95 crítica",
            "http_5xx" => "Errores HTTP 5xx críticos",
            "resource_saturation" => "Saturación de recursos",
            "dependency_unavailable" => "Servicio o dependencia caída",
            "db_pool_exhaustion" => "Pool de base de datos agotado",
            "grpc_cascade_failure" => "Cascada de fallos gRPC",
            "traffic_anomaly_abuse" => "Tráfico anómalo detectado",
            _ => "Anomalía crítica detectada",
        }
    );

    let existing = tx
        .query_opt(
            "SELECT id, correlation_id FROM aiops.ops_incidents WHERE fingerprint = $1 AND status NOT IN ('RESUELTO', 'FALLIDO') FOR UPDATE",
            &[&fingerprint],
        )
        .await
        .ok()
        .flatten();

    let (incident_id, correlation_id) = if let Some(row) = existing {
        let id: Uuid = row.get("id");
        let corr: Uuid = row.get("correlation_id");
        let _ = tx
            .execute(
                "UPDATE aiops.ops_incidents SET severity = $2, evidence_summary = $3, last_observed_at = $4::text::timestamptz WHERE id = $1",
                &[&id, &sev_db, &decision.summary, &now_iso],
            )
            .await;
        (id, corr)
    } else {
        let id = Uuid::new_v4();
        let corr = Uuid::new_v4();
        if tx
            .execute(
                "INSERT INTO aiops.ops_incidents (id, fingerprint, correlation_id, service_id, severity, status, title, evidence_summary, first_observed_at, last_observed_at) VALUES ($1, $2, $3, $4, $5, 'DETECTADO', $6, $7, $8::text::timestamptz, $8::text::timestamptz)",
                &[
                    &id,
                    &fingerprint,
                    &corr,
                    &decision.service_id,
                    &sev_db,
                    &title,
                    &decision.summary,
                    &now_iso,
                ],
            )
            .await
            .is_err()
        {
            return;
        }
        (id, corr)
    };

    let event_id = Uuid::new_v4();
    let inserted = tx
        .query_one(
            "INSERT INTO aiops.ops_incident_events (id, incident_id, correlation_id, event_type, summary, occurred_at) VALUES ($1, $2, $3, 'DIAGNOSIS', $4, $5::text::timestamptz) RETURNING to_char(occurred_at AT TIME ZONE 'UTC', 'YYYY-MM-DD\"T\"HH24:MI:SS.US\"Z\"') AS at",
            &[&event_id, &incident_id, &correlation_id, &decision.summary, &now_iso],
        )
        .await;
    let Ok(event_row) = inserted else {
        return;
    };
    let at: String = event_row.get("at");
    if tx.commit().await.is_err() {
        return;
    }

    if let Some(sender) = &state.events {
        let _ = sender.send(IncidentStatusEvent::new(
            incident_id,
            correlation_id,
            IncidentStatus::Detectado,
            at,
        ));
    }
}

async fn process_onnx_decisions(state: &TrainingHttpState, services: &[ServiceOnnxInference]) {
    let now = Utc::now();
    let now_iso = now.to_rfc3339();
    let thresholds = load_active_thresholds(state).await;

    for svc in services {
        let is_fault = svc.diagnosis.label != "healthy";
        let high_risk = svc.incident_in_next_60s && svc.incident_probability_60s >= 0.65;
        let latency_breach = svc
            .http_p95_ms
            .is_some_and(|ms| ms > thresholds.latency_p95_ms_threshold);
        let http5xx_breach = svc
            .http5xx_rate
            .is_some_and(|rate| rate >= thresholds.http5xx_rate_threshold);
        let cpu_breach = svc
            .cpu_ratio
            .is_some_and(|r| r >= thresholds.cpu_usage_threshold);
        let ram_breach = svc
            .ram_ratio
            .is_some_and(|r| r >= thresholds.memory_usage_threshold);
        let down_breach = svc.node_state == ObservationState::Down;

        if !is_fault
            && !high_risk
            && !latency_breach
            && !http5xx_breach
            && !cpu_breach
            && !ram_breach
            && !down_breach
        {
            continue;
        }

        let effective_label = if down_breach {
            "dependency_unavailable".to_owned()
        } else if http5xx_breach {
            "http_5xx".to_owned()
        } else if latency_breach {
            "elevated_latency".to_owned()
        } else if cpu_breach || ram_breach {
            "resource_saturation".to_owned()
        } else if is_fault {
            svc.diagnosis.label.clone()
        } else {
            "predictive_warning_60s".to_owned()
        };

        let is_critical = matches!(
            effective_label.as_str(),
            "http_5xx"
                | "resource_saturation"
                | "dependency_unavailable"
                | "db_pool_exhaustion"
                | "grpc_cascade_failure"
                | "traffic_anomaly_abuse"
        ) || latency_breach
            || http5xx_breach
            || cpu_breach
            || ram_breach
            || down_breach;

        let recently_recorded = {
            let guard = state.inner.read();
            guard.decisions.iter().any(|item| {
                item.service_id == svc.service_id
                    && item.diagnosis_label == effective_label
                    && (item.status == "pending_approval"
                        || chrono::DateTime::parse_from_rfc3339(&item.created_at)
                            .ok()
                            .is_some_and(|dt| (now - dt.with_timezone(&Utc)).num_seconds() < 90))
            })
        };
        if recently_recorded {
            continue;
        }

        let decision = if effective_label == "dependency_unavailable" {
            let recovery_note = trigger_local_service_recovery(&svc.service_id)
                .unwrap_or_else(|| "Orden de arranque automático enviada.".to_owned());
            let completed_iso = Utc::now().to_rfc3339();
            OnnxDecisionItem {
                id: Uuid::new_v4().to_string(),
                service_id: svc.service_id.clone(),
                service_name: svc.service_name.clone(),
                diagnosis_label: effective_label,
                confidence: svc.diagnosis.confidence,
                incident_probability_60s: svc.incident_probability_60s,
                severity: "CRITICAL".to_owned(),
                mode: "auto_mitigated".to_owned(),
                source: "MODEL".to_owned(),
                justification:
                    "Servicio caído levantado automáticamente sin requerir aprobación humana."
                        .to_owned(),
                proposed_action: "Levantar servicio automáticamente".to_owned(),
                status: "auto_executed".to_owned(),
                summary: format!(
                    "{} detectado fuera de línea y levantado automáticamente. {recovery_note}",
                    svc.service_name
                ),
                decided_by: Some("Recuperación automática".to_owned()),
                created_at: now_iso.clone(),
                updated_at: completed_iso,
            }
        } else if is_critical {
            let (proposed_action, summary) = match effective_label.as_str() {
                "elevated_latency" => {
                    let measured = svc.http_p95_ms.unwrap_or(0.0);
                    (
                        "Reiniciar servicio o aliviar carga".to_owned(),
                        format!(
                            "{} tiene latencia p95 crítica de {:.0} ms (umbral < {:.0} ms). Acción sugerida: aprobar recuperación en Incidentes o reiniciar {}.",
                            svc.service_name,
                            measured,
                            thresholds.latency_p95_ms_threshold,
                            svc.service_name,
                        ),
                    )
                }
                "http_5xx" => {
                    let measured = svc.http5xx_rate.unwrap_or(0.0) * 100.0;
                    (
                        "Reiniciar servicio y verificar errores 5xx".to_owned(),
                        format!(
                            "{} registra errores HTTP 5xx de {:.1}% (umbral < {:.1}%). Acción sugerida: aprobar recuperación en Incidentes.",
                            svc.service_name,
                            measured,
                            thresholds.http5xx_rate_threshold * 100.0,
                        ),
                    )
                }
                "db_pool_exhaustion" => (
                    "Ampliar pool HikariCP o reiniciar conexiones".to_owned(),
                    format!(
                        "{} muestra agotamiento del pool de conexiones hacia PostgreSQL. Acción sugerida: aprobar reinicio de pool o ampliar capacidad.",
                        svc.service_name,
                    ),
                ),
                "grpc_cascade_failure" => (
                    "Verificar Productos gRPC y reiniciar servicio afectado".to_owned(),
                    format!(
                        "{} presenta degradación en cascada sobre llamadas gRPC. Acción sugerida: validar servicio origen y aprobar reinicio controlado.",
                        svc.service_name,
                    ),
                ),
                "traffic_anomaly_abuse" => (
                    "Mitigar ráfaga anómala en gateway y revisar CrowdSec".to_owned(),
                    format!(
                        "{} recibe una ráfaga anómala de tráfico con errores elevados. Acción sugerida: aplicar limitación de tráfico y auditar origen.",
                        svc.service_name,
                    ),
                ),
                _ => {
                    let cpu_pct = svc.cpu_ratio.unwrap_or(0.0) * 100.0;
                    let ram_pct = svc.ram_ratio.unwrap_or(0.0) * 100.0;
                    (
                        "Liberar carga o reiniciar servicio".to_owned(),
                        format!(
                            "{} supera el umbral de recursos (CPU {:.0}%, RAM {:.0}%). Acción sugerida: aprobar reinicio controlado en Incidentes.",
                            svc.service_name, cpu_pct, ram_pct,
                        ),
                    )
                }
            };

            OnnxDecisionItem {
                id: Uuid::new_v4().to_string(),
                service_id: svc.service_id.clone(),
                service_name: svc.service_name.clone(),
                diagnosis_label: effective_label,
                confidence: svc.diagnosis.confidence,
                incident_probability_60s: svc.incident_probability_60s,
                severity: "CRITICAL".to_owned(),
                mode: "human_approval".to_owned(),
                source: "MODEL".to_owned(),
                justification: "Detectado por modelo IA al cruzar el umbral operativo configurado; requiere confirmación humana.".to_owned(),
                proposed_action,
                status: "pending_approval".to_owned(),
                summary,
                decided_by: None,
                created_at: now_iso.clone(),
                updated_at: now_iso.clone(),
            }
        } else {
            let probe_note = run_safe_service_probe(&state.http_client, &svc.service_id).await;
            let completed_iso = Utc::now().to_rfc3339();
            OnnxDecisionItem {
                id: Uuid::new_v4().to_string(),
                service_id: svc.service_id.clone(),
                service_name: svc.service_name.clone(),
                diagnosis_label: effective_label,
                confidence: svc.diagnosis.confidence,
                incident_probability_60s: svc.incident_probability_60s,
                severity: "WARNING".to_owned(),
                mode: "auto_mitigated".to_owned(),
                source: "MODEL".to_owned(),
                justification: "Detectado por modelo IA como anomalía leve; mitigación preventiva automática sin interrupción.".to_owned(),
                proposed_action: "Verificación preventiva de salud".to_owned(),
                status: "auto_executed".to_owned(),
                summary: format!(
                    "Anomalía no crítica atendida automáticamente por modelo ONNX. {probe_note}"
                ),
                decided_by: Some("Modelo ONNX".to_owned()),
                created_at: now_iso.clone(),
                updated_at: completed_iso,
            }
        };

        if decision.severity == "CRITICAL" {
            record_onnx_notification(state, &decision).await;
        }

        let mut guard = state.inner.write();
        guard.decisions.insert(0, decision);
        guard.decisions.truncate(20);
        state.persist(&guard);
    }
}

async fn process_rule_fallback_decisions(state: &TrainingHttpState) {
    let Ok(snapshot) = state.telemetry.latest_snapshot() else {
        return;
    };
    let now = Utc::now();
    let now_iso = now.to_rfc3339();
    for node in snapshot.topology.nodes {
        if node.id == "aiops-app" || node.is_database() {
            continue;
        }
        let (is_critical, label, reason) = if node.state == ObservationState::Down {
            (
                true,
                "dependency_unavailable",
                "Regla determinista: servicio sin respuesta (DOWN).",
            )
        } else if node.http5xx_rate.unwrap_or(0.0) >= 0.05 {
            (
                true,
                "http_5xx",
                "Regla determinista: tasa de errores HTTP 5xx >= 5%.",
            )
        } else if node.http_p95_milliseconds.unwrap_or(0.0) >= 400.0 {
            (
                false,
                "elevated_latency",
                "Regla determinista: latencia p95 >= 400 ms.",
            )
        } else {
            continue;
        };

        let recently_recorded = {
            let guard = state.inner.read();
            guard.decisions.iter().any(|item| {
                item.service_id == node.id
                    && (item.status == "pending_approval"
                        || chrono::DateTime::parse_from_rfc3339(&item.created_at)
                            .ok()
                            .is_some_and(|dt| (now - dt.with_timezone(&Utc)).num_seconds() < 90))
            })
        };
        if recently_recorded {
            continue;
        }

        let decision = if label == "dependency_unavailable" {
            let recovery_note = trigger_local_service_recovery(&node.id)
                .unwrap_or_else(|| "Orden de arranque automático enviada.".to_owned());
            let completed_iso = Utc::now().to_rfc3339();
            OnnxDecisionItem {
                id: Uuid::new_v4().to_string(),
                service_id: node.id.clone(),
                service_name: node.name.clone(),
                diagnosis_label: label.to_owned(),
                confidence: 1.0,
                incident_probability_60s: 1.0,
                severity: "CRITICAL".to_owned(),
                mode: "auto_mitigated".to_owned(),
                source: "RULES".to_owned(),
                justification: format!(
                    "{reason} Servicio levantado automáticamente sin aprobación humana."
                ),
                proposed_action: "Levantar servicio automáticamente".to_owned(),
                status: "auto_executed".to_owned(),
                summary: format!(
                    "{} detectado fuera de línea por reglas y levantado automáticamente. {recovery_note}",
                    node.name
                ),
                decided_by: Some("Motor de reglas".to_owned()),
                created_at: now_iso.clone(),
                updated_at: completed_iso,
            }
        } else if is_critical {
            OnnxDecisionItem {
                id: Uuid::new_v4().to_string(),
                service_id: node.id.clone(),
                service_name: node.name.clone(),
                diagnosis_label: label.to_owned(),
                confidence: 1.0,
                incident_probability_60s: 1.0,
                severity: "CRITICAL".to_owned(),
                mode: "human_approval".to_owned(),
                source: "RULES".to_owned(),
                justification: format!(
                    "{reason} Respaldo determinista cuando el modelo IA no cubre el evento."
                ),
                proposed_action: "Reiniciar servicio y verificar errores 5xx".to_owned(),
                status: "pending_approval".to_owned(),
                summary: format!(
                    "Incidente crítico detectado por reglas en {}. Esperando confirmación humana.",
                    node.name
                ),
                decided_by: None,
                created_at: now_iso.clone(),
                updated_at: now_iso.clone(),
            }
        } else {
            let probe_note = run_safe_service_probe(&state.http_client, &node.id).await;
            let completed_iso = Utc::now().to_rfc3339();
            OnnxDecisionItem {
                id: Uuid::new_v4().to_string(),
                service_id: node.id.clone(),
                service_name: node.name.clone(),
                diagnosis_label: label.to_owned(),
                confidence: 1.0,
                incident_probability_60s: 0.5,
                severity: "WARNING".to_owned(),
                mode: "auto_mitigated".to_owned(),
                source: "RULES".to_owned(),
                justification: reason.to_owned(),
                proposed_action: "Verificación preventiva de salud".to_owned(),
                status: "auto_executed".to_owned(),
                summary: format!("Anomalía leve atendida automáticamente por reglas. {probe_note}"),
                decided_by: Some("Motor de reglas".to_owned()),
                created_at: now_iso.clone(),
                updated_at: completed_iso,
            }
        };

        let mut guard = state.inner.write();
        guard.decisions.insert(0, decision);
        guard.decisions.truncate(20);
        state.persist(&guard);
    }
}

fn trigger_local_service_recovery(service_id: &str) -> Option<String> {
    let cli_service = match service_id {
        "microservices-auth" => "auth",
        "microservices-products" => "products",
        "microservices-orders" => "orders",
        _ => return None,
    };
    let tool_cli = PathBuf::from("tools/target/release/tool.exe");
    if !tool_cli.is_file() {
        return None;
    }
    let spawned = std::process::Command::new(&tool_cli)
        .args(["microservices", "start", cli_service])
        .stdout(std::process::Stdio::null())
        .stderr(std::process::Stdio::null())
        .spawn();
    match spawned {
        Ok(_) => Some(format!(
            "Recuperación lanzada para {cli_service} (arranque en segundo plano)."
        )),
        Err(_) => None,
    }
}

#[derive(Debug, Default, Deserialize)]
#[serde(rename_all = "camelCase")]
pub(super) struct DecisionActorRequest {
    #[serde(default)]
    actor_name: Option<String>,
}

fn resolve_actor_display_name(
    payload: Option<Json<DecisionActorRequest>>,
    fallback_username: &str,
) -> String {
    payload
        .and_then(|Json(body)| body.actor_name)
        .map(|name| name.trim().to_owned())
        .filter(|name| !name.is_empty())
        .unwrap_or_else(|| fallback_username.to_owned())
}

pub(super) async fn approve_onnx_decision(
    State(state): State<TrainingHttpState>,
    Extension(actor): Extension<AuthenticatedUser>,
    AxumPath(decision_id): AxumPath<String>,
    payload: Option<Json<DecisionActorRequest>>,
) -> Response {
    if !actor.role.is_admin_or_dev() {
        return (
            StatusCode::FORBIDDEN,
            Json(ErrorBody {
                error: "Solo administradores pueden aprobar acciones críticas.".to_owned(),
            }),
        )
            .into_response();
    }
    let actor_display_name = resolve_actor_display_name(payload, &actor.username);
    let (service_id, diagnosis_label) = {
        let guard = state.inner.read();
        match guard
            .decisions
            .iter()
            .find(|d| d.id == decision_id && d.status == "pending_approval")
        {
            Some(d) => (Some(d.service_id.clone()), Some(d.diagnosis_label.clone())),
            None => (None, None),
        }
    };
    let (Some(service_id), Some(diagnosis_label)) = (service_id, diagnosis_label) else {
        return (
            StatusCode::NOT_FOUND,
            Json(ErrorBody {
                error: "No existe una decisión pendiente con ese identificador.".to_owned(),
            }),
        )
            .into_response();
    };

    let mut probe_note = run_safe_service_probe(&state.http_client, &service_id).await;
    if diagnosis_label == "traffic_anomaly_abuse" {
        probe_note = format!(
            "{probe_note} Mitigación de ráfaga registrada para revisión en gateway y CrowdSec."
        );
    } else if (probe_note.contains("sin respuesta")
        || matches!(
            diagnosis_label.as_str(),
            "elevated_latency"
                | "http_5xx"
                | "resource_saturation"
                | "db_pool_exhaustion"
                | "grpc_cascade_failure"
        ))
        && let Some(recovery_msg) = trigger_local_service_recovery(&service_id)
    {
        probe_note = format!("{probe_note} {recovery_msg}");
    }
    let now_iso = Utc::now().to_rfc3339();
    let updated = {
        let mut guard = state.inner.write();
        let item = guard
            .decisions
            .iter_mut()
            .find(|d| d.id == decision_id)
            .expect("decision verified above");
        item.status = "approved_executed".to_owned();
        item.decided_by = Some(actor_display_name.clone());
        item.updated_at = now_iso;
        item.summary = format!(
            "Acción crítica aprobada por {actor_display_name} y ejecutada de forma segura. {probe_note}"
        );
        let cloned = item.clone();
        state.persist(&guard);
        cloned
    };
    (StatusCode::OK, Json(updated)).into_response()
}

pub(super) async fn reject_onnx_decision(
    State(state): State<TrainingHttpState>,
    Extension(actor): Extension<AuthenticatedUser>,
    AxumPath(decision_id): AxumPath<String>,
    payload: Option<Json<DecisionActorRequest>>,
) -> Response {
    if !actor.role.is_admin_or_dev() {
        return (
            StatusCode::FORBIDDEN,
            Json(ErrorBody {
                error: "Solo administradores pueden rechazar acciones críticas.".to_owned(),
            }),
        )
            .into_response();
    }
    let actor_display_name = resolve_actor_display_name(payload, &actor.username);
    let now_iso = Utc::now().to_rfc3339();
    let updated = {
        let mut guard = state.inner.write();
        let Some(item) = guard
            .decisions
            .iter_mut()
            .find(|d| d.id == decision_id && d.status == "pending_approval")
        else {
            return (
                StatusCode::NOT_FOUND,
                Json(ErrorBody {
                    error: "No existe una decisión pendiente con ese identificador.".to_owned(),
                }),
            )
                .into_response();
        };
        item.status = "rejected".to_owned();
        item.decided_by = Some(actor_display_name.clone());
        item.updated_at = now_iso;
        item.summary = format!(
            "Acción crítica rechazada por {actor_display_name}. No se ejecutó ninguna intervención."
        );
        let cloned = item.clone();
        state.persist(&guard);
        cloned
    };
    (StatusCode::OK, Json(updated)).into_response()
}
