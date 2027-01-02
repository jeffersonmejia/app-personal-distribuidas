CREATE TABLE IF NOT EXISTS aiops.platform_secrets (
    secret_key VARCHAR(128) PRIMARY KEY CHECK (secret_key ~ '^[A-Z0-9][A-Z0-9_]{1,127}$'),
    category VARCHAR(32) NOT NULL CHECK (category IN ('ml', 'google', 'github', 'paypal', 'azure', 'aws', 'general')),
    ciphertext BYTEA NOT NULL CHECK (octet_length(ciphertext) >= 16),
    nonce BYTEA NOT NULL CHECK (octet_length(nonce) = 12),
    masked_preview VARCHAR(32) NOT NULL,
    key_version INTEGER NOT NULL DEFAULT 1 CHECK (key_version >= 1),
    updated_by UUID REFERENCES aiops.aiops_users (id) ON DELETE SET NULL,
    created_at TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT statement_timestamp(),
    updated_at TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT statement_timestamp()
);

CREATE INDEX IF NOT EXISTS ix_platform_secrets_category
    ON aiops.platform_secrets (category, secret_key);
