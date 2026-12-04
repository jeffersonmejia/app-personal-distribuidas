output "security_group_id" {
  value      = aws_security_group.host.id
  depends_on = [aws_vpc_security_group_ingress_rule.ssh, aws_vpc_security_group_egress_rule.outbound]
}
