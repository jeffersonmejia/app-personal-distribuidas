output "resource_group_name" {
  description = "Name of the Azure Resource Group."
  value       = azurerm_resource_group.main.name
}

output "resource_group_id" {
  description = "Resource ID of the Azure Resource Group."
  value       = azurerm_resource_group.main.id
}

output "container_app_server_fqdn" {
  description = "Public HTTPS FQDN of the HealOps server Container App."
  value       = azurerm_container_app.server.ingress[0].fqdn
}

output "container_app_client_fqdn" {
  description = "Public HTTPS FQDN of the optional HealOps client Container App, or null if disabled."
  value       = var.enable_client_container_app ? azurerm_container_app.client[0].ingress[0].fqdn : null
}

output "postgresql_fqdn" {
  description = "FQDN of the Azure Database for PostgreSQL Flexible Server."
  value       = azurerm_postgresql_flexible_server.main.fqdn
}

output "postgresql_database_name" {
  description = "Name of the provisioned PostgreSQL database."
  value       = azurerm_postgresql_flexible_server_database.aiops.name
}

output "budget_id" {
  description = "Resource ID of the monthly Azure Consumption Budget."
  value       = azurerm_consumption_budget_resource_group.monthly.id
}
