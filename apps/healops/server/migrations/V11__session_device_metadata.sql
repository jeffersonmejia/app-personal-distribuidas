ALTER TABLE aiops.refresh_tokens
    ADD COLUMN user_agent VARCHAR(512),
    ADD COLUMN client_ip VARCHAR(64);
