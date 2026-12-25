module "network" {
  source       = "./modules/network"
  project_name = var.project_name
}

module "security" {
  source        = "./modules/security"
  project_name  = var.project_name
  vpc_id        = module.network.vpc_id
  operator_cidr = var.operator_cidr
}

module "compute" {
  source               = "./modules/compute"
  project_name         = var.project_name
  ami_id               = var.ami_id
  instance_type        = var.instance_type
  subnet_id            = module.network.subnet_id
  security_group_id    = module.security.security_group_id
  key_pair_name        = var.key_pair_name
  lab_instance_profile = var.lab_instance_profile
  root_volume_gib      = var.root_volume_gib
}
