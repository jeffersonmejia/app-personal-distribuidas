CREATE TABLE IF NOT EXISTS aiops.role_module_permissions (
    role TEXT PRIMARY KEY,
    module_permissions TEXT[] NOT NULL,
    updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

INSERT INTO aiops.role_module_permissions (role, module_permissions)
VALUES
    ('DESARROLLADOR', ARRAY['overview','topology','incidents','logs','audit','lab','model','management','settings']),
    ('ADMIN', ARRAY['overview','topology','incidents','logs','audit','lab','settings']),
    ('OPERADOR', ARRAY['overview','topology','incidents','logs','settings'])
ON CONFLICT (role) DO NOTHING;
