CREATE TABLE IF NOT EXISTS aiops.application_warmup_history (
    id UUID PRIMARY KEY,
    application_id UUID NOT NULL REFERENCES aiops.supervised_applications(id) ON DELETE CASCADE,
    started_at TIMESTAMPTZ NOT NULL,
    ready_at TIMESTAMPTZ NOT NULL,
    duration_seconds DOUBLE PRECISION NOT NULL CHECK (duration_seconds >= 0),
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_app_warmup_history_app_created
    ON aiops.application_warmup_history (application_id, created_at DESC);
