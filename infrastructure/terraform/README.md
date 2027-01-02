# Terraform Infrastructure

This directory hosts all Terraform IaC stacks for HealOps:

| Stack | Target | Responsibility |
| --- | --- | --- |
| [`azure/`](azure/README.md) | Azure for Students (~60 USD) | Primary environment using Container Apps Consumption, PostgreSQL Flexible Server `B_Standard_B1ms`, and a monthly resource-group cost budget with alerts. |
| [`aws/`](aws/README.md) | AWS Educate / Academy Learner Lab | Backup environment using default VPC/subnets, `LabInstanceProfile` without IAM mutations, temporary session credentials, and optional `db.t3.micro` RDS. |
| Root module (`main.tf`, `modules/`) | AWS Academy Learner Lab (legacy lab host) | Single EC2 host with dedicated VPC, SSH tunnel, and modular compute/network/security layout. |

## AWS Academy Learner Lab (root module)

Terraform prepares one Amazon Linux 2023 x86_64 EC2 host, an encrypted gp3 disk, a dedicated VPC, one public subnet, an internet gateway, a route table and an SSH security group. It reuses the existing `LabInstanceProfile`; it never creates or modifies IAM. Credentials come from the active lab session, following the reference project's approach.

Bootstrap installs Docker and creates `/opt/healops`. Application delivery is still pending: the Windows/WSL startup commands do not deploy to Linux. Docker Compose installation, artifact transfer, separate PostgreSQL instances, client hosting, Linux container inventory and recovery integration require a later deployment implementation. CI continues to report AWS deployment as pending.

## Configuration layout

| File | Responsibility |
| --- | --- |
| `versions.tf` | Terraform/provider requirements, AWS region, account guard and tags. |
| `main.tf` | Connects the network, security and compute modules using the lab inputs. |
| `modules/network/` | Availability zone, VPC, subnet, internet gateway and routing. |
| `modules/security/` | Security group and inbound/outbound rules. |
| `modules/compute/` | Amazon Linux image, EC2 host, disk and existing IAM profile attachment; owns `bootstrap.sh`. |
| `variables.tf` | Inputs and their validation rules. |
| `outputs.tf` | Resource identifiers and SSH tunnel command. |
| `terraform.tfvars.example` | Non-secret example inputs. |
| `moved.tf` | Maps earlier root resource addresses to their module addresses. |

The root module owns lab policy, provider configuration and orchestration. Child modules expose only the inputs and outputs needed to connect their responsibilities. Bootstrap stays beside the host configuration in `modules/compute/`. The `moved` blocks preserve existing resource identity when migrating from the earlier flat layout; review the plan before applying any migration.

## Lab constraints

| Constraint | Configuration |
| --- | --- |
| Restricted IAM | Reuse the existing EC2 profile. The session needs permission to pass that profile. No roles, policies, keys or OIDC providers are created. |
| Temporary credentials | Supply access key, secret key and session token through the AWS credential chain. Renew all three together. Never put credentials in variables, user data or Git. |
| Regions and quotas | Defaults to `us-east-1`; permits `us-west-2`. Your lab's current Readme is authoritative for allowed services, instance types and quotas. |
| Budget | One `t3.medium`, 30 GiB gp3 and standard CPU credits by default. No NAT Gateway, RDS, load balancer, EKS or Elastic IP. EC2, EBS and public IPv4 still consume lab credit. |
| Capacity | The default 4 GiB host is a starting point for selected workloads, not measured capacity for the whole platform. Kibana/Elasticsearch and ML are not installed. |
| Network | SSH from one explicit operator IPv4 `/32`. Application ports are closed by the AWS security group; access installed services through SSH tunnels. |
| State | Local state avoids provisioning a remote backend. Keep state and plans private, backed up and out of Git. One operator at a time. |
| Sessions | Renew credentials and reconcile the resource plan after restarting a lab. Public IPs can change; ending a session does not delete disks or guarantee zero ongoing charges. |

Check **Readme → Service usage and other restrictions** and the remaining budget before applying. The allowlist here is conservative and does not claim to describe every course's quotas. Use existing authorized lab resources when IAM operations are denied. See the [AWS Academy overview](https://aws.amazon.com/training/awsacademy/) and [Learner Lab educator guide](https://d1.awsstatic.com/AWS%20Academy%20Learner%20Lab%20Educator%20Guide.pdf); historical guides can differ from your current course policy.

## Prepare and review

Install Terraform `>=1.8,<2`, AWS CLI and SSH. Start the lab and configure its temporary credentials in the current session or a dedicated AWS profile. Terraform does not load this repository's `.env` automatically. Do not copy credentials from another project.

From the repository root:

```powershell
aws sts get-caller-identity
Copy-Item infrastructure/terraform/terraform.tfvars.example infrastructure/terraform/terraform.tfvars
```

Edit the ignored `terraform.tfvars` with the returned account ID, authorized region, your actual public IPv4 `/32`, and an existing EC2 key pair whose private key you possess. Confirm `LabInstanceProfile` exists. The account ID guard prevents applying to another account. The example IP is reserved documentation space and will not permit your connection.

```powershell
terraform -chdir=infrastructure/terraform init
terraform -chdir=infrastructure/terraform fmt -check
terraform -chdir=infrastructure/terraform validate
terraform -chdir=infrastructure/terraform plan -out=lab.tfplan
```

Review the complete plan and budget. Planning reads AWS without creating resources. Commit the generated `.terraform.lock.hcl` for reproducible provider selection. The AMI lookup selects an Amazon-owned AL2023 image; set `ami_id` to the reviewed image ID to prevent future lookup changes from replacing the host.

To provision the reviewed plan when ready:

```powershell
terraform -chdir=infrastructure/terraform apply lab.tfplan
terraform -chdir=infrastructure/terraform output
```

Apply needs an active authorized session. Local validation does not prove cloud permissions. Inspect `/var/log/cloud-init-output.log` if Docker installation fails; EC2 creation alone does not prove bootstrap or application readiness. Bootstrap downloads distribution packages and does not pin a production host image.

Use the `ssh_tunnel` output with your existing private key to access services once installed. Administrators use `sudo docker`; bootstrap does not grant Docker group access.

## Cleanup and data

The root disk includes local Docker data and is deleted when Terraform terminates this host. AMI or user-data changes can replace the host. Review replacements and preserve required database data first.

To review deletion of this stack:

```powershell
terraform -chdir=infrastructure/terraform plan -destroy -out=cleanup.tfplan
```

Applying `cleanup.tfplan` deletes this stack and its root disk data. Only apply it after reviewing the plan and backing up required data. Preserve state across sessions so subsequent plans reconcile existing resources.
