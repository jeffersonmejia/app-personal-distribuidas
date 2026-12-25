output "vpc_id" {
  value = aws_vpc.lab.id
}

output "subnet_id" {
  description = "Subnet ready for host bootstrap outbound traffic."
  value       = aws_subnet.lab.id
  depends_on  = [aws_route_table_association.lab, aws_internet_gateway.lab]
}
