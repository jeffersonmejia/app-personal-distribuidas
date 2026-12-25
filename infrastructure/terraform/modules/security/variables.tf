variable "project_name" {
  type = string
}

variable "vpc_id" {
  type = string
}

variable "operator_cidr" {
  description = "Operator IPv4 /32 validated by the root module."
  type        = string
}
