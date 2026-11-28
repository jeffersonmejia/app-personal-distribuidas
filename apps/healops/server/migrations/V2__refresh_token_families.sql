CREATE TABLE aiops.refresh_tokens (
    id UUID PRIMARY KEY,
    family_id UUID NOT NULL,
    token_hash VARCHAR(64) NOT NULL UNIQUE,
    user_id UUID NOT NULL REFERENCES aiops.aiops_users (id),
    issued_at TIMESTAMP WITH TIME ZONE NOT NULL,
    expires_at TIMESTAMP WITH TIME ZONE NOT NULL,
    consumed_at TIMESTAMP WITH TIME ZONE,
    revoked_at TIMESTAMP WITH TIME ZONE,
    CONSTRAINT ck_refresh_token_expiration CHECK (expires_at > issued_at),
    CONSTRAINT ck_refresh_token_consumption CHECK (consumed_at IS NULL OR consumed_at >= issued_at)
);

CREATE INDEX ix_refresh_tokens_family_id ON aiops.refresh_tokens (family_id);
CREATE INDEX ix_refresh_tokens_user_id ON aiops.refresh_tokens (user_id);
