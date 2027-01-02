# HealOps Backup Infrastructure (AWS Educate / Academy Learner Lab)

Terraform configuration for the backup HealOps cloud environment on **AWS Educate / AWS Academy Learner Lab**.

## AWS Educate / Learner Lab constraints respected

- **No IAM resource creation**: Does not create `aws_iam_role`, `aws_iam_policy`, or `aws_iam_instance_profile`, which are blocked by Learner Lab IAM restrictions. Reuses the pre-provisioned `LabInstanceProfile` via `var.lab_instance_profile_name`.
- **Default VPC and subnets**: Uses `data.aws_vpc.default` and `data.aws_subnets.default` to avoid VPC, NAT Gateway, and Elastic IP quota issues.
- **Temporary session credentials**: Never hardcodes credentials; the AWS provider reads `AWS_ACCESS_KEY_ID`, `AWS_SECRET_ACCESS_KEY`, and `AWS_SESSION_TOKEN` from the environment.
- **Low-cost compute and optional database**: Provisions a single `t3.small` Amazon Linux 2023 EC2 instance with an encrypted `20 GiB` `gp3` volume and Docker + Docker Compose v2 pre-installed via `user_data`. PostgreSQL can run locally in Docker (`enable_rds = false`, default) or on an optional `db.t3.micro` PostgreSQL 16 RDS instance (`enable_rds = true`).

## Exporting temporary credentials

From the AWS Academy Learner Lab console (**AWS Details -> Show**), export the temporary session credentials into your shell before running Terraform:

```powershell
$env:AWS_ACCESS_KEY_ID     = "<temporary-access-key-id>"
$env:AWS_SECRET_ACCESS_KEY = "<temporary-secret-access-key>"
$env:AWS_SESSION_TOKEN     = "<temporary-session-token>"
$env:AWS_DEFAULT_REGION    = "us-east-1"

# Required only if enable_rds = true:
# $env:TF_VAR_db_password = "<strong-database-password>"
```

## Usage

Run all commands from `infrastructure/terraform/aws/`:

```powershell
Copy-Item terraform.tfvars.example terraform.tfvars
# Edit terraform.tfvars (do not commit it)

terraform init
terraform validate
terraform plan -out tfplan
terraform apply tfplan
```

To tear down the environment before your lab session ends:

```powershell
terraform destroy
```
