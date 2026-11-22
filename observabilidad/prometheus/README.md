# Prometheus local

`prometheus.yml` scrapea AIOps desde `127.0.0.1:8080/actuator/prometheus` cada segundo. El servidor Spring Boot ya se enlaza a loopback; Prometheus también enlaza su listener HTTP a loopback.

En Windows, ejecuta `scripts/Start-Prometheus.ps1 -PrometheusExecutable <ruta-a-prometheus.exe>`. El script almacena TSDB/configuración generada en `%LOCALAPPDATA%\AIOps\prometheus`, limita retención a siete días y enlaza la UI en `127.0.0.1:9090`. El puerto AIOps predeterminado es 8080; si `AIOPS_SERVER_PORT` cambia, pasa el mismo valor con `-AioPsPort`. El binario de Prometheus se instala por separado; no se descarga ni ejecuta automáticamente.

La configuración solo añade el target AIOps que existe hoy. Los targets de Auth, Productos y Pedidos se incorporarán cuando esos servicios tengan métricas reales.
