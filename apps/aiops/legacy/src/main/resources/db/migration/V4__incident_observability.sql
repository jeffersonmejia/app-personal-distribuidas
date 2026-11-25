CREATE TABLE aiops.ops_incidents (
    id UUID PRIMARY KEY,
    fingerprint VARCHAR(160) NOT NULL UNIQUE,
    correlation_id UUID NOT NULL,
    service_id VARCHAR(64) NOT NULL,
    severity VARCHAR(16) NOT NULL CHECK (severity IN ('INFO', 'WARNING', 'CRITICAL')),
    status VARCHAR(32) NOT NULL CHECK (status IN (
        'DETECTADO', 'EN_DIAGNOSTICO', 'PENDIENTE_APROBACION',
        'EN_RECUPERACION', 'RESUELTO', 'FALLIDO'
    )),
    title VARCHAR(240) NOT NULL,
    probable_cause VARCHAR(1000),
    confidence DOUBLE PRECISION CHECK (confidence BETWEEN 0 AND 1),
    evidence_summary VARCHAR(2000) NOT NULL,
    first_observed_at TIMESTAMP WITH TIME ZONE NOT NULL,
    last_observed_at TIMESTAMP WITH TIME ZONE NOT NULL,
    resolved_at TIMESTAMP WITH TIME ZONE,
    CONSTRAINT ck_ops_incident_time CHECK (last_observed_at >= first_observed_at)
);

CREATE INDEX ix_ops_incidents_observed_at
    ON aiops.ops_incidents (last_observed_at DESC);

CREATE TABLE aiops.ops_incident_events (
    id UUID PRIMARY KEY,
    incident_id UUID NOT NULL REFERENCES aiops.ops_incidents (id),
    correlation_id UUID NOT NULL,
    event_type VARCHAR(32) NOT NULL CHECK (event_type IN ('OBSERVATION', 'STATE_CHANGE', 'DIAGNOSIS')),
    summary VARCHAR(1000) NOT NULL,
    occurred_at TIMESTAMP WITH TIME ZONE NOT NULL
);
CREATE INDEX ix_ops_incident_events_incident_time
    ON aiops.ops_incident_events (incident_id, occurred_at);
CREATE INDEX ix_ops_incident_events_time
    ON aiops.ops_incident_events (occurred_at);

CREATE TABLE aiops.ops_notification_reads (
    event_id UUID NOT NULL REFERENCES aiops.ops_incident_events (id),
    user_id UUID NOT NULL REFERENCES aiops.aiops_users (id),
    read_at TIMESTAMP WITH TIME ZONE NOT NULL,
    PRIMARY KEY (event_id, user_id)
);
