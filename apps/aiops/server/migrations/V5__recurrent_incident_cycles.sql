ALTER TABLE aiops.ops_incidents
    DROP CONSTRAINT IF EXISTS ops_incidents_fingerprint_key;

CREATE UNIQUE INDEX IF NOT EXISTS ux_ops_incidents_active_fingerprint
    ON aiops.ops_incidents (fingerprint)
    WHERE status NOT IN ('RESUELTO', 'FALLIDO');
