# Kibana log observability

This directory marks future work for log search and analysis with Kibana. It is separate from [`../prometheus/`](../prometheus/), which configures Prometheus metrics, and [`../grafana/`](../grafana/), which provides metrics dashboards. The current [`../compose.yaml`](../compose.yaml) runs only Prometheus and Grafana.

Kibana is not configured or started by this repository. A future implementation must select and configure a compatible log backend, such as Elasticsearch or OpenSearch, add log collection and retention policies, and measure storage, memory, and CPU use before enabling the stack locally or in CI.
