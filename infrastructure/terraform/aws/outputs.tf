output "instance_id" {
  description = "EC2 instance ID of the HealOps backup host."
  value       = aws_instance.app.id
}

output "instance_public_ip" {
  description = "Public IPv4 address of the HealOps backup EC2 host."
  value       = aws_instance.app.public_ip
}

output "instance_public_dns" {
  description = "Public DNS hostname of the HealOps backup EC2 host."
  value       = aws_instance.app.public_dns
}

output "security_group_id" {
  description = "ID of the application EC2 security group."
  value       = aws_security_group.app.id
}

output "rds_endpoint" {
  description = "Endpoint of the optional PostgreSQL RDS instance, or null when enable_rds is false."
  value       = var.enable_rds ? aws_db_instance.postgres[0].endpoint : null
}
