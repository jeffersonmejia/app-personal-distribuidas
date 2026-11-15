# Dashboard Grafana AIOps

Importa `aiops-overview.json` desde la UI de Grafana y selecciona el datasource Prometheus local (`http://127.0.0.1:9090`, UID `aiops-prometheus`). El dashboard refresca cada 3 s y consulta únicamente métricas estándar del proceso AIOps instrumentado con Micrometer.

Este es un panel inicial de la API AIOps, no el dashboard final de incidentes/dependencias. Requiere que el backend y Prometheus estén corriendo y que el scrape esté `UP`. Los paneles sin muestras deben permanecer vacíos; no se rellenan con valores simulados. Agregar series de los microservicios cuando existan; validar nombres/labels con una muestra real antes de ampliar las consultas.
