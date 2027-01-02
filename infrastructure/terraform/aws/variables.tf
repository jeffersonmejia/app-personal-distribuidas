variable "project_name" {
  description = "Short project identifier used as a naming prefix for AWS resources."
  type        = string
  default     = "healops"
}

variable "environment" {
  description = "Deployment environment label (for example: backup, lab, staging)."
  type        = string
  default     = "backup"
}

variable "aws_region" {
  description = "AWS region supported by AWS Educate / Academy Learner Lab."
  type        = string
  default     = "us-east-1"
}

variable "instance_type" {
  description = "EC2 instance type for running the HealOps Docker Compose stack."
  type        = string
  default     = "t3.small"
}

variable "lab_instance_profile_name" {
  description = "Pre-existing IAM instance profile name provided by AWS Educate / Academy Learner Lab."
  type        = string
  default     = "LabInstanceProfile"
}

variable "allowed_ssh_cidr" {
  description = "CIDR block allowed to connect over SSH (port 22), e.g. '203.0.113.10/32'. Leave empty to disable SSH ingress."
  type        = string
  default     = ""
}

variable "enable_api_port_8080" {
  description = "Whether to expose port 8080 directly on the EC2 security group for the HealOps API."
  type        = bool
  default     = true
}

variable "ssh_key_name" {
  description = "Optional existing EC2 key pair name for SSH access."
  type        = string
  default     = ""
}

variable "root_volume_size_gb" {
  description = "Size of the encrypted gp3 root EBS volume in GiB."
  type        = number
  default     = 20
}

variable "enable_rds" {
  description = "Set to true to provision an optional db.t3.micro PostgreSQL 16 RDS instance; false keeps PostgreSQL local in Docker on EC2 at zero extra cost."
  type        = bool
  default     = false
}

variable "db_name" {
  description = "Database name created when enable_rds is true."
  type        = string
  default     = "aiops"
}

variable "db_username" {
  description = "Master username for the optional RDS PostgreSQL instance."
  type        = string
  default     = "healopsadmin"
}

variable "db_password" {
  description = "Master password for the optional RDS PostgreSQL instance. Supply via TF_VAR_db_password when enable_rds is true."
  type        = string
  default     = ""
  sensitive   = true
}

variable "tags" {
  description = "Additional resource tags merged with default project tags."
  type        = map(string)
  default     = {}
}
