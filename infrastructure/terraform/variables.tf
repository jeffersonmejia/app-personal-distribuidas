variable "aws_region" {
  description = "Region authorized by the active Learner Lab instructions."
  type        = string
  default     = "us-east-1"
  validation {
    condition     = contains(["us-east-1", "us-west-2"], var.aws_region)
    error_message = "Select a Learner Lab region: us-east-1 or us-west-2."
  }
}

variable "aws_account_id" {
  description = "Expected lab account ID; prevents applying to another AWS account."
  type        = string
  validation {
    condition     = can(regex("^[0-9]{12}$", var.aws_account_id))
    error_message = "Supply the 12-digit lab account ID."
  }
}

variable "project_name" {
  type        = string
  description = "Resource prefix, unique within the lab account and region."
  default     = "healops-lab"
  validation {
    condition     = can(regex("^[a-z][a-z0-9-]{2,24}$", var.project_name))
    error_message = "Use 3-25 lowercase letters, digits or hyphens, starting with a letter."
  }
}

variable "instance_type" {
  type        = string
  description = "Conservative x86 instance allowlist; confirm availability in the lab."
  default     = "t3.medium"
  validation {
    condition     = contains(["t3.small", "t3.medium", "t3.large"], var.instance_type)
    error_message = "Choose t3.small, t3.medium or t3.large."
  }
}

variable "lab_instance_profile" {
  type        = string
  description = "Existing EC2 instance profile; Terraform never creates or modifies IAM."
  default     = "LabInstanceProfile"
}

variable "key_pair_name" {
  type        = string
  description = "Existing EC2 key pair. Keep its private key outside Terraform."
}

variable "operator_cidr" {
  type        = string
  description = "Operator public IPv4 address as a /32; SSH is the only inbound port."
  validation {
    condition     = can(cidrnetmask(var.operator_cidr)) && can(regex("/32$", var.operator_cidr))
    error_message = "Supply one IPv4 address with a /32 prefix."
  }
}

variable "ami_id" {
  type        = string
  description = "Optional pinned Amazon Linux 2023 x86_64 AMI; empty selects the current Amazon image."
  default     = ""
}

variable "root_volume_gib" {
  type        = number
  description = "Encrypted gp3 root disk, including local Docker data."
  default     = 30
  validation {
    condition     = var.root_volume_gib >= 20 && var.root_volume_gib <= 100 && floor(var.root_volume_gib) == var.root_volume_gib
    error_message = "Use a whole number from 20 to 100 GiB."
  }
}
