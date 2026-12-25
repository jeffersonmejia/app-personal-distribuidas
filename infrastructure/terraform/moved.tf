# Preserve resource identity if an earlier flat configuration was applied.
moved {
  from = aws_vpc.lab
  to   = module.network.aws_vpc.lab
}

moved {
  from = aws_subnet.lab
  to   = module.network.aws_subnet.lab
}

moved {
  from = aws_internet_gateway.lab
  to   = module.network.aws_internet_gateway.lab
}

moved {
  from = aws_route_table.lab
  to   = module.network.aws_route_table.lab
}

moved {
  from = aws_route_table_association.lab
  to   = module.network.aws_route_table_association.lab
}

moved {
  from = aws_security_group.host
  to   = module.security.aws_security_group.host
}

moved {
  from = aws_vpc_security_group_ingress_rule.ssh
  to   = module.security.aws_vpc_security_group_ingress_rule.ssh
}

moved {
  from = aws_vpc_security_group_egress_rule.outbound
  to   = module.security.aws_vpc_security_group_egress_rule.outbound
}

moved {
  from = aws_instance.host
  to   = module.compute.aws_instance.host
}
