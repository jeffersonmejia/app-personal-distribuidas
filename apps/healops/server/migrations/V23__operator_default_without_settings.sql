UPDATE aiops.role_module_permissions
SET module_permissions = ARRAY['overview', 'topology', 'incidents', 'logs'],
    updated_at = NOW()
WHERE role = 'OPERADOR'
  AND module_permissions = ARRAY['overview', 'topology', 'incidents', 'logs', 'settings'];
