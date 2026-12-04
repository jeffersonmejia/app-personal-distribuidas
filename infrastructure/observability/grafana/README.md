# Dashboard Grafana AIOps

For the Docker Compose workflow, use [`../README.md`](../README.md). This guide documents the separate local executable workflow.

En Windows, inicia Grafana OSS y provisiona datasource/dashboard con:

```powershell
dev-tools observability grafana --executable "$env:LOCALAPPDATA\AIOps\grafana-13.3.1\grafana-13.3.1\bin\grafana.exe"
```

Requiere que la API AIOps y Prometheus ya estén activos en `127.0.0.1:8080` y `127.0.0.1:9090`. La CLI limita Grafana a `127.0.0.1:3000`, provisiona el datasource Prometheus y este dashboard, y conserva su base de datos/contraseña administrativa bajo `%LOCALAPPDATA%\AIOps`. La contraseña queda en `grafana-admin-password`; no se imprime ni se guarda en el repositorio. Abre `http://127.0.0.1:3000` e inicia sesión con el usuario `admin` y el valor de ese archivo. El dashboard refresca cada 3 s; el servidor configura el mínimo permitido en 1 s.

El archivo `aiops-overview.json` también se puede importar manualmente si ya se administra otra instalación de Grafana; en ese caso configura el datasource con UID `aiops-prometheus` y URL `http://127.0.0.1:9090`.

Este es un panel inicial de la API AIOps, no el dashboard final de incidentes/dependencias. Requiere que el backend y Prometheus estén corriendo y que el scrape esté `UP`. Los paneles sin muestras deben permanecer vacíos; no se rellenan con valores simulados. Agregar series de los microservicios cuando existan; validar nombres/labels con una muestra real antes de ampliar las consultas.
