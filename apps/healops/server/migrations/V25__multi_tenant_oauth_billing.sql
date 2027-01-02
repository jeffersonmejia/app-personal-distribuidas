ALTER TABLE aiops.aiops_users
    ALTER COLUMN password_hash DROP NOT NULL,
    ADD COLUMN IF NOT EXISTS email_verified BOOLEAN NOT NULL DEFAULT FALSE,
    ADD COLUMN IF NOT EXISTS avatar_url VARCHAR(512) NOT NULL DEFAULT '',
    ADD COLUMN IF NOT EXISTS onboarding_status VARCHAR(32) NOT NULL DEFAULT 'ACTIVE'
        CHECK (onboarding_status IN ('PENDING_WORKSPACE', 'PENDING_PLAN', 'ACTIVE'));

CREATE UNIQUE INDEX IF NOT EXISTS uq_aiops_users_verified_email
    ON aiops.aiops_users (LOWER(email))
    WHERE email <> '' AND email_verified = TRUE;

CREATE TABLE IF NOT EXISTS aiops.user_identities (
    id UUID PRIMARY KEY,
    user_id UUID NOT NULL REFERENCES aiops.aiops_users (id) ON DELETE CASCADE,
    provider VARCHAR(24) NOT NULL CHECK (provider IN ('google', 'github', 'local')),
    provider_subject VARCHAR(255) NOT NULL,
    provider_email VARCHAR(180) NOT NULL DEFAULT '',
    avatar_url VARCHAR(512) NOT NULL DEFAULT '',
    created_at TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT statement_timestamp(),
    updated_at TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT statement_timestamp(),
    CONSTRAINT uq_user_identities_provider_subject UNIQUE (provider, provider_subject)
);

CREATE INDEX IF NOT EXISTS ix_user_identities_user_id
    ON aiops.user_identities (user_id);

CREATE TABLE IF NOT EXISTS aiops.workspaces (
    id UUID PRIMARY KEY,
    slug VARCHAR(64) NOT NULL UNIQUE CHECK (slug ~ '^[a-z0-9][a-z0-9-]{0,62}[a-z0-9]$'),
    name VARCHAR(120) NOT NULL CHECK (char_length(btrim(name)) BETWEEN 1 AND 120),
    owner_user_id UUID REFERENCES aiops.aiops_users (id) ON DELETE SET NULL,
    plan_tier VARCHAR(16) NOT NULL DEFAULT 'FREE' CHECK (plan_tier IN ('FREE', 'PRO')),
    legal_accepted_at TIMESTAMP WITH TIME ZONE,
    onboarding_completed_at TIMESTAMP WITH TIME ZONE,
    created_at TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT statement_timestamp(),
    updated_at TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT statement_timestamp()
);

CREATE TABLE IF NOT EXISTS aiops.workspace_members (
    workspace_id UUID NOT NULL REFERENCES aiops.workspaces (id) ON DELETE CASCADE,
    user_id UUID NOT NULL REFERENCES aiops.aiops_users (id) ON DELETE CASCADE,
    role VARCHAR(16) NOT NULL CHECK (role IN ('ADMIN', 'DESARROLLADOR', 'OPERADOR')),
    module_permissions JSONB,
    invited_by UUID REFERENCES aiops.aiops_users (id) ON DELETE SET NULL,
    joined_at TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT statement_timestamp(),
    PRIMARY KEY (workspace_id, user_id)
);

CREATE INDEX IF NOT EXISTS ix_workspace_members_user_id
    ON aiops.workspace_members (user_id);

CREATE TABLE IF NOT EXISTS aiops.subscriptions (
    id UUID PRIMARY KEY,
    workspace_id UUID NOT NULL UNIQUE REFERENCES aiops.workspaces (id) ON DELETE CASCADE,
    provider VARCHAR(24) NOT NULL DEFAULT 'none' CHECK (provider IN ('paypal', 'none')),
    provider_subscription_id VARCHAR(128) UNIQUE,
    provider_plan_id VARCHAR(128),
    plan_tier VARCHAR(16) NOT NULL DEFAULT 'FREE' CHECK (plan_tier IN ('FREE', 'PRO')),
    status VARCHAR(32) NOT NULL DEFAULT 'ACTIVE'
        CHECK (status IN ('APPROVAL_PENDING', 'ACTIVE', 'PAST_DUE', 'CANCELLED', 'SUSPENDED', 'EXPIRED')),
    current_period_start TIMESTAMP WITH TIME ZONE,
    current_period_end TIMESTAMP WITH TIME ZONE,
    cancel_at_period_end BOOLEAN NOT NULL DEFAULT FALSE,
    grace_until TIMESTAMP WITH TIME ZONE,
    created_at TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT statement_timestamp(),
    updated_at TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT statement_timestamp()
);

CREATE TABLE IF NOT EXISTS aiops.billing_webhook_events (
    provider VARCHAR(24) NOT NULL,
    event_id VARCHAR(128) NOT NULL,
    event_type VARCHAR(128) NOT NULL,
    resource_id VARCHAR(128),
    payload_json JSONB NOT NULL,
    received_at TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT statement_timestamp(),
    processed_at TIMESTAMP WITH TIME ZONE,
    status VARCHAR(24) NOT NULL DEFAULT 'RECEIVED'
        CHECK (status IN ('RECEIVED', 'PROCESSED', 'IGNORED', 'FAILED')),
    PRIMARY KEY (provider, event_id)
);

CREATE INDEX IF NOT EXISTS ix_billing_webhook_events_received_at
    ON aiops.billing_webhook_events (received_at DESC);

CREATE TABLE IF NOT EXISTS aiops.billing_transactions (
    id UUID PRIMARY KEY,
    subscription_id UUID NOT NULL REFERENCES aiops.subscriptions (id) ON DELETE CASCADE,
    provider_sale_id VARCHAR(128) NOT NULL UNIQUE,
    amount_cents BIGINT NOT NULL CHECK (amount_cents >= 0),
    currency VARCHAR(8) NOT NULL DEFAULT 'USD',
    status VARCHAR(32) NOT NULL,
    paid_at TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT statement_timestamp()
);

CREATE INDEX IF NOT EXISTS ix_billing_transactions_subscription
    ON aiops.billing_transactions (subscription_id, paid_at DESC);

INSERT INTO aiops.workspaces (
    id,
    slug,
    name,
    plan_tier,
    legal_accepted_at,
    onboarding_completed_at
) VALUES (
    '00000000-0000-4000-8000-000000000001'::uuid,
    'default-workspace',
    'HealOps Local',
    'PRO',
    statement_timestamp(),
    statement_timestamp()
) ON CONFLICT (id) DO NOTHING;

INSERT INTO aiops.subscriptions (
    id,
    workspace_id,
    provider,
    plan_tier,
    status
) VALUES (
    '00000000-0000-4000-8000-000000000002'::uuid,
    '00000000-0000-4000-8000-000000000001'::uuid,
    'none',
    'PRO',
    'ACTIVE'
) ON CONFLICT (workspace_id) DO NOTHING;

INSERT INTO aiops.workspace_members (workspace_id, user_id, role, module_permissions)
SELECT
    '00000000-0000-4000-8000-000000000001'::uuid,
    u.id,
    u.role,
    u.module_permissions
FROM aiops.aiops_users AS u
ON CONFLICT (workspace_id, user_id) DO NOTHING;

ALTER TABLE aiops.supervised_applications
    ADD COLUMN IF NOT EXISTS workspace_id UUID NOT NULL
        DEFAULT '00000000-0000-4000-8000-000000000001'::uuid
        REFERENCES aiops.workspaces (id) ON DELETE CASCADE;

CREATE INDEX IF NOT EXISTS ix_supervised_applications_workspace_id
    ON aiops.supervised_applications (workspace_id);

ALTER TABLE aiops.ops_incidents
    ADD COLUMN IF NOT EXISTS workspace_id UUID NOT NULL
        DEFAULT '00000000-0000-4000-8000-000000000001'::uuid
        REFERENCES aiops.workspaces (id) ON DELETE CASCADE;

CREATE INDEX IF NOT EXISTS ix_ops_incidents_workspace_observed
    ON aiops.ops_incidents (workspace_id, last_observed_at DESC);

ALTER TABLE aiops.custom_rules
    ADD COLUMN IF NOT EXISTS workspace_id UUID NOT NULL
        DEFAULT '00000000-0000-4000-8000-000000000001'::uuid
        REFERENCES aiops.workspaces (id) ON DELETE CASCADE;

CREATE INDEX IF NOT EXISTS ix_custom_rules_workspace_id
    ON aiops.custom_rules (workspace_id);

ALTER TABLE aiops.audit_events
    ADD COLUMN IF NOT EXISTS workspace_id UUID NOT NULL
        DEFAULT '00000000-0000-4000-8000-000000000001'::uuid
        REFERENCES aiops.workspaces (id) ON DELETE CASCADE;

CREATE INDEX IF NOT EXISTS ix_audit_events_workspace_occurred
    ON aiops.audit_events (workspace_id, occurred_at DESC);
