output "instance_id" {
  description = "Lab host; its public address can change after stop/start."
  value       = module.compute.instance_id
}

output "public_ip" {
  value = module.compute.public_ip
}

output "vpc_id" {
  value = module.network.vpc_id
}

output "ssh_tunnel" {
  description = "Replace the private key path; forwards local-only dashboards and API."
  value       = "ssh -i <private-key-path> -N -L 3000:127.0.0.1:3000 -L 9090:127.0.0.1:9090 -L 8080:127.0.0.1:8080 ec2-user@${module.compute.public_ip}"
}
