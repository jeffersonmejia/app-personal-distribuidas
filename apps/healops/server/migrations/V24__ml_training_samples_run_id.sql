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
