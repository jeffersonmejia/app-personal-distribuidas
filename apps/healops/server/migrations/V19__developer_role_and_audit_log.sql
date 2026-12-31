ALTER TABLE aiops.aiops_users
    DROP CONSTRAINT IF EXISTS aiops_users_role_check;

ALTER TABLE aiops.aiops_users
    ADD CONSTRAINT aiops_users_role_check CHECK (role IN ('ADMIN', 'DESARROLLADOR', 'OPERADOR'));

ALTER TABLE aiops.recovery_audit_events
    DROP CONSTRAINT IF EXISTS recovery_audit_events_actor_role_check;

ALTER TABLE aiops.recovery_audit_events
    ADD CONSTRAINT recovery_audit_events_actor_role_check CHECK (actor_role IN ('ADMIN', 'DESARROLLADOR', 'OPERADOR'));

UPDATE aiops.aiops_users
SET role = 'DESARROLLADOR'
WHERE username = 'admin';

CREATE TABLE IF NOT EXISTS aiops.audit_logs (
    id UUID PRIMARY KEY,
    actor_id UUID NULL,
    actor_username VARCHAR(120) NOT NULL,
    actor_role VARCHAR(32) NOT NULL,
    action VARCHAR(80) NOT NULL,
    resource VARCHAR(180) NOT NULL,
    details TEXT NULL,
    client_ip VARCHAR(64) NULL,
    location_label VARCHAR(240) NULL,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS ix_audit_logs_created_at ON aiops.audit_logs (created_at DESC);
CREATE INDEX IF NOT EXISTS ix_audit_logs_actor_username ON aiops.audit_logs (actor_username);
CREATE INDEX IF NOT EXISTS ix_audit_logs_action ON aiops.audit_logs (action);
