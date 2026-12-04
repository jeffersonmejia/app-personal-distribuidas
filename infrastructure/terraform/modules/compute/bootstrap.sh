#!/bin/bash
set -euo pipefail

# Host preparation only. Application artifacts and secrets are installed separately.
dnf install -y docker
systemctl enable --now docker
install -d -m 0750 -o ec2-user -g ec2-user /opt/healops
