ALTER TABLE aiops.recovery_dispatches
    ADD COLUMN retry_count SMALLINT NOT NULL DEFAULT 0 CHECK (retry_count BETWEEN 0 AND 3);

ALTER TABLE aiops.recovery_audit_events
    DROP CONSTRAINT IF EXISTS recovery_audit_events_event_type_check;

ALTER TABLE aiops.recovery_audit_events
    ADD CONSTRAINT ck_recovery_audit_events_type CHECK (event_type IN (
        'DISPATCH_RESERVED', 'DISPATCH_RETRY_SCHEDULED', 'DISPATCH_OUTCOME', 'RECOVERY_VERIFIED',
        'DISPATCH_DENIED', 'APPROVAL_GRANTED', 'APPROVAL_REVOKED'
    ));

ALTER TABLE aiops.recovery_audit_events
    DROP CONSTRAINT IF EXISTS recovery_audit_events_check;

ALTER TABLE aiops.recovery_audit_events
    ADD CONSTRAINT ck_recovery_audit_events_subject CHECK (
        (event_type IN ('DISPATCH_RESERVED', 'DISPATCH_RETRY_SCHEDULED', 'DISPATCH_OUTCOME', 'RECOVERY_VERIFIED')
            AND command_id IS NOT NULL AND approval_id IS NULL)
        OR (event_type IN ('APPROVAL_GRANTED', 'APPROVAL_REVOKED')
            AND approval_id IS NOT NULL AND command_id IS NULL)
        OR (event_type = 'DISPATCH_DENIED'
            AND command_id IS NULL AND approval_id IS NULL)
    );
