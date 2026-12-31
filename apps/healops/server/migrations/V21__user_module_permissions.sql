ALTER TABLE aiops.aiops_users
    ADD COLUMN IF NOT EXISTS module_permissions TEXT[] NULL;
