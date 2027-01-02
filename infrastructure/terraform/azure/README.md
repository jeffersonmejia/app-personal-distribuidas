# HealOps Primary Infrastructure (Azure)

Terraform configuration for the primary HealOps cloud environment on **Azure for Students**, sized to stay within a **~60 USD/month** budget with built-in cost alerts.

## Provisioned resources

- **Resource Group** (`azurerm_resource_group`)
- **Virtual Network and Subnet** (`azurerm_virtual_network`, `azurerm_subnet`)
- **Log Analytics Workspace** (`azurerm_log_analytics_workspace`, `PerGB2018`, 30-day minimum retention)
- **Azure Container Apps** (`azurerm_container_app_environment`, `azurerm_container_app`) on the Consumption plan (`0.5` vCPU, `1Gi` RAM, configurable `min_replicas = 0` or `1`, plus optional web client Container App)
- **Azure Database for PostgreSQL Flexible Server** (`azurerm_postgresql_flexible_server` `B_Standard_B1ms`, PostgreSQL `16`, `32 GiB` storage, 7-day backup retention, single zone) and database `aiops`
- **Monthly Consumption Budget** (`azurerm_consumption_budget_resource_group`) set to `monthly_budget_usd` (default `55` USD) with actual-spend alerts at **50%**, **80%**, and **100%**

## Authentication environment variables

Authenticate with an Azure Service Principal (recommended for CI/CD) or `az login` for local runs. Map Azure credentials to the `ARM_*` variables expected by the `hashicorp/azurerm` provider:

```powershell
# Standard Azure credentials
$env:AZURE_TENANT_ID       = "<tenant-id>"
$env:AZURE_CLIENT_ID       = "<client-id>"
$env:AZURE_CLIENT_SECRET   = "<client-secret>"
$env:AZURE_SUBSCRIPTION_ID = "<subscription-id>"

# Terraform azurerm provider environment variables
$env:ARM_TENANT_ID       = $env:AZURE_TENANT_ID
$env:ARM_CLIENT_ID       = $env:AZURE_CLIENT_ID
$env:ARM_CLIENT_SECRET   = $env:AZURE_CLIENT_SECRET
$env:ARM_SUBSCRIPTION_ID = $env:AZURE_SUBSCRIPTION_ID

# Sensitive Terraform variable
$env:TF_VAR_postgres_admin_password = "<strong-database-password>"
```

## Estimated monthly cost breakdown (`eastus2`, ~60 USD budget)

| Component | Configuration | Estimated monthly cost (USD) |
| --- | --- | --- |
| Azure Database for PostgreSQL Flexible Server | `B_Standard_B1ms` (1 vCPU, 2 GiB RAM) + 32 GiB storage | ~16–20 |
| Azure Container Apps (HealOps server) | Consumption plan, `0.5` vCPU, `1Gi` RAM (`min_replicas = 0` uses free grant first; `min_replicas = 1` continuous) | ~0–22 |
| Log Analytics Workspace | `PerGB2018`, 30-day retention, low ingestion (< 5 GB/month free tier) | ~0–5 |
| Virtual Network and egress | Standard VNet + light student/demo outbound traffic | ~0–3 |
| **Total estimate** | Guarded by `monthly_budget_usd = 55` with 50% / 80% / 100% alerts | **~16–50 USD/month** |

> Costs are estimates for `eastus2` and vary with active replica hours, database uptime, and log ingestion volume. Setting `server_min_replicas = 0` keeps idle compute costs near zero.

## Usage

Run all commands from `infrastructure/terraform/azure/`:

```powershell
Copy-Item terraform.tfvars.example terraform.tfvars
# Edit terraform.tfvars (do not commit it)

terraform init
terraform validate
terraform plan -out tfplan
terraform apply tfplan
```

To tear down the environment and stop billing:

```powershell
terraform destroy
```
