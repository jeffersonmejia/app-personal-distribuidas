CREATE TABLE IF NOT EXISTS aiops.service_recovery_log (
    id UUID PRIMARY KEY,
    service_id VARCHAR(120) NOT NULL,
    action VARCHAR(16) NOT NULL CHECK (action IN ('START', 'RESTART', 'STOP')),
    actor_id UUID,
    source VARCHAR(32) NOT NULL DEFAULT 'UI',
    occurred_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS ix_service_recovery_log_occurred_at
    ON aiops.service_recovery_log (occurred_at DESC);
