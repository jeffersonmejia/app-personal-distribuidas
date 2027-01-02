provider "azurerm" {
  features {}

  # Reads ARM_SUBSCRIPTION_ID automatically when var.subscription_id is empty.
  subscription_id = var.subscription_id != "" ? var.subscription_id : null
}
