CREATE TABLE auth.lab_users (
    id UUID PRIMARY KEY,
    username VARCHAR(64) NOT NULL,
    normalized_username VARCHAR(64) NOT NULL UNIQUE,
    password_hash VARCHAR(100) NOT NULL,
    role VARCHAR(16) NOT NULL CHECK (role IN ('ADMIN', 'USER')),
    active BOOLEAN NOT NULL DEFAULT TRUE,
    created_at TIMESTAMP WITH TIME ZONE NOT NULL,
    CONSTRAINT ck_lab_users_username_lowercase CHECK (normalized_username = LOWER(username))
);

CREATE TABLE auth.bootstrap_guard (
    id SMALLINT PRIMARY KEY CHECK (id = 1),
    consumed BOOLEAN NOT NULL DEFAULT FALSE
);
INSERT INTO auth.bootstrap_guard (id, consumed) VALUES (1, FALSE);

CREATE TABLE auth.audit_events (
    id UUID PRIMARY KEY,
    event_type VARCHAR(64) NOT NULL,
    actor_type VARCHAR(32) NOT NULL CHECK (actor_type IN ('USER', 'SYSTEM_BOOTSTRAP')),
    actor_id UUID REFERENCES auth.lab_users (id),
    subject_id UUID NOT NULL REFERENCES auth.lab_users (id),
    correlation_id UUID NOT NULL,
    occurred_at TIMESTAMP WITH TIME ZONE NOT NULL,
    CONSTRAINT ck_lab_audit_actor CHECK (
        (actor_type = 'SYSTEM_BOOTSTRAP' AND actor_id IS NULL)
        OR (actor_type = 'USER' AND actor_id IS NOT NULL)
    )
);
CREATE INDEX ix_lab_audit_occurred_at ON auth.audit_events (occurred_at);
