CREATE TABLE IF NOT EXISTS aiops.metric_history_samples (
    id BIGSERIAL PRIMARY KEY,
    captured_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    scope TEXT NOT NULL,
    requests_per_second DOUBLE PRECISION,
    latency_p95_ms DOUBLE PRECISION,
    error_rate DOUBLE PRECISION
);

CREATE INDEX IF NOT EXISTS idx_metric_history_scope_captured
    ON aiops.metric_history_samples (scope, captured_at DESC);
