variable "project_name" {
  description = "Short project identifier used as a naming prefix for Azure resources."
  type        = string
  default     = "healops"
}

variable "environment" {
  description = "Deployment environment label (for example: prod, staging, dev)."
  type        = string
  default     = "prod"
}

variable "location" {
  description = "Azure region where all resources are deployed."
  type        = string
  default     = "eastus2"
}

variable "subscription_id" {
  description = "Optional Azure subscription ID. Leave empty to read ARM_SUBSCRIPTION_ID from the environment."
  type        = string
  default     = ""
}

variable "monthly_budget_usd" {
  description = "Monthly cost budget ceiling in USD for the resource group (sized for Azure for Students ~60 USD)."
  type        = number
  default     = 55

  validation {
    condition     = var.monthly_budget_usd > 0 && var.monthly_budget_usd <= 100
    error_message = "monthly_budget_usd must be greater than 0 and at most 100 USD."
  }
}

variable "budget_alert_emails" {
  description = "Email addresses notified when monthly spend crosses 50%, 80%, and 100% of monthly_budget_usd."
  type        = list(string)
  default     = []
}

variable "budget_start_date" {
  description = "Optional ISO-8601 first-of-month start date (YYYY-MM-01T00:00:00Z). Defaults to the current month."
  type        = string
  default     = ""
}

variable "vnet_address_space" {
  description = "CIDR block for the Virtual Network."
  type        = list(string)
  default     = ["10.20.0.0/16"]
}

variable "app_subnet_prefixes" {
  description = "CIDR prefixes for the application subnet."
  type        = list(string)
  default     = ["10.20.1.0/24"]
}

variable "postgres_sku_name" {
  description = "PostgreSQL Flexible Server SKU (B_Standard_B1ms is the lowest-cost burstable tier)."
  type        = string
  default     = "B_Standard_B1ms"
}

variable "postgres_version" {
  description = "PostgreSQL major version for Azure Database for PostgreSQL Flexible Server."
  type        = string
  default     = "16"
}

variable "postgres_storage_mb" {
  description = "PostgreSQL storage size in MB (32768 MB = 32 GiB minimum tier)."
  type        = number
  default     = 32768
}

variable "postgres_database_name" {
  description = "Primary application database name created on the PostgreSQL server."
  type        = string
  default     = "aiops"
}

variable "postgres_admin_username" {
  description = "Administrator login name for PostgreSQL Flexible Server."
  type        = string
  default     = "healopsadmin"
}

variable "postgres_admin_password" {
  description = "Administrator password for PostgreSQL Flexible Server. Supply via TF_VAR_postgres_admin_password or a private tfvars file."
  type        = string
  sensitive   = true
}

variable "container_image_server" {
  description = "Container image reference for the HealOps Rust backend server."
  type        = string
  default     = "ghcr.io/healops/server:latest"
}

variable "container_image_client" {
  description = "Container image reference for the HealOps web client."
  type        = string
  default     = "ghcr.io/healops/client:latest"
}

variable "enable_client_container_app" {
  description = "Whether to deploy an additional Consumption Container App for the HealOps web client."
  type        = bool
  default     = false
}

variable "server_min_replicas" {
  description = "Minimum number of replicas for the HealOps server Container App (0 scales to zero to save credits; 1 avoids cold starts)."
  type        = number
  default     = 0

  validation {
    condition     = var.server_min_replicas >= 0 && var.server_min_replicas <= 5
    error_message = "server_min_replicas must be between 0 and 5."
  }
}

variable "server_max_replicas" {
  description = "Maximum number of replicas for the HealOps server Container App."
  type        = number
  default     = 2

  validation {
    condition     = var.server_max_replicas >= 1 && var.server_max_replicas <= 10
    error_message = "server_max_replicas must be between 1 and 10."
  }
}

variable "server_cpu" {
  description = "vCPU allocation for the HealOps server Container App."
  type        = number
  default     = 0.5
}

variable "server_memory" {
  description = "Memory allocation for the HealOps server Container App."
  type        = string
  default     = "1Gi"
}

variable "server_port" {
  description = "Listening HTTP port exposed by the HealOps server container."
  type        = number
  default     = 8080
}

variable "app_env" {
  description = "Runtime application environment passed to the HealOps server (APP_ENV)."
  type        = string
  default     = "production"
}

variable "config_mode" {
  description = "Configuration mode flag passed to the HealOps server (CONFIG_MODE)."
  type        = string
  default     = "FALSE"
}

variable "tags" {
  description = "Additional resource tags merged with default project tags."
  type        = map(string)
  default     = {}
}
