use std::collections::{BTreeMap, BTreeSet};
use std::fs;

use axum::Json;
use axum::extract::{Extension, State};
use axum::http::{HeaderMap, StatusCode};
use axum::response::{IntoResponse, Response};
use chrono::{Duration, Utc};

use crate::features::auth::domain::AuthenticatedUser;

use super::TrainingHttpState;
use super::drive::upload_csv_to_google_drive;
use super::types::{
    ErrorBody, GenerateDatasetRequest, GenerateDatasetResponse, GeneratedDatasetSummary,
    scenario_presets,
};
pub(super) const TRAINING_CSV_HEADER: &str = "timestamp_utc,service_id,requests_per_second,http_error_rate,http_p50_ms,http_p95_ms,http_p99_ms,cpu_usage_ratio,memory_usage_ratio,jvm_heap_usage_ratio,hikari_active_ratio,dependency_failure_ratio,container_running_ratio,diagnosis_label,incident_in_next_60s,run_id,source";
const INITIAL_SYNTHETIC_PER_CLASS: usize = 6_250; // 8 classes * 6,250 = 50,000 initial samples
const MAX_SYNTHETIC_FALLBACK_PER_CLASS: usize = 500;

pub(super) struct MlSampleRow {
    pub(super) captured_at_iso: String,
    pub(super) service_id: String,
    pub(super) source: String,
    pub(super) rps: f64,
    pub(super) err: f64,
    pub(super) p50: f64,
    pub(super) p95: f64,
    pub(super) p99: f64,
    pub(super) cpu: f64,
    pub(super) mem: f64,
    pub(super) heap: f64,
    pub(super) hikari: f64,
    pub(super) dep_fail: f64,
    pub(super) running: f64,
    pub(super) label: String,
    pub(super) inc60: i16,
    pub(super) run_id: String,
}

impl MlSampleRow {
    fn to_csv_line(&self) -> String {
        let source = if self.source.trim().is_empty() {
            "observed"
        } else {
            self.source.trim()
        };
        format!(
            "{},{},{:.3},{:.4},{:.2},{:.2},{:.2},{:.4},{:.4},{:.4},{:.4},{:.4},{:.2},{},{},{},{}",
            self.captured_at_iso,
            self.service_id,
            self.rps,
            self.err,
            self.p50,
            self.p95,
            self.p99,
            self.cpu,
            self.mem,
            self.heap,
            self.hikari,
            self.dep_fail,
            self.running,
            self.label,
            self.inc60,
            self.run_id,
            source,
        )
    }
}

fn parse_real_buffer_csv_line(trimmed: &str) -> Option<(String, String, String)> {
    let cols: Vec<&str> = trimmed.split(',').collect();
    if cols.len() < 15 {
        return None;
    }
    let label = cols[13].trim();
    if label.is_empty() {
        return None;
    }
    let run_id = cols.get(15).map(|v| v.trim()).unwrap_or("");
    let source = cols
        .get(16)
        .map(|v| v.trim())
        .filter(|v| !v.is_empty())
        .unwrap_or(if run_id.is_empty() {
            "live_telemetry"
        } else {
            "lab_ground_truth"
        });
    let normalized = match cols.len() {
        15 => format!("{trimmed},,{source}"),
        16 => format!("{trimmed},{source}"),
        _ if cols[16].trim().is_empty() => format!("{},{source}", cols[..16].join(",")),
        _ => trimmed.to_owned(),
    };
    Some((label.to_owned(), source.to_owned(), normalized))
}

fn generate_synthetic_seed_rows(per_class: usize) -> Vec<MlSampleRow> {
    let services = [
        "microservices-auth",
        "microservices-products",
        "microservices-orders",
    ];
    let classes = [
        "healthy",
        "elevated_latency",
        "http_5xx",
        "resource_saturation",
        "dependency_unavailable",
        "db_pool_exhaustion",
        "grpc_cascade_failure",
        "traffic_anomaly_abuse",
    ];
    let total = classes.len() * per_class;
    let now = Utc::now();
    let start = now - Duration::seconds(total as i64);
    let mut rng = Rng64::new((now.timestamp_nanos_opt().unwrap_or(20261227) as u64) ^ 0x5EED_CAFE);
    let mut rows = Vec::with_capacity(total);

    let mut row_idx = 0usize;
    for label in classes {
        for sample in 0..per_class {
            let ts = (start + Duration::seconds(row_idx as i64)).to_rfc3339();
            let svc = services[(row_idx + sample) % services.len()];
            let (rps, err, p50, p95, p99, cpu, mem, heap, hikari, dep_fail, up, inc60) = match label
            {
                "healthy" => (
                    rng.range(18.0, 58.0),
                    rng.range(0.0, 0.008),
                    rng.range(16.0, 48.0),
                    rng.range(32.0, 120.0),
                    rng.range(55.0, 180.0),
                    rng.range(0.10, 0.42),
                    rng.range(0.28, 0.56),
                    rng.range(0.24, 0.54),
                    rng.range(0.08, 0.42),
                    rng.range(0.0, 0.01),
                    1.0,
                    0,
                ),
                "elevated_latency" => (
                    rng.range(24.0, 75.0),
                    rng.range(0.004, 0.028),
                    rng.range(180.0, 420.0),
                    rng.range(420.0, 1150.0),
                    rng.range(680.0, 1800.0),
                    rng.range(0.32, 0.68),
                    rng.range(0.45, 0.72),
                    rng.range(0.42, 0.70),
                    rng.range(0.35, 0.70),
                    rng.range(0.01, 0.06),
                    1.0,
                    1,
                ),
                "http_5xx" => (
                    rng.range(22.0, 82.0),
                    rng.range(0.06, 0.34),
                    rng.range(45.0, 160.0),
                    rng.range(130.0, 460.0),
                    rng.range(220.0, 720.0),
                    rng.range(0.28, 0.66),
                    rng.range(0.44, 0.72),
                    rng.range(0.40, 0.68),
                    rng.range(0.22, 0.62),
                    rng.range(0.05, 0.28),
                    1.0,
                    1,
                ),
                "resource_saturation" => (
                    rng.range(38.0, 115.0),
                    rng.range(0.01, 0.08),
                    rng.range(90.0, 260.0),
                    rng.range(260.0, 740.0),
                    rng.range(420.0, 1100.0),
                    rng.range(0.84, 0.99),
                    rng.range(0.82, 0.97),
                    rng.range(0.82, 0.98),
                    rng.range(0.45, 0.80),
                    rng.range(0.01, 0.08),
                    1.0,
                    1,
                ),
                "dependency_unavailable" => (
                    rng.range(0.0, 6.0),
                    rng.range(0.45, 1.0),
                    rng.range(0.0, 40.0),
                    rng.range(0.0, 90.0),
                    rng.range(0.0, 150.0),
                    rng.range(0.0, 0.12),
                    rng.range(0.0, 0.22),
                    rng.range(0.0, 0.18),
                    rng.range(0.0, 0.10),
                    rng.range(0.75, 1.0),
                    0.0,
                    1,
                ),
                "db_pool_exhaustion" => (
                    rng.range(28.0, 95.0),
                    rng.range(0.03, 0.18),
                    rng.range(140.0, 380.0),
                    rng.range(380.0, 1180.0),
                    rng.range(620.0, 1750.0),
                    rng.range(0.36, 0.72),
                    rng.range(0.50, 0.78),
                    rng.range(0.48, 0.76),
                    rng.range(0.88, 1.0),
                    rng.range(0.08, 0.32),
                    1.0,
                    1,
                ),
                "grpc_cascade_failure" => (
                    rng.range(20.0, 88.0),
                    rng.range(0.08, 0.36),
                    rng.range(160.0, 440.0),
                    rng.range(440.0, 1320.0),
                    rng.range(720.0, 1950.0),
                    rng.range(0.34, 0.74),
                    rng.range(0.46, 0.76),
                    rng.range(0.42, 0.74),
                    rng.range(0.30, 0.72),
                    rng.range(0.42, 0.92),
                    1.0,
                    1,
                ),
                _ => (
                    rng.range(165.0, 420.0),
                    rng.range(0.02, 0.16),
                    rng.range(65.0, 210.0),
                    rng.range(210.0, 680.0),
                    rng.range(360.0, 1080.0),
                    rng.range(0.68, 0.95),
                    rng.range(0.60, 0.88),
                    rng.range(0.56, 0.86),
                    rng.range(0.50, 0.88),
                    rng.range(0.02, 0.12),
                    1.0,
                    1,
                ),
            };
            rows.push(MlSampleRow {
                captured_at_iso: ts,
                service_id: svc.to_owned(),
                source: "synthetic_seed".to_owned(),
                rps,
                err,
                p50,
                p95,
                p99,
                cpu,
                mem,
                heap,
                hikari,
                dep_fail,
                running: up,
                label: label.to_owned(),
                inc60,
                run_id: String::new(),
            });
            row_idx += 1;
        }
    }
    rows
}

pub(super) async fn insert_ml_sample_batch(
    pool: &deadpool_postgres::Pool,
    rows: &[MlSampleRow],
) -> bool {
    if rows.is_empty() {
        return true;
    }
    let Ok(conn) = pool.get().await else {
        return false;
    };
    for chunk in rows.chunks(5_000) {
        let ts: Vec<&str> = chunk.iter().map(|r| r.captured_at_iso.as_str()).collect();
        let svc: Vec<&str> = chunk.iter().map(|r| r.service_id.as_str()).collect();
        let src: Vec<&str> = chunk.iter().map(|r| r.source.as_str()).collect();
        let rps: Vec<f64> = chunk.iter().map(|r| r.rps).collect();
        let err: Vec<f64> = chunk.iter().map(|r| r.err).collect();
        let p50: Vec<f64> = chunk.iter().map(|r| r.p50).collect();
        let p95: Vec<f64> = chunk.iter().map(|r| r.p95).collect();
        let p99: Vec<f64> = chunk.iter().map(|r| r.p99).collect();
        let cpu: Vec<f64> = chunk.iter().map(|r| r.cpu).collect();
        let mem: Vec<f64> = chunk.iter().map(|r| r.mem).collect();
        let heap: Vec<f64> = chunk.iter().map(|r| r.heap).collect();
        let hikari: Vec<f64> = chunk.iter().map(|r| r.hikari).collect();
        let dep_fail: Vec<f64> = chunk.iter().map(|r| r.dep_fail).collect();
        let running: Vec<f64> = chunk.iter().map(|r| r.running).collect();
        let label: Vec<&str> = chunk.iter().map(|r| r.label.as_str()).collect();
        let inc60: Vec<i16> = chunk.iter().map(|r| r.inc60).collect();
        let run_id: Vec<&str> = chunk.iter().map(|r| r.run_id.as_str()).collect();

        let res = conn
            .execute(
                "INSERT INTO aiops.ml_training_samples (
                    captured_at, service_id, source,
                    requests_per_second, http_error_rate, http_p50_ms, http_p95_ms, http_p99_ms,
                    cpu_usage_ratio, memory_usage_ratio, jvm_heap_usage_ratio,
                    hikari_active_ratio, dependency_failure_ratio, container_running_ratio,
                    diagnosis_label, incident_in_next_60s, run_id
                )
                SELECT
                    t.captured_at::timestamptz, t.service_id, t.source,
                    t.rps, t.err, t.p50, t.p95, t.p99,
                    t.cpu, t.mem, t.heap,
                    t.hikari, t.dep_fail, t.running,
                    t.label, t.inc60, t.run_id
                FROM UNNEST(
                    $1::text[], $2::text[], $3::text[],
                    $4::float8[], $5::float8[], $6::float8[], $7::float8[], $8::float8[],
                    $9::float8[], $10::float8[], $11::float8[],
                    $12::float8[], $13::float8[], $14::float8[],
                    $15::text[], $16::int2[], $17::text[]
                ) AS t(
                    captured_at, service_id, source,
                    rps, err, p50, p95, p99,
                    cpu, mem, heap,
                    hikari, dep_fail, running,
                    label, inc60, run_id
                )",
                &[
                    &ts, &svc, &src, &rps, &err, &p50, &p95, &p99, &cpu, &mem, &heap, &hikari,
                    &dep_fail, &running, &label, &inc60, &run_id,
                ],
            )
            .await;
        if let Err(e) = res {
            tracing::warn!(error = %e, "Failed inserting ml_training_samples batch");
            return false;
        }
    }
    true
}

pub(super) async fn ensure_training_samples_table_and_seed(state: &TrainingHttpState) {
    let Some(pool) = state.pool.as_ref() else {
        return;
    };
    let Ok(conn) = pool.get().await else {
        return;
    };
    let ddl = "
        CREATE SCHEMA IF NOT EXISTS aiops;
        CREATE TABLE IF NOT EXISTS aiops.ml_training_samples (
            id BIGSERIAL PRIMARY KEY,
            captured_at TIMESTAMPTZ NOT NULL,
            service_id TEXT NOT NULL,
            source TEXT NOT NULL,
            requests_per_second DOUBLE PRECISION NOT NULL,
            http_error_rate DOUBLE PRECISION NOT NULL,
            http_p50_ms DOUBLE PRECISION NOT NULL,
            http_p95_ms DOUBLE PRECISION NOT NULL,
            http_p99_ms DOUBLE PRECISION NOT NULL,
            cpu_usage_ratio DOUBLE PRECISION NOT NULL,
            memory_usage_ratio DOUBLE PRECISION NOT NULL,
            jvm_heap_usage_ratio DOUBLE PRECISION NOT NULL,
            hikari_active_ratio DOUBLE PRECISION NOT NULL,
            dependency_failure_ratio DOUBLE PRECISION NOT NULL,
            container_running_ratio DOUBLE PRECISION NOT NULL,
            diagnosis_label TEXT NOT NULL,
            incident_in_next_60s SMALLINT NOT NULL,
            run_id TEXT NOT NULL DEFAULT ''
        );
        ALTER TABLE aiops.ml_training_samples
            ADD COLUMN IF NOT EXISTS run_id TEXT NOT NULL DEFAULT '';
        CREATE INDEX IF NOT EXISTS idx_ml_samples_source_label
            ON aiops.ml_training_samples (source, diagnosis_label);
        CREATE INDEX IF NOT EXISTS idx_ml_samples_captured_at
            ON aiops.ml_training_samples (captured_at DESC);
        CREATE INDEX IF NOT EXISTS idx_ml_samples_run_id
            ON aiops.ml_training_samples (run_id)
            WHERE run_id <> '';
    ";
    if let Err(e) = conn.batch_execute(ddl).await {
        tracing::warn!(error = %e, "Failed creating aiops.ml_training_samples table");
        return;
    }

    let seed_count: i64 = conn
        .query_one(
            "SELECT COUNT(*) FROM aiops.ml_training_samples WHERE source = 'synthetic_seed'",
            &[],
        )
        .await
        .map(|row| row.get(0))
        .unwrap_or(0);

    let target_seed = (INITIAL_SYNTHETIC_PER_CLASS * 8) as i64;
    if seed_count < target_seed {
        let mut rehydrated_from_csv = false;
        let seed_csv_path = state.artifacts_dir.join("initial_synthetic_seed.csv");
        if seed_count == 0
            && let Ok(csv) = fs::read_to_string(&seed_csv_path)
        {
            let mut rows = Vec::new();
            for line in csv.lines().skip(1) {
                let cols: Vec<&str> = line.trim().split(',').collect();
                if cols.len() < 15 {
                    continue;
                }
                rows.push(MlSampleRow {
                    captured_at_iso: cols[0].trim().to_owned(),
                    service_id: cols[1].trim().to_owned(),
                    source: "synthetic_seed".to_owned(),
                    rps: cols[2].trim().parse().unwrap_or(0.0),
                    err: cols[3].trim().parse().unwrap_or(0.0),
                    p50: cols[4].trim().parse().unwrap_or(0.0),
                    p95: cols[5].trim().parse().unwrap_or(0.0),
                    p99: cols[6].trim().parse().unwrap_or(0.0),
                    cpu: cols[7].trim().parse().unwrap_or(0.0),
                    mem: cols[8].trim().parse().unwrap_or(0.0),
                    heap: cols[9].trim().parse().unwrap_or(0.0),
                    hikari: cols[10].trim().parse().unwrap_or(0.0),
                    dep_fail: cols[11].trim().parse().unwrap_or(0.0),
                    running: cols[12].trim().parse().unwrap_or(1.0),
                    label: cols[13].trim().to_owned(),
                    inc60: cols[14].trim().parse().unwrap_or(0),
                    run_id: cols
                        .get(15)
                        .map(|v| v.trim().to_owned())
                        .unwrap_or_default(),
                });
            }
            if !rows.is_empty() && insert_ml_sample_batch(pool, &rows).await {
                tracing::info!(
                    inserted = rows.len(),
                    path = %seed_csv_path.display(),
                    "Rehydrated ML synthetic seed samples into PostgreSQL from persisted CSV"
                );
                rehydrated_from_csv = true;
            }
        }
        if !rehydrated_from_csv {
            let missing_per_class = ((target_seed - seed_count) as usize).div_ceil(8);
            let rows = generate_synthetic_seed_rows(missing_per_class);
            if insert_ml_sample_batch(pool, &rows).await {
                tracing::info!(
                    inserted = rows.len(),
                    "Seeded initial 50,000 synthetic ML training samples into PostgreSQL"
                );
            }
        }
    }

    let observed_count: i64 = conn
        .query_one(
            "SELECT COUNT(*) FROM aiops.ml_training_samples WHERE source = 'observed'",
            &[],
        )
        .await
        .map(|row| row.get(0))
        .unwrap_or(0);
    if observed_count == 0
        && let Ok(csv) = fs::read_to_string(state.artifacts_dir.join("real_telemetry_buffer.csv"))
    {
        let mut backfilled = Vec::new();
        for line in csv.lines().skip(1) {
            let cols: Vec<&str> = line.trim().split(',').collect();
            if cols.len() < 15 {
                continue;
            }
            let run_id = cols
                .get(15)
                .map(|v| v.trim().to_owned())
                .unwrap_or_default();
            let source = cols
                .get(16)
                .map(|v| v.trim())
                .filter(|v| !v.is_empty())
                .map(ToOwned::to_owned)
                .unwrap_or_else(|| {
                    if run_id.is_empty() {
                        "observed".to_owned()
                    } else {
                        "lab_ground_truth".to_owned()
                    }
                });
            backfilled.push(MlSampleRow {
                captured_at_iso: cols[0].trim().to_owned(),
                service_id: cols[1].trim().to_owned(),
                source,
                rps: cols[2].trim().parse().unwrap_or(0.0),
                err: cols[3].trim().parse().unwrap_or(0.0),
                p50: cols[4].trim().parse().unwrap_or(0.0),
                p95: cols[5].trim().parse().unwrap_or(0.0),
                p99: cols[6].trim().parse().unwrap_or(0.0),
                cpu: cols[7].trim().parse().unwrap_or(0.0),
                mem: cols[8].trim().parse().unwrap_or(0.0),
                heap: cols[9].trim().parse().unwrap_or(0.0),
                hikari: cols[10].trim().parse().unwrap_or(0.2),
                dep_fail: cols[11].trim().parse().unwrap_or(0.0),
                running: cols[12].trim().parse().unwrap_or(1.0),
                label: cols[13].trim().to_owned(),
                inc60: cols[14].trim().parse().unwrap_or(0),
                run_id,
            });
        }
        if !backfilled.is_empty() {
            let _ = insert_ml_sample_batch(pool, &backfilled).await;
        }
    }

    if let Ok(row) = conn
        .query_one("SELECT COUNT(*) FROM aiops.ml_training_samples", &[])
        .await
    {
        let total: i64 = row.get(0);
        state
            .db_sample_count
            .store(total.max(0) as usize, std::sync::atomic::Ordering::Relaxed);
    }
}

pub(super) async fn build_balanced_stratified_dataset(
    state: &TrainingHttpState,
) -> (Vec<u8>, usize, usize) {
    let latest_path = state.artifacts_dir.join("latest_dataset.csv");
    let mut real_by_class: BTreeMap<String, Vec<String>> = BTreeMap::new();
    let mut synthetic_by_class: BTreeMap<String, Vec<String>> = BTreeMap::new();

    if let Some(pool) = state.pool.as_ref()
        && let Ok(conn) = pool.get().await
        && let Ok(rows) = conn
            .query(
                "SELECT
                    to_char(captured_at AT TIME ZONE 'UTC', 'YYYY-MM-DD\"T\"HH24:MI:SS\"Z\"'),
                    service_id,
                    requests_per_second, http_error_rate, http_p50_ms, http_p95_ms, http_p99_ms,
                    cpu_usage_ratio, memory_usage_ratio, jvm_heap_usage_ratio,
                    hikari_active_ratio, dependency_failure_ratio, container_running_ratio,
                    diagnosis_label, incident_in_next_60s, COALESCE(run_id, ''),
                    COALESCE(NULLIF(BTRIM(source), ''), 'observed')
                 FROM aiops.ml_training_samples
                 ORDER BY captured_at ASC",
                &[],
            )
            .await
    {
        for row in rows {
            let label: String = row.get(13);
            let label_trimmed = label.trim();
            if label_trimmed.is_empty() {
                continue;
            }
            let source: String = row.get(16);
            let sample = MlSampleRow {
                captured_at_iso: row.get(0),
                service_id: row.get(1),
                source: source.clone(),
                rps: row.get(2),
                err: row.get(3),
                p50: row.get(4),
                p95: row.get(5),
                p99: row.get(6),
                cpu: row.get(7),
                mem: row.get(8),
                heap: row.get(9),
                hikari: row.get(10),
                dep_fail: row.get(11),
                running: row.get(12),
                label: label_trimmed.to_owned(),
                inc60: row.get(14),
                run_id: row.get(15),
            };
            if source.trim() == "synthetic_seed" {
                synthetic_by_class
                    .entry(label_trimmed.to_owned())
                    .or_default()
                    .push(sample.to_csv_line());
            } else {
                real_by_class
                    .entry(label_trimmed.to_owned())
                    .or_default()
                    .push(sample.to_csv_line());
            }
        }
    }

    if real_by_class.is_empty() {
        let observed_csv =
            fs::read_to_string(state.artifacts_dir.join("real_telemetry_buffer.csv"))
                .unwrap_or_default();
        for line in observed_csv.lines().skip(1) {
            if let Some((label, source, normalized)) = parse_real_buffer_csv_line(line.trim()) {
                if source == "synthetic_seed" {
                    synthetic_by_class
                        .entry(label)
                        .or_default()
                        .push(normalized);
                } else {
                    real_by_class.entry(label).or_default().push(normalized);
                }
            }
        }
    }

    if real_by_class.is_empty() && synthetic_by_class.is_empty() {
        for sample in generate_synthetic_seed_rows(MAX_SYNTHETIC_FALLBACK_PER_CLASS) {
            synthetic_by_class
                .entry(sample.label.clone())
                .or_default()
                .push(sample.to_csv_line());
        }
    }

    let all_classes: BTreeSet<String> = real_by_class
        .keys()
        .chain(synthetic_by_class.keys())
        .cloned()
        .collect();

    let mut real_lines: Vec<String> = Vec::new();
    let mut synthetic_lines: Vec<String> = Vec::new();
    for class_name in &all_classes {
        let real_count = if let Some(rows) = real_by_class.get(class_name) {
            real_lines.extend(rows.iter().cloned());
            rows.len()
        } else {
            0
        };

        let synth_budget = MAX_SYNTHETIC_FALLBACK_PER_CLASS.saturating_sub(real_count);
        if synth_budget > 0
            && let Some(synth_rows) = synthetic_by_class.get(class_name)
            && !synth_rows.is_empty()
        {
            let take = synth_budget.min(synth_rows.len());
            for idx in 0..take {
                let pick = (idx * synth_rows.len()) / take;
                synthetic_lines.push(synth_rows[pick].clone());
            }
        }
    }

    let class_count = all_classes.len();
    let total_rows = real_lines.len() + synthetic_lines.len();
    let mut out = String::with_capacity(total_rows * 140 + 256);
    out.push_str(TRAINING_CSV_HEADER);
    out.push('\n');
    for line in &real_lines {
        out.push_str(line);
        out.push('\n');
    }
    for line in &synthetic_lines {
        out.push_str(line);
        out.push('\n');
    }

    let bytes = out.into_bytes();
    let _ = fs::write(
        state.artifacts_dir.join("balanced_stratified_dataset.csv"),
        &bytes,
    );
    let _ = fs::write(&latest_path, &bytes);
    (bytes, total_rows, class_count)
}

struct Rng64(u64);

impl Rng64 {
    fn new(seed: u64) -> Self {
        Self(seed.max(1))
    }

    fn next_u64(&mut self) -> u64 {
        let mut x = self.0;
        x ^= x << 13;
        x ^= x >> 7;
        x ^= x << 17;
        self.0 = x;
        x
    }

    fn next_f64(&mut self) -> f64 {
        (self.next_u64() as f64) / (u64::MAX as f64)
    }

    fn range(&mut self, min: f64, max: f64) -> f64 {
        min + (max - min) * self.next_f64()
    }
}

struct ServiceBaseline {
    rps: f64,
    p50_ms: f64,
    cpu: f64,
    mem: f64,
}

pub(super) async fn generate_dataset_csv(
    State(state): State<TrainingHttpState>,
    Extension(actor): Extension<AuthenticatedUser>,
    Json(payload): Json<GenerateDatasetRequest>,
) -> Response {
    if !actor.role.is_developer() {
        return (
            StatusCode::FORBIDDEN,
            Json(ErrorBody {
                error: "Solo desarrolladores pueden generar datasets de entrenamiento.".to_owned(),
            }),
        )
            .into_response();
    }
    let preset = match scenario_presets()
        .into_iter()
        .find(|p| p.id == payload.scenario_id)
    {
        Some(p) => p,
        None => {
            return (
                StatusCode::BAD_REQUEST,
                Json(ErrorBody {
                    error: "Escenario de entrenamiento no reconocido.".to_owned(),
                }),
            )
                .into_response();
        }
    };

    let row_count = payload.row_count.clamp(500, 50_000);
    let services: Vec<String> = if payload.service_ids.is_empty() {
        vec![
            "microservices-auth".to_owned(),
            "microservices-products".to_owned(),
            "microservices-orders".to_owned(),
        ]
    } else {
        payload
            .service_ids
            .into_iter()
            .filter(|s| !s.trim().is_empty() && s != "aiops-app")
            .collect()
    };
    let services = if services.is_empty() {
        vec!["microservices-products".to_owned()]
    } else {
        services
    };

    let mut baselines: BTreeMap<String, ServiceBaseline> = BTreeMap::new();
    if payload.include_live_baseline
        && let Ok(snapshot) = state.telemetry.latest_snapshot()
    {
        for svc in snapshot.topology.nodes {
            if svc.id == "aiops-app" || svc.is_database() {
                continue;
            }
            let rps = svc.requests_per_second.unwrap_or(28.0).clamp(5.0, 250.0);
            let p50 = svc
                .http_p50_milliseconds
                .or_else(|| svc.http_p95_milliseconds.map(|v| v * 0.58))
                .unwrap_or(38.0)
                .clamp(8.0, 300.0);
            let cpu = svc
                .process_cpu_usage_ratio
                .unwrap_or(0.22)
                .clamp(0.05, 0.55);
            let mem = svc
                .system_memory_usage_ratio
                .unwrap_or(0.44)
                .clamp(0.15, 0.65);
            baselines.insert(
                svc.id,
                ServiceBaseline {
                    rps,
                    p50_ms: p50,
                    cpu,
                    mem,
                },
            );
        }
    }

    let now = Utc::now();
    let start = now - Duration::seconds(row_count as i64);
    let baseline_end_idx = ((row_count as f64) * 0.35) as usize;
    let baseline_end_utc = (start + Duration::seconds(baseline_end_idx as i64)).to_rfc3339();

    let mut csv = String::with_capacity(row_count * 125);
    csv.push_str(TRAINING_CSV_HEADER);
    csv.push('\n');

    let mut rng = Rng64::new((now.timestamp_nanos_opt().unwrap_or(20261225) as u64) ^ 0x5A17_C0DE);
    let mut label_counts: BTreeMap<String, usize> = BTreeMap::new();
    let fault_cycle = [
        "elevated_latency",
        "http_5xx",
        "resource_saturation",
        "dependency_unavailable",
        "db_pool_exhaustion",
        "grpc_cascade_failure",
        "traffic_anomaly_abuse",
    ];

    for i in 0..row_count {
        let ts = (start + Duration::seconds(i as i64)).to_rfc3339();
        let svc_id = &services[i % services.len()];
        let base = baselines.get(svc_id).unwrap_or(&ServiceBaseline {
            rps: 32.0,
            p50_ms: 42.0,
            cpu: 0.24,
            mem: 0.46,
        });

        let episode_len = 240usize;
        let pos_in_ep = i % episode_len;
        let ep_idx = i / episode_len;

        let target_fault = match preset.id {
            "healthy_baseline" => None,
            "elevated_latency" => Some("elevated_latency"),
            "http_5xx" => Some("http_5xx"),
            "resource_saturation" => Some("resource_saturation"),
            "dependency_cascade" => Some("dependency_unavailable"),
            "db_pool_exhaustion" => Some("db_pool_exhaustion"),
            "grpc_cascade_failure" => Some("grpc_cascade_failure"),
            "traffic_anomaly_abuse" => Some("traffic_anomaly_abuse"),
            _ => {
                if i < baseline_end_idx {
                    None
                } else {
                    Some(fault_cycle[ep_idx % fault_cycle.len()])
                }
            }
        };

        let active = target_fault.is_some() && (120..210).contains(&pos_in_ep);
        let pre_warning = target_fault.is_some() && (60..120).contains(&pos_in_ep);
        let incident_next_60s = usize::from(pre_warning);
        let label = if active {
            target_fault.unwrap_or("healthy")
        } else {
            "healthy"
        };

        let mut rps = (base.rps + rng.range(-6.0, 8.0)).max(2.0);
        let mut err = rng.range(0.0, 0.006);
        let mut p50 = (base.p50_ms + rng.range(-6.0, 10.0)).max(5.0);
        let mut cpu = (base.cpu + rng.range(-0.04, 0.06)).clamp(0.03, 0.99);
        let mut mem = (base.mem + rng.range(-0.03, 0.04)).clamp(0.10, 0.99);
        let mut heap = (mem * 0.85 + rng.range(-0.03, 0.04)).clamp(0.08, 0.99);
        let mut hikari = (0.22 + rng.range(-0.06, 0.09)).clamp(0.02, 0.99);
        let mut dep_fail = rng.range(0.0, 0.01);
        let running = 1.0_f64;

        let ramp = if pre_warning {
            ((pos_in_ep - 60) as f64) / 60.0
        } else if active {
            1.0
        } else {
            0.0
        };

        if let Some(fault) = target_fault
            && ramp > 0.0
        {
            match fault {
                "elevated_latency" => {
                    p50 += rng.range(180.0, 520.0) * ramp;
                    hikari = (hikari + 0.35 * ramp).min(0.98);
                }
                "http_5xx" => {
                    err = (err + rng.range(0.22, 0.68) * ramp).min(0.98);
                    p50 += rng.range(60.0, 180.0) * ramp;
                    rps = (rps * (1.0 - 0.35 * ramp)).max(1.0);
                }
                "resource_saturation" => {
                    cpu = (cpu + rng.range(0.45, 0.68) * ramp).min(0.99);
                    mem = (mem + rng.range(0.28, 0.45) * ramp).min(0.99);
                    heap = (heap + rng.range(0.32, 0.46) * ramp).min(0.99);
                    p50 += rng.range(90.0, 240.0) * ramp;
                }
                "dependency_unavailable" => {
                    dep_fail = (dep_fail + rng.range(0.45, 0.92) * ramp).min(0.99);
                    err = (err + rng.range(0.28, 0.72) * ramp).min(0.98);
                    p50 += rng.range(140.0, 380.0) * ramp;
                    hikari = (hikari + 0.50 * ramp).min(0.99);
                }
                "db_pool_exhaustion" => {
                    hikari = (hikari + rng.range(0.62, 0.78) * ramp).min(0.99);
                    p50 += rng.range(120.0, 290.0) * ramp;
                    err = (err + rng.range(0.03, 0.14) * ramp).min(0.35);
                }
                "grpc_cascade_failure" => {
                    dep_fail = (dep_fail + rng.range(0.55, 0.96) * ramp).min(0.99);
                    p50 += rng.range(180.0, 440.0) * ramp;
                    err = (err + rng.range(0.16, 0.48) * ramp).min(0.90);
                }
                "traffic_anomaly_abuse" => {
                    rps *= 1.0 + rng.range(4.0, 8.5) * ramp;
                    err = (err + rng.range(0.20, 0.56) * ramp).min(0.95);
                    cpu = (cpu + rng.range(0.14, 0.30) * ramp).min(0.92);
                }
                _ => {}
            }
        }

        let p95 = p50 * rng.range(1.45, 1.85);
        let p99 = p95 * rng.range(1.18, 1.42);

        *label_counts.entry(label.to_owned()).or_insert(0) += 1;

        csv.push_str(&format!(
            "{ts},{svc_id},{rps:.2},{err:.4},{p50:.2},{p95:.2},{p99:.2},{cpu:.4},{mem:.4},{heap:.4},{hikari:.4},{dep_fail:.4},{running:.1},{label},{incident_next_60s},,synthetic_seed\n"
        ));
    }

    let filename = format!(
        "healops_{}_{}_{}.csv",
        preset.id,
        row_count,
        now.format("%Y%m%d_%H%M%S")
    );
    let summary = GeneratedDatasetSummary {
        filename,
        scenario_id: preset.id.to_owned(),
        scenario_label: preset.name.to_owned(),
        row_count,
        services,
        label_counts,
        baseline_end_utc,
        generated_at: now.to_rfc3339(),
    };

    let real_buffer_path = state.artifacts_dir.join("real_telemetry_buffer.csv");
    if let Ok(real_buf) = fs::read_to_string(&real_buffer_path) {
        for line in real_buf.lines().skip(1) {
            if let Some((_, _, normalized)) = parse_real_buffer_csv_line(line.trim()) {
                csv.push_str(&normalized);
                csv.push('\n');
            }
        }
    }

    let latest_csv_path = state.artifacts_dir.join("latest_dataset.csv");
    let _ = fs::write(&latest_csv_path, csv.as_bytes());

    let integrations_snapshot = state.inner.read().integrations.clone();
    let drive_upload = if integrations_snapshot.drive_configured() {
        Some(
            upload_csv_to_google_drive(&state.http_client, &integrations_snapshot, csv.as_bytes())
                .await,
        )
    } else {
        None
    };

    {
        let mut guard = state.inner.write();
        guard.last_generated_dataset = Some(summary.clone());
        if drive_upload.is_some() {
            guard.last_drive_upload = drive_upload.clone();
        }
        state.persist(&guard);
    }

    (
        StatusCode::OK,
        Json(GenerateDatasetResponse {
            summary,
            csv_content: csv,
            drive_upload,
        }),
    )
        .into_response()
}

pub(super) async fn download_colab_dataset_csv(
    State(state): State<TrainingHttpState>,
    headers: HeaderMap,
) -> Response {
    if !state.verify_sync_token(&headers) {
        return (
            StatusCode::UNAUTHORIZED,
            Json(ErrorBody {
                error: "Token de entrenamiento inválido.".to_owned(),
            }),
        )
            .into_response();
    }
    let path = state.artifacts_dir.join("latest_dataset.csv");
    match fs::read(&path) {
        Ok(bytes) => (
            StatusCode::OK,
            [(axum::http::header::CONTENT_TYPE, "text/csv; charset=utf-8")],
            bytes,
        )
            .into_response(),
        Err(_) => (
            StatusCode::NOT_FOUND,
            Json(ErrorBody {
                error: "Aún no se ha generado un dataset CSV en HealOps.".to_owned(),
            }),
        )
            .into_response(),
    }
}
