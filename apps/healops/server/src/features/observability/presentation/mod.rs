use std::{
    collections::{BTreeMap, HashMap},
    fs,
    path::PathBuf,
    process::Command,
    sync::{Arc, Mutex, OnceLock},
    time::{Duration, Instant, SystemTime, UNIX_EPOCH},
};

use axum::{
    Extension, Json, Router,
    extract::{Path, Query, State},
    http::StatusCode,
    response::{IntoResponse, Response},
    routing::{get, post},
};
use chrono::{DateTime, Utc};
use deadpool_postgres::Pool;
use serde::{Deserialize, Serialize};
use uuid::Uuid;

use crate::features::{
    auth::domain::AuthenticatedUser,
    observability::{
        application::ports::{TelemetryReadError, TelemetrySnapshotSource},
        domain::{
            MetricPoint, ObservationState, ServiceEdge, ServiceNode, ServiceTopology,
            TelemetryOverview,
        },
    },
};

#[derive(Clone)]
struct ObservabilityState {
    source: Arc<dyn TelemetrySnapshotSource>,
    pool: Option<Pool>,
    warmup_started_at: Arc<Mutex<HashMap<Uuid, DateTime<Utc>>>>,
}

/// Builds the existing AIOps observability endpoints from a telemetry port.
pub fn router(source: Arc<dyn TelemetrySnapshotSource>) -> Router {
    build_router(ObservabilityState {
        source,
        pool: None,
        warmup_started_at: Arc::new(Mutex::new(HashMap::new())),
    })
}

/// Builds the observability endpoints backed by PostgreSQL for 24h recovery tracking.
pub fn router_with_pool(source: Arc<dyn TelemetrySnapshotSource>, pool: Pool) -> Router {
    build_router(ObservabilityState {
        source,
        pool: Some(pool),
        warmup_started_at: Arc::new(Mutex::new(HashMap::new())),
    })
}

fn build_router(state: ObservabilityState) -> Router {
    Router::new()
        .route("/api/v1/observability/overview", get(overview))
        .route("/api/v1/observability/history", get(observability_history))
        .route("/api/v1/observability/databases", get(databases_metrics))
        .route(
            "/api/v1/observability/services-history",
            get(services_history),
        )
        .route("/api/v1/services", get(topology))
        .route("/api/v1/services/runtime-info", get(services_runtime_info))
        .route(
            "/api/v1/services/{service_id}/actions",
            post(service_action),
        )
        .route("/api/v1/services/{service_id}/probe", post(probe_service))
        .with_state(state)
}

async fn count_recoveries_24h(pool: &Pool) -> Option<u32> {
    let client = pool.get().await.ok()?;
    let now_ms = SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map_or(0_i64, |d| i64::try_from(d.as_millis()).unwrap_or(i64::MAX));
    let cutoff_ms = now_ms.saturating_sub(86_400_000);
    let row = client
        .query_one(
            "SELECT (
                (SELECT COUNT(*) FROM aiops.recovery_dispatches
                 WHERE state IN ('RESTART_ACKNOWLEDGED', 'RECOVERY_VERIFIED')
                   AND changed_at_ms >= $1)
                +
                (SELECT COUNT(*) FROM aiops.service_recovery_log
                 WHERE action IN ('START', 'RESTART')
                   AND occurred_at >= NOW() - INTERVAL '24 hours')
            )::BIGINT",
            &[&cutoff_ms],
        )
        .await
        .ok()?;
    let total: i64 = row.get(0);
    u32::try_from(total.max(0)).ok()
}

const DEFAULT_WARMUP_BASELINE_SECONDS: f64 = 45.0;

async fn resolve_active_application_id(pool: &Pool) -> Option<Uuid> {
    let client = pool.get().await.ok()?;
    let row = client
        .query_opt(
            "SELECT id FROM aiops.supervised_applications
             WHERE enabled = TRUE
             ORDER BY updated_at DESC
             LIMIT 1",
            &[],
        )
        .await
        .ok()??;
    Some(row.get(0))
}

async fn track_and_estimate_warmup(
    pool: &Pool,
    tracker: &Mutex<HashMap<Uuid, DateTime<Utc>>>,
    is_warming_up: bool,
) -> Option<WarmupEstimateResponse> {
    let app_id = resolve_active_application_id(pool).await?;
    let now = Utc::now();

    if !is_warming_up {
        let finished_started_at = {
            let mut guard = tracker.lock().ok()?;
            guard.remove(&app_id)
        };
        if let Some(started_at) = finished_started_at {
            let duration_seconds = (now - started_at).num_milliseconds().max(0) as f64 / 1000.0;
            if (1.0..=3600.0).contains(&duration_seconds)
                && let Ok(client) = pool.get().await
            {
                let id = Uuid::new_v4();
                let _ = client
                    .execute(
                        "INSERT INTO aiops.application_warmup_history (
                            id, application_id, started_at, ready_at, duration_seconds
                        ) VALUES ($1, $2, $3, $4, $5)",
                        &[&id, &app_id, &started_at, &now, &duration_seconds],
                    )
                    .await;
            }
        }
        return None;
    }

    let started_at = {
        let mut guard = tracker.lock().ok()?;
        *guard.entry(app_id).or_insert(now)
    };
    let elapsed_seconds = (now - started_at).num_milliseconds().max(0) as f64 / 1000.0;

    let (historical_samples, avg_seconds, last_warmup_seconds) = match pool.get().await {
        Ok(client) => match client
            .query_one(
                "SELECT
                    (SELECT COUNT(*)::BIGINT
                     FROM aiops.application_warmup_history
                     WHERE application_id = $1) AS total_samples,
                    (SELECT AVG(duration_seconds)::DOUBLE PRECISION
                     FROM (
                         SELECT duration_seconds
                         FROM aiops.application_warmup_history
                         WHERE application_id = $1
                         ORDER BY created_at DESC
                         LIMIT 10
                     ) recent) AS avg_seconds,
                    (SELECT duration_seconds::DOUBLE PRECISION
                     FROM aiops.application_warmup_history
                     WHERE application_id = $1
                     ORDER BY created_at DESC
                     LIMIT 1) AS last_seconds",
                &[&app_id],
            )
            .await
        {
            Ok(row) => (
                row.get::<_, i64>(0),
                row.get::<_, Option<f64>>(1),
                row.get::<_, Option<f64>>(2),
            ),
            Err(_) => (0, None, None),
        },
        Err(_) => (0, None, None),
    };

    let estimated_total_seconds = avg_seconds
        .unwrap_or(DEFAULT_WARMUP_BASELINE_SECONDS)
        .clamp(5.0, 600.0);
    let remaining_seconds = (estimated_total_seconds - elapsed_seconds).max(0.0);
    let progress_percent = if elapsed_seconds >= estimated_total_seconds {
        96.0
    } else {
        (elapsed_seconds / estimated_total_seconds * 100.0).clamp(2.0, 96.0)
    };

    Some(WarmupEstimateResponse {
        application_id: app_id,
        is_warming_up: true,
        elapsed_seconds: (elapsed_seconds * 10.0).round() / 10.0,
        estimated_total_seconds: (estimated_total_seconds * 10.0).round() / 10.0,
        remaining_seconds: (remaining_seconds * 10.0).round() / 10.0,
        progress_percent: (progress_percent * 10.0).round() / 10.0,
        historical_samples,
        last_warmup_seconds: last_warmup_seconds.map(|v| (v * 10.0).round() / 10.0),
    })
}

async fn overview(State(state): State<ObservabilityState>) -> Response {
    match state.source.latest_snapshot() {
        Ok(mut snapshot) => {
            let mut warmup_estimate = None;
            if let Some(pool) = &state.pool {
                if let Some(count) = count_recoveries_24h(pool).await {
                    snapshot.overview.recovery_count_24h = Some(count);
                    snapshot.overview.recovery_data_status = "AVAILABLE".to_owned();
                }
                let is_warming_up =
                    snapshot.overview.collection_status == ObservationState::Unknown;
                warmup_estimate =
                    track_and_estimate_warmup(pool, &state.warmup_started_at, is_warming_up).await;
                if !is_warming_up {
                    maybe_persist_metric_sample(
                        pool,
                        snapshot.overview.requests_per_second,
                        snapshot.overview.http_p95_milliseconds,
                        snapshot.overview.http5xx_rate,
                    );
                }
            }
            let mut response = OverviewResponse::from(snapshot.overview);
            response.warmup_estimate = warmup_estimate;
            (StatusCode::OK, Json(response)).into_response()
        }
        Err(error) => telemetry_error(error),
    }
}

#[derive(Deserialize)]
struct HistoryRangeQuery {
    range: Option<String>,
}

#[derive(Clone, Copy)]
struct HistoryWindowSpec {
    key: &'static str,
    window_secs: u64,
    prom_step: &'static str,
    pg_bucket_secs: i64,
}

fn resolve_history_window(raw: Option<&str>) -> HistoryWindowSpec {
    match raw.map(str::trim).unwrap_or("1h") {
        "15m" => HistoryWindowSpec {
            key: "15m",
            window_secs: 15 * 60,
            prom_step: "15s",
            pg_bucket_secs: 15,
        },
        "24h" => HistoryWindowSpec {
            key: "24h",
            window_secs: 24 * 60 * 60,
            prom_step: "900s",
            pg_bucket_secs: 900,
        },
        "7d" => HistoryWindowSpec {
            key: "7d",
            window_secs: 7 * 24 * 60 * 60,
            prom_step: "7200s",
            pg_bucket_secs: 7_200,
        },
        "30d" => HistoryWindowSpec {
            key: "30d",
            window_secs: 30 * 24 * 60 * 60,
            prom_step: "21600s",
            pg_bucket_secs: 21_600,
        },
        _ => HistoryWindowSpec {
            key: "1h",
            window_secs: 60 * 60,
            prom_step: "60s",
            pg_bucket_secs: 60,
        },
    }
}

fn maybe_persist_metric_sample(
    pool: &Pool,
    rps: Option<f64>,
    latency_p95_ms: Option<f64>,
    error_rate: Option<f64>,
) {
    static LAST_WRITE: OnceLock<Mutex<Option<Instant>>> = OnceLock::new();
    let lock = LAST_WRITE.get_or_init(|| Mutex::new(None));
    let should_write = {
        let mut guard = lock.lock().unwrap_or_else(|e| e.into_inner());
        let due = guard
            .map(|prev| prev.elapsed() >= Duration::from_secs(60))
            .unwrap_or(true);
        if due {
            *guard = Some(Instant::now());
        }
        due
    };
    if !should_write {
        return;
    }
    let pool_clone = pool.clone();
    tokio::spawn(async move {
        let Ok(client) = pool_clone.get().await else {
            return;
        };
        let _ = client
            .execute(
                "INSERT INTO aiops.metric_history_samples (scope, requests_per_second, latency_p95_ms, error_rate)
                 VALUES ('app', $1, $2, $3)",
                &[&rps, &latency_p95_ms, &error_rate],
            )
            .await;
        let _ = client
            .execute(
                "DELETE FROM aiops.metric_history_samples WHERE captured_at < NOW() - INTERVAL '31 days'",
                &[],
            )
            .await;
    });
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
struct ObservabilityHistoryResponse {
    range: &'static str,
    request_history: Vec<MetricPointResponse>,
    latency_history: Vec<MetricPointResponse>,
}

async fn query_prom_range_single(
    client: &reqwest::Client,
    base_url: &str,
    encoded_query: &str,
    start: u64,
    end: u64,
    step: &str,
    scale: f64,
) -> Vec<MetricPointResponse> {
    let url = format!(
        "{base_url}/api/v1/query_range?query={encoded_query}&start={start}&end={end}&step={step}"
    );
    let Ok(resp) = client.get(url).send().await else {
        return Vec::new();
    };
    let Ok(envelope) = resp.json::<PromRangeEnvelope>().await else {
        return Vec::new();
    };
    let Some(data) = envelope.data else {
        return Vec::new();
    };
    let mut by_ts: BTreeMap<i64, Vec<f64>> = BTreeMap::new();
    for series in data.result {
        let Some(points) = series.values else {
            continue;
        };
        for (ts, raw) in points {
            if let Ok(v) = raw.parse::<f64>()
                && v.is_finite()
            {
                let ms = (ts * 1000.0).round() as i64;
                by_ts.entry(ms).or_default().push(v * scale);
            }
        }
    }
    by_ts
        .into_iter()
        .map(|(ms, vals)| {
            let avg = vals.iter().sum::<f64>() / vals.len().max(1) as f64;
            MetricPointResponse {
                timestamp: format_instant(ms),
                value: avg,
            }
        })
        .collect()
}

async fn query_pg_metric_history(
    pool: &Pool,
    scope: &str,
    spec: HistoryWindowSpec,
) -> (Vec<MetricPointResponse>, Vec<MetricPointResponse>) {
    let Ok(client) = pool.get().await else {
        return (Vec::new(), Vec::new());
    };
    let window_secs = spec.window_secs as i64;
    let bucket_secs = spec.pg_bucket_secs;
    let Ok(rows) = client
        .query(
            "SELECT (FLOOR(EXTRACT(EPOCH FROM captured_at) / $2::DOUBLE PRECISION) * $2::DOUBLE PRECISION)::BIGINT AS bucket_epoch,
                    AVG(requests_per_second) AS avg_rps,
                    AVG(latency_p95_ms) AS avg_p95
             FROM aiops.metric_history_samples
             WHERE scope = $1
               AND captured_at >= NOW() - ($3::BIGINT * INTERVAL '1 second')
             GROUP BY bucket_epoch
             ORDER BY bucket_epoch ASC",
            &[&scope, &bucket_secs, &window_secs],
        )
        .await
    else {
        return (Vec::new(), Vec::new());
    };
    let mut reqs = Vec::with_capacity(rows.len());
    let mut lats = Vec::with_capacity(rows.len());
    for row in rows {
        let epoch_secs: i64 = row.get(0);
        let ts = format_instant(epoch_secs * 1000);
        if let Some(rps) = row.get::<_, Option<f64>>(1)
            && rps.is_finite()
        {
            reqs.push(MetricPointResponse {
                timestamp: ts.clone(),
                value: rps,
            });
        }
        if let Some(p95) = row.get::<_, Option<f64>>(2)
            && p95.is_finite()
        {
            lats.push(MetricPointResponse {
                timestamp: ts,
                value: p95,
            });
        }
    }
    (reqs, lats)
}

fn merge_history_points(
    primary: Vec<MetricPointResponse>,
    secondary: Vec<MetricPointResponse>,
) -> Vec<MetricPointResponse> {
    if primary.is_empty() {
        return secondary;
    }
    if secondary.is_empty() {
        return primary;
    }
    let mut merged: BTreeMap<String, f64> = BTreeMap::new();
    for pt in secondary {
        merged.insert(pt.timestamp, pt.value);
    }
    for pt in primary {
        merged.insert(pt.timestamp, pt.value);
    }
    merged
        .into_iter()
        .map(|(timestamp, value)| MetricPointResponse { timestamp, value })
        .collect()
}

async fn observability_history(
    State(state): State<ObservabilityState>,
    Query(query): Query<HistoryRangeQuery>,
) -> Response {
    let spec = resolve_history_window(query.range.as_deref());
    let base_url = std::env::var("AIOPS_PROMETHEUS_BASE_URL")
        .ok()
        .map(|s| s.trim().trim_end_matches('/').to_owned())
        .filter(|s| !s.is_empty())
        .unwrap_or_else(|| "http://127.0.0.1:9090".to_owned());

    let now_secs = SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map_or(0_u64, |d| d.as_secs());
    let start_secs = now_secs.saturating_sub(spec.window_secs);

    let (prom_req, prom_lat) = if let Ok(client) = reqwest::Client::builder()
        .timeout(Duration::from_secs(4))
        .build()
    {
        let req_q = "sum%28rate%28http_server_requests_seconds_count%7Bjob%3D~%22microservices-.*%22%7D%5B1m%5D%29%29";
        let lat_q = "histogram_quantile%280.95%2C%20sum%20by%20%28le%29%20%28rate%28http_server_requests_seconds_bucket%7Bjob%3D~%22microservices-.*%22%7D%5B1m%5D%29%29%29";
        tokio::join!(
            query_prom_range_single(
                &client,
                &base_url,
                req_q,
                start_secs,
                now_secs,
                spec.prom_step,
                1.0
            ),
            query_prom_range_single(
                &client,
                &base_url,
                lat_q,
                start_secs,
                now_secs,
                spec.prom_step,
                1000.0
            ),
        )
    } else {
        (Vec::new(), Vec::new())
    };

    let (pg_req, pg_lat) = if let Some(pool) = &state.pool {
        query_pg_metric_history(pool, "app", spec).await
    } else {
        (Vec::new(), Vec::new())
    };

    let request_history = merge_history_points(prom_req, pg_req);
    let latency_history = merge_history_points(prom_lat, pg_lat);

    (
        StatusCode::OK,
        Json(ObservabilityHistoryResponse {
            range: spec.key,
            request_history,
            latency_history,
        }),
    )
        .into_response()
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
struct DatabaseMetricsItem {
    service_id: &'static str,
    name: &'static str,
    schema: &'static str,
    engine: &'static str,
    port: u16,
    connections_active: Option<f64>,
    connections_idle: Option<f64>,
    connections_max: Option<f64>,
    connections_pending: Option<f64>,
    connections_timeouts: Option<f64>,
    acquire_avg_ms: Option<f64>,
    usage_avg_ms: Option<f64>,
    connections_history: Vec<MetricPointResponse>,
    latency_history: Vec<MetricPointResponse>,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
struct DatabaseMetricsListResponse {
    items: Vec<DatabaseMetricsItem>,
}

#[derive(Deserialize)]
struct PromQueryEnvelope {
    data: Option<PromQueryData>,
}

#[derive(Deserialize)]
struct PromQueryData {
    result: Vec<PromQuerySample>,
}

#[derive(Deserialize)]
struct PromQuerySample {
    metric: HashMap<String, String>,
    value: Option<(f64, String)>,
}

#[derive(Deserialize)]
struct PromRangeEnvelope {
    data: Option<PromRangeData>,
}

#[derive(Deserialize)]
struct PromRangeData {
    result: Vec<PromRangeSeries>,
}

#[derive(Deserialize)]
struct PromRangeSeries {
    metric: HashMap<String, String>,
    values: Option<Vec<(f64, String)>>,
}

async fn query_prom_range_by_job(
    client: &reqwest::Client,
    base_url: &str,
    encoded_query: &str,
    start: u64,
    end: u64,
    step: &str,
    scale: f64,
) -> HashMap<String, Vec<MetricPointResponse>> {
    let mut out: HashMap<String, Vec<MetricPointResponse>> = HashMap::new();
    let url = format!(
        "{base_url}/api/v1/query_range?query={encoded_query}&start={start}&end={end}&step={step}"
    );
    let Ok(resp) = client.get(url).send().await else {
        return out;
    };
    let Ok(envelope) = resp.json::<PromRangeEnvelope>().await else {
        return out;
    };
    let Some(data) = envelope.data else {
        return out;
    };
    for series in data.result {
        let Some(job) = series.metric.get("job").cloned() else {
            continue;
        };
        let Some(points) = series.values else {
            continue;
        };
        let mapped: Vec<MetricPointResponse> = points
            .into_iter()
            .filter_map(|(ts, raw)| {
                let v = raw.parse::<f64>().ok()?;
                if !v.is_finite() {
                    return None;
                }
                let ms = (ts * 1000.0).round() as i64;
                Some(MetricPointResponse {
                    timestamp: format_instant(ms),
                    value: v * scale,
                })
            })
            .collect();
        if !mapped.is_empty() {
            out.insert(job, mapped);
        }
    }
    out
}

async fn databases_metrics() -> Response {
    let base_url = std::env::var("AIOPS_PROMETHEUS_BASE_URL")
        .ok()
        .map(|s| s.trim().trim_end_matches('/').to_owned())
        .filter(|s| !s.is_empty())
        .unwrap_or_else(|| "http://127.0.0.1:9090".to_owned());

    let encoded_query = "%7B__name__%3D~%22hikaricp_connections_%28active%7Cidle%7Cmax%7Cpending%7Ctimeout_total%7Cacquire_seconds_sum%7Cacquire_seconds_count%7Cusage_seconds_sum%7Cusage_seconds_count%29%22%7D";
    let mut values: HashMap<(String, String), f64> = HashMap::new();
    let now_secs = SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map_or(0_u64, |d| d.as_secs());
    let start_secs = now_secs.saturating_sub(1800);

    let mut conn_history_map: HashMap<String, Vec<MetricPointResponse>> = HashMap::new();
    let mut lat_history_map: HashMap<String, Vec<MetricPointResponse>> = HashMap::new();

    if let Ok(client) = reqwest::Client::builder()
        .timeout(std::time::Duration::from_secs(2))
        .build()
    {
        let instant_fut = async {
            let Ok(resp) = client
                .get(format!("{base_url}/api/v1/query?query={encoded_query}"))
                .send()
                .await
            else {
                return;
            };
            if let Ok(envelope) = resp.json::<PromQueryEnvelope>().await
                && let Some(data) = envelope.data
            {
                for sample in data.result {
                    let Some(job) = sample.metric.get("job").cloned() else {
                        continue;
                    };
                    let Some(name) = sample.metric.get("__name__").cloned() else {
                        continue;
                    };
                    if let Some((_, raw)) = sample.value
                        && let Ok(parsed) = raw.parse::<f64>()
                        && parsed.is_finite()
                    {
                        values.insert((job, name), parsed);
                    }
                }
            }
        };
        let conn_q = "hikaricp_connections_active%20%2B%20hikaricp_connections_idle%20or%20hikaricp_connections_active";
        let lat_q = "hikaricp_connections_usage_seconds_sum%20%2F%20clamp_min%28hikaricp_connections_usage_seconds_count%2C%201%29";

        let (_, ch, lh) = tokio::join!(
            instant_fut,
            query_prom_range_by_job(&client, &base_url, conn_q, start_secs, now_secs, "30s", 1.0),
            query_prom_range_by_job(
                &client, &base_url, lat_q, start_secs, now_secs, "30s", 1000.0
            ),
        );
        conn_history_map = ch;
        lat_history_map = lh;
    }

    let specs: [(&'static str, &'static str, &'static str); 3] = [
        ("microservices-auth", "Auth DB", "auth"),
        ("microservices-products", "Productos DB", "products"),
        ("microservices-orders", "Pedidos DB", "orders"),
    ];

    let items = specs
        .into_iter()
        .map(|(service_id, name, schema)| {
            let get_val = |metric: &str| {
                values
                    .get(&(service_id.to_owned(), metric.to_owned()))
                    .copied()
            };
            let avg_ms = |sum_metric: &str, count_metric: &str| -> Option<f64> {
                let sum = get_val(sum_metric)?;
                let count = get_val(count_metric)?;
                if count > 0.0 {
                    Some((sum / count) * 1000.0)
                } else {
                    Some(0.0)
                }
            };
            DatabaseMetricsItem {
                service_id,
                name,
                schema,
                engine: "PostgreSQL 18",
                port: 55433,
                connections_active: get_val("hikaricp_connections_active"),
                connections_idle: get_val("hikaricp_connections_idle"),
                connections_max: get_val("hikaricp_connections_max"),
                connections_pending: get_val("hikaricp_connections_pending"),
                connections_timeouts: get_val("hikaricp_connections_timeout_total"),
                acquire_avg_ms: avg_ms(
                    "hikaricp_connections_acquire_seconds_sum",
                    "hikaricp_connections_acquire_seconds_count",
                ),
                usage_avg_ms: avg_ms(
                    "hikaricp_connections_usage_seconds_sum",
                    "hikaricp_connections_usage_seconds_count",
                ),
                connections_history: conn_history_map.remove(service_id).unwrap_or_default(),
                latency_history: lat_history_map.remove(service_id).unwrap_or_default(),
            }
        })
        .collect();

    (StatusCode::OK, Json(DatabaseMetricsListResponse { items })).into_response()
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
struct ServiceHistoryItem {
    service_id: String,
    request_history: Vec<MetricPointResponse>,
    latency_history: Vec<MetricPointResponse>,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
struct ServicesHistoryResponse {
    items: Vec<ServiceHistoryItem>,
}

async fn services_history(Query(query): Query<HistoryRangeQuery>) -> Response {
    let spec = resolve_history_window(query.range.as_deref());
    let base_url = std::env::var("AIOPS_PROMETHEUS_BASE_URL")
        .ok()
        .map(|s| s.trim().trim_end_matches('/').to_owned())
        .filter(|s| !s.is_empty())
        .unwrap_or_else(|| "http://127.0.0.1:9090".to_owned());

    let now_secs = SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map_or(0_u64, |d| d.as_secs());
    let start_secs = now_secs.saturating_sub(spec.window_secs);

    let mut req_map: HashMap<String, Vec<MetricPointResponse>> = HashMap::new();
    let mut lat_map: HashMap<String, Vec<MetricPointResponse>> = HashMap::new();

    if let Ok(client) = reqwest::Client::builder()
        .timeout(std::time::Duration::from_secs(4))
        .build()
    {
        let req_q = "sum%20by%20%28job%29%20%28rate%28http_server_requests_seconds_count%7Bjob%3D~%22microservices-.*%22%7D%5B1m%5D%29%29";
        let lat_q = "histogram_quantile%280.95%2C%20sum%20by%20%28job%2C%20le%29%20%28rate%28http_server_requests_seconds_bucket%7Bjob%3D~%22microservices-.*%22%7D%5B1m%5D%29%29%29";
        let (rm, lm) = tokio::join!(
            query_prom_range_by_job(
                &client,
                &base_url,
                req_q,
                start_secs,
                now_secs,
                spec.prom_step,
                1.0
            ),
            query_prom_range_by_job(
                &client,
                &base_url,
                lat_q,
                start_secs,
                now_secs,
                spec.prom_step,
                1000.0
            ),
        );
        req_map = rm;
        lat_map = lm;
    }

    let items = [
        "microservices-auth",
        "microservices-products",
        "microservices-orders",
    ]
    .into_iter()
    .map(|service_id| ServiceHistoryItem {
        service_id: service_id.to_owned(),
        request_history: req_map.remove(service_id).unwrap_or_default(),
        latency_history: lat_map.remove(service_id).unwrap_or_default(),
    })
    .collect();

    (StatusCode::OK, Json(ServicesHistoryResponse { items })).into_response()
}

async fn topology(State(state): State<ObservabilityState>) -> Response {
    match state.source.latest_snapshot() {
        Ok(snapshot) => (
            StatusCode::OK,
            Json(TopologyResponse::from(snapshot.topology)),
        )
            .into_response(),
        Err(error) => telemetry_error(error),
    }
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
struct ServiceRuntimeInfo {
    service_id: String,
    runtime: String,
    framework: String,
    port: Option<u16>,
    detection_source: &'static str,
}

#[derive(Serialize)]
struct ServiceRuntimeInfoList {
    items: Vec<ServiceRuntimeInfo>,
}

async fn services_runtime_info() -> Response {
    let items = tokio::task::spawn_blocking(detect_services_runtime_info)
        .await
        .unwrap_or_default();
    (StatusCode::OK, Json(ServiceRuntimeInfoList { items })).into_response()
}

fn extract_xml_tag(xml: &str, tag: &str) -> Option<String> {
    let open = format!("<{tag}>");
    let close = format!("</{tag}>");
    let start = xml.find(&open)? + open.len();
    let end = xml[start..].find(&close)? + start;
    let val = xml[start..end].trim();
    if val.is_empty() || val.starts_with("${") {
        None
    } else {
        Some(val.to_owned())
    }
}

fn probe_live_jvm_version(port: u16, metrics_path: &str) -> Option<String> {
    let url = format!("http://127.0.0.1:{port}{metrics_path}");
    let output = Command::new("curl")
        .args(["-fsS", "--max-time", "1", &url])
        .output()
        .ok()?;
    if !output.status.success() {
        return None;
    }
    let body = String::from_utf8_lossy(&output.stdout);
    for line in body.lines() {
        if line.starts_with("jvm_info{")
            && let Some(idx) = line.find("version=\"")
        {
            let rest = &line[idx + 9..];
            if let Some(end) = rest.find('"') {
                let raw = &rest[..end];
                if !raw.is_empty() {
                    return Some(format!("Java {raw}"));
                }
            }
        }
    }
    None
}

fn probe_docker_image(container: &str) -> Option<String> {
    let output = Command::new("docker")
        .args(["inspect", "--format", "{{.Config.Image}}", container])
        .output()
        .ok()?;
    if !output.status.success() {
        return None;
    }
    let img = String::from_utf8_lossy(&output.stdout).trim().to_owned();
    if img.is_empty() { None } else { Some(img) }
}

fn detect_services_runtime_info() -> Vec<ServiceRuntimeInfo> {
    let repo_root = find_repo_root();
    let mut pom_versions: HashMap<&str, (String, String)> = HashMap::new();

    if let Some(root) = &repo_root {
        let parent_pom = fs::read_to_string(root.join("apps").join("pom.xml")).unwrap_or_default();
        let java_ver =
            extract_xml_tag(&parent_pom, "java.version").unwrap_or_else(|| "21".to_owned());
        let sb_ver = extract_xml_tag(&parent_pom, "spring-boot.version")
            .unwrap_or_else(|| "4.1.2".to_owned());
        let quarkus_ver = extract_xml_tag(&parent_pom, "quarkus.platform.version")
            .unwrap_or_else(|| "3.40.1.2".to_owned());

        pom_versions.insert(
            "microservices-auth",
            (format!("Java {java_ver}"), format!("Quarkus {quarkus_ver}")),
        );
        pom_versions.insert(
            "microservices-products",
            (format!("Java {java_ver}"), format!("Spring Boot {sb_ver}")),
        );
        pom_versions.insert(
            "microservices-orders",
            (format!("Java {java_ver}"), format!("Spring Boot {sb_ver}")),
        );
    }

    let mut items = Vec::new();

    // HealOps Rust control plane
    items.push(ServiceRuntimeInfo {
        service_id: "aiops-app".to_owned(),
        runtime: "Rust (MSRV 1.88)".to_owned(),
        framework: "Axum 0.8.9".to_owned(),
        port: Some(8080),
        detection_source: "live",
    });

    // Java microservices
    for (id, port, path, fallback_fw) in [
        (
            "microservices-auth",
            18084_u16,
            "/actuator/prometheus",
            "Quarkus 3.40.1.2",
        ),
        (
            "microservices-products",
            18082_u16,
            "/actuator/prometheus",
            "Spring Boot 4.1.2",
        ),
        (
            "microservices-orders",
            18083_u16,
            "/actuator/prometheus",
            "Spring Boot 4.1.2",
        ),
    ] {
        let (manifest_rt, manifest_fw) = pom_versions
            .get(id)
            .cloned()
            .unwrap_or_else(|| ("Java 21".to_owned(), fallback_fw.to_owned()));
        if let Some(live_jvm) = probe_live_jvm_version(port, path) {
            items.push(ServiceRuntimeInfo {
                service_id: id.to_owned(),
                runtime: live_jvm,
                framework: manifest_fw,
                port: Some(port),
                detection_source: "live",
            });
        } else {
            items.push(ServiceRuntimeInfo {
                service_id: id.to_owned(),
                runtime: manifest_rt,
                framework: manifest_fw,
                port: Some(port),
                detection_source: "manifest",
            });
        }
    }

    // PostgreSQL containers
    for (id, container, port) in [
        (
            "aiops-postgres",
            "app-personal-distribuidas-aiops-postgres-1",
            55432_u16,
        ),
        (
            "microservices-postgres",
            "app-personal-distribuidas-microservices-postgres-1",
            55433_u16,
        ),
        (
            "auth_db",
            "app-personal-distribuidas-microservices-postgres-1",
            55433_u16,
        ),
        (
            "products_db",
            "app-personal-distribuidas-microservices-postgres-1",
            55433_u16,
        ),
        (
            "orders_db",
            "app-personal-distribuidas-microservices-postgres-1",
            55433_u16,
        ),
    ] {
        if let Some(image) = probe_docker_image(container) {
            let ver = image.split(':').nth(1).unwrap_or("18.7-bookworm");
            items.push(ServiceRuntimeInfo {
                service_id: id.to_owned(),
                runtime: format!("PostgreSQL {ver}"),
                framework: "Docker".to_owned(),
                port: Some(port),
                detection_source: "live",
            });
        } else {
            items.push(ServiceRuntimeInfo {
                service_id: id.to_owned(),
                runtime: "PostgreSQL 18.7-bookworm".to_owned(),
                framework: "Docker Compose".to_owned(),
                port: Some(port),
                detection_source: "manifest",
            });
        }
    }

    items
}

#[derive(Clone, Copy, Debug, Deserialize, Serialize)]
#[serde(rename_all = "SCREAMING_SNAKE_CASE")]
pub(crate) enum ServiceLifecycleAction {
    Start,
    Stop,
    Restart,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
struct ServiceActionRequest {
    action: ServiceLifecycleAction,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
struct ServiceActionResponse {
    service_id: String,
    action: ServiceLifecycleAction,
    status: &'static str,
    message: String,
}

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
struct ServiceProbeResponse {
    service_id: String,
    reachable: bool,
    protocol: &'static str,
    target: String,
    http_status: Option<u16>,
    latency_ms: u64,
    message: String,
}

enum ProbeTarget {
    Http(String),
    Tcp(String),
}

async fn resolve_probe_target(service_id: &str, pool: Option<&Pool>) -> Option<ProbeTarget> {
    let lab_pg_port = std::env::var("LAB_POSTGRES_PORT")
        .ok()
        .filter(|v| !v.trim().is_empty())
        .unwrap_or_else(|| "55433".to_owned());

    match service_id {
        "microservices-auth" => {
            return Some(ProbeTarget::Http(
                "http://127.0.0.1:18084/actuator/health".to_owned(),
            ));
        }
        "microservices-products" => {
            return Some(ProbeTarget::Http(
                "http://127.0.0.1:18082/actuator/health".to_owned(),
            ));
        }
        "microservices-orders" => {
            return Some(ProbeTarget::Http(
                "http://127.0.0.1:18083/actuator/health".to_owned(),
            ));
        }
        "auth_db"
        | "products_db"
        | "orders_db"
        | "auth-postgres"
        | "products-postgres"
        | "orders-postgres"
        | "microservices-postgres"
        | "laboratory-postgres" => {
            return Some(ProbeTarget::Tcp(format!("127.0.0.1:{lab_pg_port}")));
        }
        _ => {}
    }

    let pool = pool?;
    let client = pool.get().await.ok()?;
    let row = client
        .query_opt(
            "SELECT kind, base_url, health_path
             FROM aiops.supervised_application_services
             WHERE service_key = $1
             LIMIT 1",
            &[&service_id],
        )
        .await
        .ok()??;
    let kind: String = row.get(0);
    let base_url: String = row.get(1);
    let health_path: String = row.get(2);
    if kind.eq_ignore_ascii_case("DATABASE") {
        let stripped = base_url
            .trim()
            .trim_start_matches("http://")
            .trim_start_matches("https://")
            .trim_start_matches("tcp://")
            .trim_start_matches("postgresql://")
            .split('/')
            .next()
            .unwrap_or("")
            .to_owned();
        if stripped.is_empty() {
            return None;
        }
        return Some(ProbeTarget::Tcp(stripped));
    }
    let trimmed_base = base_url.trim().trim_end_matches('/');
    let trimmed_path = health_path.trim();
    let full = if trimmed_path.is_empty() {
        trimmed_base.to_owned()
    } else if trimmed_path.starts_with('/') {
        format!("{trimmed_base}{trimmed_path}")
    } else {
        format!("{trimmed_base}/{trimmed_path}")
    };
    Some(ProbeTarget::Http(full))
}

async fn probe_service(
    State(state): State<ObservabilityState>,
    Path(service_id): Path<String>,
) -> Response {
    let key = service_id.trim().to_owned();
    let Some(target) = resolve_probe_target(&key, state.pool.as_ref()).await else {
        return (
            StatusCode::NOT_FOUND,
            Json(ApiError {
                code: "SERVICE_NOT_FOUND",
                message: "No se encontró un destino de sondeo para este servicio.",
            }),
        )
            .into_response();
    };

    let started = std::time::Instant::now();
    let resp = match target {
        ProbeTarget::Http(url) => {
            let client = reqwest::Client::builder()
                .timeout(std::time::Duration::from_secs(4))
                .build();
            match client {
                Ok(client) => match client.get(&url).send().await {
                    Ok(response) => {
                        let code = response.status().as_u16();
                        let latency_ms =
                            u64::try_from(started.elapsed().as_millis()).unwrap_or(u64::MAX);
                        let reachable = response.status().is_success();
                        let message = if reachable {
                            format!("HTTP {code} en {latency_ms} ms")
                        } else {
                            format!("Respuesta HTTP {code} en {latency_ms} ms")
                        };
                        ServiceProbeResponse {
                            service_id: key,
                            reachable,
                            protocol: "HTTP",
                            target: url,
                            http_status: Some(code),
                            latency_ms,
                            message,
                        }
                    }
                    Err(err) => {
                        let latency_ms =
                            u64::try_from(started.elapsed().as_millis()).unwrap_or(u64::MAX);
                        let reason = if err.is_timeout() {
                            "Tiempo de espera agotado"
                        } else if err.is_connect() {
                            "Conexión rechazada o puerto cerrado"
                        } else {
                            "Sin respuesta del servicio"
                        };
                        ServiceProbeResponse {
                            service_id: key,
                            reachable: false,
                            protocol: "HTTP",
                            target: url,
                            http_status: None,
                            latency_ms,
                            message: format!("{reason} ({latency_ms} ms)"),
                        }
                    }
                },
                Err(_) => ServiceProbeResponse {
                    service_id: key,
                    reachable: false,
                    protocol: "HTTP",
                    target: url,
                    http_status: None,
                    latency_ms: 0,
                    message: "No se pudo inicializar el cliente HTTP".to_owned(),
                },
            }
        }
        ProbeTarget::Tcp(addr) => {
            let attempt = tokio::time::timeout(
                std::time::Duration::from_secs(3),
                tokio::net::TcpStream::connect(&addr),
            )
            .await;
            let latency_ms = u64::try_from(started.elapsed().as_millis()).unwrap_or(u64::MAX);
            match attempt {
                Ok(Ok(_stream)) => ServiceProbeResponse {
                    service_id: key,
                    reachable: true,
                    protocol: "TCP",
                    target: addr.clone(),
                    http_status: None,
                    latency_ms,
                    message: format!("TCP {addr} activo en {latency_ms} ms"),
                },
                Ok(Err(_)) => ServiceProbeResponse {
                    service_id: key,
                    reachable: false,
                    protocol: "TCP",
                    target: addr.clone(),
                    http_status: None,
                    latency_ms,
                    message: format!("Puerto {addr} sin respuesta ({latency_ms} ms)"),
                },
                Err(_) => ServiceProbeResponse {
                    service_id: key,
                    reachable: false,
                    protocol: "TCP",
                    target: addr.clone(),
                    http_status: None,
                    latency_ms,
                    message: format!("Timeout al conectar a {addr}"),
                },
            }
        }
    };

    (StatusCode::OK, Json(resp)).into_response()
}

async fn service_action(
    State(state): State<ObservabilityState>,
    Extension(user): Extension<AuthenticatedUser>,
    Path(service_id): Path<String>,
    Json(payload): Json<ServiceActionRequest>,
) -> Response {
    if !user.role.is_admin_or_dev() {
        return (
            StatusCode::FORBIDDEN,
            Json(ApiError {
                code: "FORBIDDEN",
                message: "Solo un administrador puede iniciar, reiniciar o apagar servicios.",
            }),
        )
            .into_response();
    }

    let action = payload.action;
    let service_key = service_id.trim().to_owned();
    let result =
        tokio::task::spawn_blocking(move || execute_local_service_action(&service_key, action))
            .await;

    match result {
        Ok(Ok(message)) => {
            if let Some(pool) = &state.pool
                && let Ok(client) = pool.get().await
            {
                let action_str = match action {
                    ServiceLifecycleAction::Start => "START",
                    ServiceLifecycleAction::Restart => "RESTART",
                    ServiceLifecycleAction::Stop => "STOP",
                };
                let _ = client
                    .execute(
                        "INSERT INTO aiops.service_recovery_log (id, service_id, action, actor_id, source)
                         VALUES ($1, $2, $3, $4, 'UI')",
                        &[&Uuid::new_v4(), &service_id, &action_str, &user.id],
                    )
                    .await;
            }
            (
                StatusCode::ACCEPTED,
                Json(ServiceActionResponse {
                    service_id,
                    action,
                    status: "ACCEPTED",
                    message,
                }),
            )
                .into_response()
        }
        Ok(Err((status, code, message))) => {
            (status, Json(ApiError { code, message })).into_response()
        }
        Err(_) => (
            StatusCode::INTERNAL_SERVER_ERROR,
            Json(ApiError {
                code: "ACTION_EXECUTION_FAILED",
                message: "Error interno al ejecutar la acción sobre el servicio.",
            }),
        )
            .into_response(),
    }
}

fn find_repo_root() -> Option<PathBuf> {
    let mut current = std::env::current_dir().ok()?;
    for _ in 0..5 {
        if current
            .join("tools")
            .join("target")
            .join("release")
            .join("dev-tools.exe")
            .is_file()
            || current
                .join("tools")
                .join("target")
                .join("release")
                .join("dev-tools")
                .is_file()
        {
            return Some(current);
        }
        if !current.pop() {
            break;
        }
    }
    None
}

fn stop_process_on_port(port: u16) {
    #[cfg(windows)]
    {
        let script = format!(
            "$conns = Get-NetTCPConnection -LocalPort {port} -State Listen -ErrorAction SilentlyContinue; foreach ($c in $conns) {{ if ($c.OwningProcess -gt 0) {{ Stop-Process -Id $c.OwningProcess -Force -ErrorAction SilentlyContinue }} }}"
        );
        let _ = Command::new("powershell")
            .args(["-NoProfile", "-Command", &script])
            .status();
    }
    #[cfg(not(windows))]
    {
        let _ = Command::new("sh")
            .args(["-c", &format!("fuser -k {port}/tcp 2>/dev/null || true")])
            .status();
    }
}

fn start_local_microservice(
    short_name: &str,
) -> Result<(), (StatusCode, &'static str, &'static str)> {
    let repo_root = find_repo_root().ok_or((
        StatusCode::INTERNAL_SERVER_ERROR,
        "DEV_TOOLS_NOT_FOUND",
        "No se encontró dev-tools para levantar el servicio.",
    ))?;
    let binary = if cfg!(windows) {
        repo_root
            .join("tools")
            .join("target")
            .join("release")
            .join("dev-tools.exe")
    } else {
        repo_root
            .join("tools")
            .join("target")
            .join("release")
            .join("dev-tools")
    };
    Command::new(binary)
        .current_dir(&repo_root)
        .args(["microservices", "start", short_name])
        .stdin(std::process::Stdio::null())
        .stdout(std::process::Stdio::null())
        .stderr(std::process::Stdio::null())
        .spawn()
        .map_err(|_| {
            (
                StatusCode::INTERNAL_SERVER_ERROR,
                "START_FAILED",
                "No se pudo iniciar el proceso del microservicio.",
            )
        })?;
    Ok(())
}

fn run_docker_action(
    container: &str,
    action: ServiceLifecycleAction,
) -> Result<(), (StatusCode, &'static str, &'static str)> {
    let verb = match action {
        ServiceLifecycleAction::Start => "start",
        ServiceLifecycleAction::Stop => "stop",
        ServiceLifecycleAction::Restart => "restart",
    };
    let status = Command::new("docker")
        .args([verb, container])
        .status()
        .map_err(|_| {
            (
                StatusCode::INTERNAL_SERVER_ERROR,
                "DOCKER_UNAVAILABLE",
                "No se pudo ejecutar Docker para controlar el servicio.",
            )
        })?;
    if !status.success() {
        return Err((
            StatusCode::BAD_GATEWAY,
            "DOCKER_ACTION_FAILED",
            "Docker no pudo completar la acción sobre el contenedor.",
        ));
    }
    Ok(())
}

pub(crate) fn execute_local_service_action(
    service_id: &str,
    action: ServiceLifecycleAction,
) -> Result<String, (StatusCode, &'static str, &'static str)> {
    match service_id {
        "microservices-auth" | "microservices-products" | "microservices-orders" => {
            let (short_name, port, label) = match service_id {
                "microservices-auth" => ("auth", 18084_u16, "Auth"),
                "microservices-products" => ("products", 18082_u16, "Productos"),
                _ => ("orders", 18083_u16, "Pedidos"),
            };
            match action {
                ServiceLifecycleAction::Stop => {
                    stop_process_on_port(port);
                    Ok(format!("Servicio {label} detenido."))
                }
                ServiceLifecycleAction::Start => {
                    start_local_microservice(short_name)?;
                    Ok(format!("Iniciando servicio {label} en puerto {port}."))
                }
                ServiceLifecycleAction::Restart => {
                    stop_process_on_port(port);
                    std::thread::sleep(std::time::Duration::from_millis(450));
                    start_local_microservice(short_name)?;
                    Ok(format!("Reiniciando servicio {label} en puerto {port}."))
                }
            }
        }
        "microservices-postgres" | "auth_db" | "products_db" | "orders_db" => {
            run_docker_action("app-personal-distribuidas-microservices-postgres-1", action)?;
            let verb = match action {
                ServiceLifecycleAction::Start => "iniciada",
                ServiceLifecycleAction::Stop => "detenida",
                ServiceLifecycleAction::Restart => "reiniciada",
            };
            Ok(format!("Base de datos de microservicios {verb}."))
        }
        "aiops-app" | "aiops-postgres" | "aiops_db" => Err((
            StatusCode::CONFLICT,
            "PROTECTED_CONTROL_PLANE",
            "Este servicio pertenece al plano de control de HealOps y está protegido.",
        )),
        _ => Err((
            StatusCode::NOT_FOUND,
            "SERVICE_NOT_MANAGED",
            "Este servicio no tiene control de ciclo de vida configurado en el entorno local.",
        )),
    }
}

fn telemetry_error(error: TelemetryReadError) -> Response {
    let code = match error {
        TelemetryReadError::Unavailable => "TELEMETRY_UNAVAILABLE",
        TelemetryReadError::InvalidSnapshot => "TELEMETRY_INVALID",
    };
    (
        StatusCode::SERVICE_UNAVAILABLE,
        Json(ApiError {
            code,
            message: "Telemetry is temporarily unavailable",
        }),
    )
        .into_response()
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
struct ApiError {
    code: &'static str,
    message: &'static str,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
struct WarmupEstimateResponse {
    application_id: Uuid,
    is_warming_up: bool,
    elapsed_seconds: f64,
    estimated_total_seconds: f64,
    remaining_seconds: f64,
    progress_percent: f64,
    historical_samples: i64,
    last_warmup_seconds: Option<f64>,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
struct OverviewResponse {
    collection_status: &'static str,
    observed_at: Option<String>,
    metrics_age_seconds: Option<u64>,
    requests_per_second: Option<f64>,
    http5xx_rate: Option<f64>,
    http_p50_milliseconds: Option<f64>,
    http_p95_milliseconds: Option<f64>,
    http_p99_milliseconds: Option<f64>,
    process_cpu_usage_ratio: Option<f64>,
    system_memory_usage_ratio: Option<f64>,
    jvm_heap_usage_ratio: Option<f64>,
    storage_usage_ratio: Option<f64>,
    active_incident_count: Option<u32>,
    resolved_incident_count_24h: Option<u32>,
    recovery_count_24h: Option<u32>,
    recovery_data_status: String,
    request_history: Vec<MetricPointResponse>,
    error_history: Vec<MetricPointResponse>,
    latency_history: Vec<MetricPointResponse>,
    latency_p50_history: Vec<MetricPointResponse>,
    latency_p99_history: Vec<MetricPointResponse>,
    #[serde(skip_serializing_if = "Option::is_none")]
    warmup_estimate: Option<WarmupEstimateResponse>,
}

impl From<TelemetryOverview> for OverviewResponse {
    fn from(value: TelemetryOverview) -> Self {
        Self {
            collection_status: state_name(value.collection_status),
            observed_at: value.observed_at_unix_ms.map(format_instant),
            metrics_age_seconds: value.metrics_age_seconds,
            requests_per_second: value.requests_per_second,
            http5xx_rate: value.http5xx_rate,
            http_p50_milliseconds: value.http_p50_milliseconds,
            http_p95_milliseconds: value.http_p95_milliseconds,
            http_p99_milliseconds: value.http_p99_milliseconds,
            process_cpu_usage_ratio: value.process_cpu_usage_ratio,
            system_memory_usage_ratio: value.system_memory_usage_ratio,
            jvm_heap_usage_ratio: value.jvm_heap_usage_ratio,
            storage_usage_ratio: value.storage_usage_ratio,
            active_incident_count: value.active_incident_count,
            resolved_incident_count_24h: value.resolved_incident_count_24h,
            recovery_count_24h: value.recovery_count_24h,
            recovery_data_status: value.recovery_data_status,
            request_history: map_points(value.request_history),
            error_history: map_points(value.error_history),
            latency_history: map_points(value.latency_history),
            latency_p50_history: map_points(value.latency_p50_history),
            latency_p99_history: map_points(value.latency_p99_history),
            warmup_estimate: None,
        }
    }
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
struct MetricPointResponse {
    timestamp: String,
    value: f64,
}

fn map_points(values: Vec<MetricPoint>) -> Vec<MetricPointResponse> {
    values
        .into_iter()
        .map(|point| MetricPointResponse {
            timestamp: format_instant(point.timestamp_unix_ms),
            value: point.value,
        })
        .collect()
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
struct TopologyResponse {
    observed_at: Option<String>,
    nodes: Vec<ServiceNodeResponse>,
    edges: Vec<ServiceEdgeResponse>,
}

impl From<ServiceTopology> for TopologyResponse {
    fn from(value: ServiceTopology) -> Self {
        Self {
            observed_at: value.observed_at_unix_ms.map(format_instant),
            nodes: value
                .nodes
                .into_iter()
                .map(ServiceNodeResponse::from)
                .collect(),
            edges: value
                .edges
                .into_iter()
                .map(ServiceEdgeResponse::from)
                .collect(),
        }
    }
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
struct ServiceNodeResponse {
    id: String,
    name: String,
    kind: String,
    state: &'static str,
    observed_at: Option<String>,
    requests_per_second: Option<f64>,
    http_p50_milliseconds: Option<f64>,
    http_p95_milliseconds: Option<f64>,
    http_p99_milliseconds: Option<f64>,
    http5xx_rate: Option<f64>,
    process_cpu_usage_ratio: Option<f64>,
    system_memory_usage_ratio: Option<f64>,
    jvm_heap_usage_ratio: Option<f64>,
}

impl From<ServiceNode> for ServiceNodeResponse {
    fn from(value: ServiceNode) -> Self {
        Self {
            id: value.id,
            name: value.name,
            kind: value.kind,
            state: state_name(value.state),
            observed_at: value.observed_at_unix_ms.map(format_instant),
            requests_per_second: value.requests_per_second,
            http_p50_milliseconds: value.http_p50_milliseconds,
            http_p95_milliseconds: value.http_p95_milliseconds,
            http_p99_milliseconds: value.http_p99_milliseconds,
            http5xx_rate: value.http5xx_rate,
            process_cpu_usage_ratio: value.process_cpu_usage_ratio,
            system_memory_usage_ratio: value.system_memory_usage_ratio,
            jvm_heap_usage_ratio: value.jvm_heap_usage_ratio,
        }
    }
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
struct ServiceEdgeResponse {
    source: String,
    target: String,
    relation: String,
}

impl From<ServiceEdge> for ServiceEdgeResponse {
    fn from(value: ServiceEdge) -> Self {
        Self {
            source: value.source,
            target: value.target,
            relation: value.relation,
        }
    }
}

fn state_name(value: ObservationState) -> &'static str {
    match value {
        ObservationState::Up => "UP",
        ObservationState::Degraded => "DEGRADED",
        ObservationState::Down => "DOWN",
        ObservationState::Unknown => "UNKNOWN",
    }
}

fn format_instant(timestamp_unix_ms: i64) -> String {
    let seconds = timestamp_unix_ms.div_euclid(1_000);
    let milliseconds = timestamp_unix_ms.rem_euclid(1_000);
    let days = seconds.div_euclid(86_400);
    let seconds_of_day = seconds.rem_euclid(86_400);

    // Gregorian civil date conversion (days since 1970-01-01).
    let z = days + 719_468;
    let era = if z >= 0 { z } else { z - 146_096 }.div_euclid(146_097);
    let day_of_era = z - era * 146_097;
    let year_of_era =
        (day_of_era - day_of_era / 1_460 + day_of_era / 36_524 - day_of_era / 146_096) / 365;
    let mut year = year_of_era + era * 400;
    let day_of_year = day_of_era - (365 * year_of_era + year_of_era / 4 - year_of_era / 100);
    let month_prime = (5 * day_of_year + 2) / 153;
    let day = day_of_year - (153 * month_prime + 2) / 5 + 1;
    let month = month_prime + if month_prime < 10 { 3 } else { -9 };
    year += if month <= 2 { 1 } else { 0 };
    let hour = seconds_of_day / 3_600;
    let minute = (seconds_of_day % 3_600) / 60;
    let second = seconds_of_day % 60;
    if milliseconds == 0 {
        format!("{year:04}-{month:02}-{day:02}T{hour:02}:{minute:02}:{second:02}Z")
    } else {
        format!(
            "{year:04}-{month:02}-{day:02}T{hour:02}:{minute:02}:{second:02}.{milliseconds:03}Z"
        )
    }
}

#[cfg(test)]
mod tests {
    use super::{ProbeTarget, format_instant, resolve_probe_target, state_name};
    use crate::features::observability::domain::ObservationState;

    #[test]
    fn timestamps_match_iso_instants_used_by_the_existing_api() {
        assert_eq!(
            format_instant(1_700_000_000_125),
            "2023-11-14T22:13:20.125Z"
        );
        assert_eq!(format_instant(0), "1970-01-01T00:00:00Z");
        assert_eq!(format_instant(-1), "1969-12-31T23:59:59.999Z");
    }

    #[test]
    fn observation_state_uses_the_existing_enum_names() {
        assert_eq!(state_name(ObservationState::Up), "UP");
        assert_eq!(state_name(ObservationState::Unknown), "UNKNOWN");
    }

    #[tokio::test]
    async fn probe_targets_cover_all_supervised_services_and_databases() {
        assert!(matches!(
            resolve_probe_target("microservices-auth", None).await,
            Some(ProbeTarget::Http(ref url)) if url == "http://127.0.0.1:18084/actuator/health"
        ));
        assert!(matches!(
            resolve_probe_target("microservices-products", None).await,
            Some(ProbeTarget::Http(ref url)) if url == "http://127.0.0.1:18082/actuator/health"
        ));
        assert!(matches!(
            resolve_probe_target("microservices-orders", None).await,
            Some(ProbeTarget::Http(ref url)) if url == "http://127.0.0.1:18083/actuator/health"
        ));
        for db_id in [
            "auth_db",
            "products_db",
            "orders_db",
            "microservices-postgres",
        ] {
            assert!(
                matches!(
                    resolve_probe_target(db_id, None).await,
                    Some(ProbeTarget::Tcp(ref addr)) if addr.starts_with("127.0.0.1:")
                ),
                "expected TCP probe target for {db_id}"
            );
        }
    }
}
