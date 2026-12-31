CREATE TABLE IF NOT EXISTS aiops.app_feedback (
    id UUID PRIMARY KEY,
    user_id UUID NOT NULL REFERENCES aiops.aiops_users(id) ON DELETE CASCADE,
    author_name VARCHAR(180) NOT NULL,
    author_username VARCHAR(120) NOT NULL,
    type VARCHAR(40) NOT NULL CHECK (type IN ('Fallo de la app', 'Sugerencia')),
    message TEXT NOT NULL,
    screenshot TEXT NULL,
    location_label VARCHAR(240) NULL,
    latitude DOUBLE PRECISION NULL,
    longitude DOUBLE PRECISION NULL,
    route VARCHAR(512) NOT NULL DEFAULT '/',
    theme VARCHAR(16) NOT NULL DEFAULT 'light',
    accent_color VARCHAR(32) NOT NULL DEFAULT '#007AFF',
    viewport VARCHAR(32) NOT NULL DEFAULT '',
    status VARCHAR(32) NOT NULL DEFAULT 'Nuevo' CHECK (status IN ('Nuevo', 'En revisión', 'Resuelto')),
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_app_feedback_created_at
    ON aiops.app_feedback (created_at DESC);

CREATE INDEX IF NOT EXISTS idx_app_feedback_status_type
    ON aiops.app_feedback (status, type);
