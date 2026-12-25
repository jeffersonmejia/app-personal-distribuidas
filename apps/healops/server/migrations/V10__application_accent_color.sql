ALTER TABLE aiops.supervised_applications
    ADD COLUMN accent_color VARCHAR(7) NOT NULL DEFAULT '#007AFF'
    CHECK (accent_color ~ '^#[0-9A-Fa-f]{6}$');
