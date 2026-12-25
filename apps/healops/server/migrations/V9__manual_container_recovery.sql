CREATE TABLE aiops.container_recovery_state (
    id SMALLINT PRIMARY KEY CHECK (id = 1),
    revision BIGINT NOT NULL DEFAULT 0 CHECK (revision >= 0),
    document JSONB NOT NULL CHECK (jsonb_typeof(document) = 'object' AND octet_length(document::text) <= 1048576)
);

-- State is bounded for dashboard reads; audit events remain append-only in the application.
CREATE TABLE aiops.container_recovery_events (
    id UUID PRIMARY KEY,
    incident_id UUID,
    request_id UUID UNIQUE,
    service VARCHAR(16) NOT NULL CHECK (service IN ('auth', 'products', 'orders', 'system')),
    event_type VARCHAR(40) NOT NULL,
    actor_id UUID REFERENCES aiops.aiops_users(id),
    occurred_at_ms BIGINT NOT NULL CHECK (occurred_at_ms >= 0),
    details JSONB NOT NULL CHECK (jsonb_typeof(details) = 'object')
);
CREATE INDEX ix_container_recovery_events_service_time
    ON aiops.container_recovery_events(service, occurred_at_ms DESC);
CREATE INDEX ix_container_recovery_events_incident
    ON aiops.container_recovery_events(incident_id, occurred_at_ms DESC);
