# Infrastructure map

Infrastructure is organized by operational responsibility. Each area has its own configuration and may use a different technology or startup workflow.

| Area | Location | Technology and role |
| --- | --- | --- |
| Persistence | `database/` | PostgreSQL initialization for the separate HealOps and Microservices databases; instances are defined in the root `compose.yaml`. |
| Optional application cache | [`cache/`](cache/README.md) | Independent Redis Compose project for HealOps incident list reads, with a two-second TTL and PostgreSQL fallback. |
| Metrics observability | `observability/` | The `observability/compose.yaml` project runs Prometheus and Grafana. Local executable workflows through `dev-tools observability` are also available. |
| Network gateway | `network/` | Traefik routes local Microservices API traffic. `network/compose.yaml` also composes the protected workload. |
| Security detection | `security/` | CrowdSec acquisition configuration for identifying suspicious traffic in Traefik access logs; the bouncer applies local decisions. |
| AWS lab infrastructure | [`terraform/`](terraform/README.md) | Terraform host and network foundation for AWS Academy Learner Lab, reusing its existing IAM profile. |

The network and security components are integrated by the network Compose project, but their configuration is kept in separate directories to make routing and IOC detection responsibilities clear. The network protection workflow and its limits are documented in [`network/README.md`](network/README.md). Metrics observability is an independent Compose project; its configuration and startup instructions are in [`observability/README.md`](observability/README.md). Prometheus, Grafana, and planned Kibana log observability each have their own directory under `observability/`.

Kibana and a log storage backend are future work; no centralized log analytics stack is configured here yet. See [`observability/kibana/README.md`](observability/kibana/README.md).
