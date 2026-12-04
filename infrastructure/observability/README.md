# Observability stack

This directory owns metrics and log observability configuration. The Compose project currently runs Prometheus and Grafana; Kibana has a separate future-work guide and is not started by this stack.

## Start Prometheus and Grafana with Compose

From the repository root, enter a local Grafana admin password without echoing it, then start the project:

```powershell
$grafanaSecurePassword = Read-Host "Grafana admin password" -AsSecureString
$grafanaPasswordPointer = [Runtime.InteropServices.Marshal]::SecureStringToBSTR($grafanaSecurePassword)
try {
    $env:GRAFANA_ADMIN_PASSWORD = [Runtime.InteropServices.Marshal]::PtrToStringBSTR($grafanaPasswordPointer)
    docker compose --file infrastructure/observability/compose.yaml up --detach
} finally {
    [Runtime.InteropServices.Marshal]::ZeroFreeBSTR($grafanaPasswordPointer)
    Remove-Item Env:GRAFANA_ADMIN_PASSWORD -ErrorAction SilentlyContinue
}
```

The services bind only to loopback: Prometheus at `http://127.0.0.1:9090` and Grafana at `http://127.0.0.1:3000`. Grafana uses username `admin` and the password supplied at startup. Data persists in Compose-managed volumes. The Compose stack caps Prometheus at 512 MiB and 0.5 CPU, and Grafana at 384 MiB and 0.25 CPU; these are resource ceilings, not measured usage.

Prometheus scrapes the AIOps metrics endpoint on the host at `host.docker.internal:8080/actuator/prometheus` every second. Start the AIOps API first and configure it to bind to an address reachable from Docker Desktop. The sample `.env.example` binds to loopback, which is not reachable from the Prometheus container; keep host firewall access restricted to the local Docker environment. The container config is kept in `prometheus/compose-prometheus.yml`; the existing `prometheus/prometheus.yml` remains for the local executable workflow, which keeps both services on loopback.

The existing `dev-tools observability prometheus` and `dev-tools observability grafana` commands launch local executables. Choose either that workflow or this Compose project; both use ports 9090 and 3000 by default and should not run at the same time. To use a different Grafana port with Compose, set `GRAFANA_PORT` before starting it.

## Future log observability

See [`kibana/README.md`](kibana/README.md) for the separate planned Kibana and log-storage pipeline. Kibana and its backend are not included in this Compose project.
