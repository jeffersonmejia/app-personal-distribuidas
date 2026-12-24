CREATE TABLE aiops.supervised_applications (
    id UUID PRIMARY KEY,
    slug VARCHAR(64) NOT NULL UNIQUE CHECK (slug ~ '^[a-z0-9][a-z0-9-]{0,62}[a-z0-9]$'),
    name VARCHAR(120) NOT NULL CHECK (char_length(btrim(name)) BETWEEN 1 AND 120),
    description VARCHAR(1000),
    environment VARCHAR(16) NOT NULL CHECK (environment IN ('LOCAL', 'DEVELOPMENT', 'STAGING', 'PRODUCTION')),
    enabled BOOLEAN NOT NULL DEFAULT TRUE,
    prometheus_base_url VARCHAR(512) NOT NULL,
    scrape_interval_seconds INTEGER NOT NULL CHECK (scrape_interval_seconds BETWEEN 1 AND 300),
    http5xx_rate_threshold DOUBLE PRECISION NOT NULL CHECK (http5xx_rate_threshold >= 0 AND http5xx_rate_threshold <= 1),
    latency_p95_ms_threshold DOUBLE PRECISION NOT NULL CHECK (latency_p95_ms_threshold > 0),
    cpu_usage_threshold DOUBLE PRECISION NOT NULL CHECK (cpu_usage_threshold >= 0 AND cpu_usage_threshold <= 1),
    memory_usage_threshold DOUBLE PRECISION NOT NULL CHECK (memory_usage_threshold >= 0 AND memory_usage_threshold <= 1),
    stale_after_seconds INTEGER NOT NULL CHECK (stale_after_seconds BETWEEN 1 AND 300),
    created_at TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT statement_timestamp(),
    updated_at TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT statement_timestamp()
);

CREATE TABLE aiops.supervised_application_services (
    id UUID PRIMARY KEY,
    application_id UUID NOT NULL REFERENCES aiops.supervised_applications (id) ON DELETE CASCADE,
    service_key VARCHAR(64) NOT NULL CHECK (service_key ~ '^[a-z0-9][a-z0-9._-]{1,63}$'),
    display_name VARCHAR(120) NOT NULL CHECK (char_length(btrim(display_name)) BETWEEN 1 AND 120),
    kind VARCHAR(16) NOT NULL CHECK (kind IN ('APPLICATION', 'SERVICE', 'DATABASE')),
    base_url VARCHAR(512) NOT NULL,
    health_path VARCHAR(256) NOT NULL,
    metrics_path VARCHAR(256) NOT NULL,
    depends_on JSONB NOT NULL DEFAULT '[]'::jsonb CHECK (jsonb_typeof(depends_on) = 'array'),
    created_at TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT statement_timestamp(),
    updated_at TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT statement_timestamp(),
    CONSTRAINT uq_supervised_application_services_key UNIQUE (application_id, service_key)
);

CREATE INDEX ix_supervised_application_services_app_id
    ON aiops.supervised_application_services (application_id, service_key);

CREATE TABLE aiops.supervised_application_secrets (
    id UUID PRIMARY KEY,
    application_id UUID NOT NULL REFERENCES aiops.supervised_applications (id) ON DELETE CASCADE,
    secret_key VARCHAR(128) NOT NULL CHECK (secret_key ~ '^[A-Za-z0-9][A-Za-z0-9._-]{1,127}$'),
    description VARCHAR(500),
    ciphertext BYTEA NOT NULL CHECK (octet_length(ciphertext) >= 16),
    nonce BYTEA NOT NULL CHECK (octet_length(nonce) = 12),
    masked_preview VARCHAR(32) NOT NULL,
    key_version INTEGER NOT NULL CHECK (key_version >= 1),
    created_at TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT statement_timestamp(),
    updated_at TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT statement_timestamp(),
    CONSTRAINT uq_supervised_application_secrets_key UNIQUE (application_id, secret_key)
);

CREATE INDEX ix_supervised_application_secrets_app_id
    ON aiops.supervised_application_secrets (application_id, secret_key);

INSERT INTO aiops.supervised_applications (
    id,
    slug,
    name,
    description,
    environment,
    enabled,
    prometheus_base_url,
    scrape_interval_seconds,
    http5xx_rate_threshold,
    latency_p95_ms_threshold,
    cpu_usage_threshold,
    memory_usage_threshold,
    stale_after_seconds
) VALUES (
    '11111111-1111-4111-8111-111111111101'::uuid,
    'microservices-lab',
    'Microservices Lab',
    'Laboratorio local de tres microservicios (Auth, Productos y Pedidos).',
    'LOCAL',
    TRUE,
    'http://127.0.0.1:9090',
    3,
    0.01,
    500.0,
    0.85,
    0.85,
    15
) ON CONFLICT (slug) DO NOTHING;

INSERT INTO aiops.supervised_application_services (
    id,
    application_id,
    service_key,
    display_name,
    kind,
    base_url,
    health_path,
    metrics_path,
    depends_on
)
SELECT
    seed.id,
    app.id,
    seed.service_key,
    seed.display_name,
    seed.kind,
    seed.base_url,
    seed.health_path,
    seed.metrics_path,
    seed.depends_on
FROM aiops.supervised_applications AS app
CROSS JOIN (
    VALUES
        (
            '11111111-1111-4111-8111-111111111201'::uuid,
            'microservices-auth',
            'Auth',
            'SERVICE',
            'http://127.0.0.1:18084',
            '/actuator/health/readiness',
            '/actuator/prometheus',
            '[]'::jsonb
        ),
        (
            '11111111-1111-4111-8111-111111111202'::uuid,
            'microservices-products',
            'Productos',
            'SERVICE',
            'http://127.0.0.1:18082',
            '/actuator/health/readiness',
            '/actuator/prometheus',
            '[]'::jsonb
        ),
        (
            '11111111-1111-4111-8111-111111111203'::uuid,
            'microservices-orders',
            'Pedidos',
            'SERVICE',
            'http://127.0.0.1:18083',
            '/actuator/health/readiness',
            '/actuator/prometheus',
            '["microservices-products"]'::jsonb
        )
) AS seed(id, service_key, display_name, kind, base_url, health_path, metrics_path, depends_on)
WHERE app.slug = 'microservices-lab'
ON CONFLICT (application_id, service_key) DO NOTHING;
