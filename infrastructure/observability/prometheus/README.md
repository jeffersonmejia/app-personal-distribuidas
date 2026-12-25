# Prometheus local

For the Docker Compose workflow, use [`../README.md`](../README.md). This guide documents the separate local executable workflow.

`prometheus.yml` scrapea AIOps desde `127.0.0.1:8080/actuator/prometheus` cada segundo. El servidor Spring Boot ya se enlaza a loopback; Prometheus también enlaza su listener HTTP a loopback.

En Windows, ejecuta `dev-tools observability prometheus --executable <ruta-a-prometheus.exe>`. La CLI almacena TSDB/configuración generada en `%LOCALAPPDATA%\AIOps\prometheus`, limita retención a siete días y enlaza la UI en `127.0.0.1:9090`. El puerto AIOps predeterminado es 8080; si `AIOPS_SERVER_PORT` cambia, pasa el mismo valor con `--aiops-port`. El binario de Prometheus se instala por separado; no se descarga ni ejecuta automáticamente.

La configuración solo añade el target AIOps que existe hoy. Los targets de Auth, Productos y Pedidos se incorporarán cuando esos servicios tengan métricas reales.
