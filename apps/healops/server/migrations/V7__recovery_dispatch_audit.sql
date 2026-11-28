CREATE TABLE aiops.recovery_approvals (
    id UUID PRIMARY KEY,
    approver_id UUID NOT NULL REFERENCES aiops.aiops_users(id),
    target_id UUID NOT NULL,
    incident_id UUID NOT NULL REFERENCES aiops.ops_incidents(id),
    action SMALLINT NOT NULL CHECK (action BETWEEN 1 AND 3),
    issued_at_ms BIGINT NOT NULL CHECK (issued_at_ms >= 0),
    expires_at_ms BIGINT NOT NULL CHECK (expires_at_ms > issued_at_ms),
    revoked_at_ms BIGINT CHECK (revoked_at_ms >= issued_at_ms),
    consumed_command_id UUID UNIQUE,
    CHECK (id <> '00000000-0000-0000-0000-000000000000'::uuid),
    CHECK (target_id <> '00000000-0000-0000-0000-000000000000'::uuid)
);

CREATE TABLE aiops.recovery_dispatches (
    command_id UUID PRIMARY KEY,
    reservation_id UUID NOT NULL UNIQUE,
    target_id UUID NOT NULL,
    incident_id UUID NOT NULL REFERENCES aiops.ops_incidents(id),
    correlation_id UUID NOT NULL,
    actor_id UUID NOT NULL REFERENCES aiops.aiops_users(id),
    approval_id UUID REFERENCES aiops.recovery_approvals(id),
    action SMALLINT NOT NULL CHECK (action BETWEEN 1 AND 3),
    policy_version BIGINT NOT NULL CHECK (policy_version >= 0),
    command_sha256 BYTEA NOT NULL CHECK (octet_length(command_sha256) = 32),
    issued_at_ms BIGINT NOT NULL CHECK (issued_at_ms >= 0),
    expires_at_ms BIGINT NOT NULL CHECK (expires_at_ms > issued_at_ms),
    reserved_at_ms BIGINT NOT NULL CHECK (reserved_at_ms >= issued_at_ms AND reserved_at_ms < expires_at_ms),
    changed_at_ms BIGINT NOT NULL CHECK (changed_at_ms >= reserved_at_ms),
    acknowledged_at_ms BIGINT CHECK (acknowledged_at_ms >= reserved_at_ms AND acknowledged_at_ms <= changed_at_ms),
    verification_evidence JSONB CHECK (jsonb_typeof(verification_evidence) = 'object'),
    state VARCHAR(32) NOT NULL CHECK (state IN (
        'RESERVED', 'RESTART_ACKNOWLEDGED', 'OUTCOME_UNKNOWN',
        'INSPECTED', 'HEALTH_CHECKED', 'REJECTED_BEFORE_DISPATCH', 'RECOVERY_VERIFIED'
    )),
    CHECK ((state IN ('RESTART_ACKNOWLEDGED', 'RECOVERY_VERIFIED')) = (acknowledged_at_ms IS NOT NULL)),
    CHECK ((state = 'RECOVERY_VERIFIED') = (verification_evidence IS NOT NULL)),
    CHECK (state NOT IN ('RESTART_ACKNOWLEDGED', 'RECOVERY_VERIFIED') OR action = 3),
    CHECK (command_id <> '00000000-0000-0000-0000-000000000000'::uuid),
    CHECK (reservation_id <> '00000000-0000-0000-0000-000000000000'::uuid),
    CHECK (target_id <> '00000000-0000-0000-0000-000000000000'::uuid)
);

ALTER TABLE aiops.recovery_approvals ADD CONSTRAINT fk_recovery_approval_consumption
    FOREIGN KEY (consumed_command_id) REFERENCES aiops.recovery_dispatches(command_id)
    DEFERRABLE INITIALLY DEFERRED;

-- Reservations survive process crashes and hold the target across replicas.
CREATE UNIQUE INDEX ux_recovery_dispatch_active_target
    ON aiops.recovery_dispatches(target_id)
    WHERE state IN ('RESERVED', 'RESTART_ACKNOWLEDGED', 'OUTCOME_UNKNOWN');
CREATE INDEX ix_recovery_dispatch_restart_history
    ON aiops.recovery_dispatches(target_id, incident_id, reserved_at_ms DESC)
    WHERE action = 3 AND state <> 'REJECTED_BEFORE_DISPATCH';

-- Separate from user-administration audit: a recovery subject is an incident.
-- Application writes INSERT only; no claim of physical administrator-proof immutability.
CREATE TABLE aiops.recovery_audit_events (
    id UUID PRIMARY KEY,
    command_id UUID REFERENCES aiops.recovery_dispatches(command_id),
    approval_id UUID REFERENCES aiops.recovery_approvals(id),
    actor_id UUID NOT NULL REFERENCES aiops.aiops_users(id),
    actor_role VARCHAR(16) NOT NULL CHECK (actor_role IN ('ADMIN', 'OPERADOR')),
    incident_id UUID NOT NULL REFERENCES aiops.ops_incidents(id),
    target_id UUID NOT NULL,
    correlation_id UUID NOT NULL,
    event_type VARCHAR(32) NOT NULL CHECK (event_type IN (
        'DISPATCH_RESERVED', 'DISPATCH_OUTCOME', 'RECOVERY_VERIFIED',
        'APPROVAL_GRANTED', 'APPROVAL_REVOKED'
    )),
    occurred_at_ms BIGINT NOT NULL CHECK (occurred_at_ms >= 0),
    details JSONB NOT NULL CHECK (jsonb_typeof(details) = 'object'),
    CHECK (
        (event_type IN ('DISPATCH_RESERVED', 'DISPATCH_OUTCOME', 'RECOVERY_VERIFIED')
            AND command_id IS NOT NULL AND approval_id IS NULL)
        OR (event_type IN ('APPROVAL_GRANTED', 'APPROVAL_REVOKED')
            AND approval_id IS NOT NULL AND command_id IS NULL)
    )
);
CREATE INDEX ix_recovery_audit_time ON aiops.recovery_audit_events(occurred_at_ms);
CREATE INDEX ix_recovery_audit_command ON aiops.recovery_audit_events(command_id, occurred_at_ms);
CREATE INDEX ix_recovery_audit_approval ON aiops.recovery_audit_events(approval_id, occurred_at_ms)
    WHERE approval_id IS NOT NULL;
