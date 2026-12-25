CREATE TABLE aiops.custom_rules (
    id VARCHAR(80) PRIMARY KEY CHECK (id ~ '^[a-z0-9][a-z0-9-]{1,78}[a-z0-9]$'),
    name VARCHAR(120) NOT NULL CHECK (char_length(btrim(name)) BETWEEN 1 AND 120),
    category VARCHAR(24) NOT NULL CHECK (category IN ('HEALTH', 'DIAGNOSIS', 'RISK_ASSESSMENT')),
    description VARCHAR(600) NOT NULL,
    severity VARCHAR(16) NOT NULL CHECK (severity IN ('INFO', 'WARNING', 'CRITICAL')),
    enabled BOOLEAN NOT NULL DEFAULT TRUE,
    condition_summary VARCHAR(240) NOT NULL,
    eligible_for_decision BOOLEAN NOT NULL DEFAULT FALSE,
    created_at TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT statement_timestamp(),
    updated_at TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT statement_timestamp()
);
