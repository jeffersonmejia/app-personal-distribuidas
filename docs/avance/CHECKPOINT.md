# Checkpoint de continuidad

Leer al iniciar una sesión después de `requerimientos.md` y todas las etapas 001–006. Revalidar rama, archivos y procesos; este checkpoint orienta y no sustituye evidencia actual.

## Estado actual

- Objetivo activo: etapa 003 — Observabilidad, incidentes, diagnóstico y predicción.
- Rama: `feat/etapa-003-observabilidad`; revalidada 2026-11-22. HEAD `f13f2c9 docs: record final image and OWASP verification`; `main` no se modificó. Este worktree contiene 44 rutas backend/contrato/Grafana/script modificadas sin commit. El worktree frontend separado `app-personal-distribuidas-stage003-frontend`, rama `feat/etapa-003-aiops-client`, está limpio en commit `842b17c feat: expose latency percentiles and system memory`; aún requiere revisión e integración por backend.
- Estado medible: etapa 002 VERIFICADO, 100% (6/6 criterios propios). Etapa 003 EN_PROGRESO, 44% (4/9 criterios P0 verificados). No declarar cierre: runtime estable del laboratorio y métricas nuevas pendientes de evidencia; ONNX Java, evaluación externa independiente y diagnóstico híbrido continúan pendientes.
- Grafana OSS 13.3.1: evidencia anterior de servidor/datasource/dashboard está en `docs/avance/CRITERIOS.md` y `BITACORA.md`. En esta continuación se amplió el dashboard a 9 paneles (latencias p50/p95/p99 y RAM incluidos), pero no se verificó el dashboard actualizado en runtime.
- Script de inicio `scripts/Start-Grafana.ps1`; datos, provisioning y contraseña aleatoria quedan localmente bajo `%LOCALAPPDATA%\AIOps`, fuera del Git. URL de desarrollo: `http://127.0.0.1:3000`. Credenciales no copiadas a este archivo.
- Artefactos Colab siguen siendo sintéticos (`development_only_synthetic`, `acceptance_eligible=false`), ejecutados con cuenta estándar en CPU; artefactos y notebook están solo locales, no subidos a Drive. No activar modelos ni inferir aceptación de sus métricas.
- Uso consultado con `mcp__codex_app__get_usage_limits` 2026-11-22 12:49 -05:00: ventana de 5 h 100% usada; semanal 23% usada. Se detuvo el trabajo según el umbral contractual. Reconsultar al reanudar.
- Servicios de esta rama apagados y revalidados: API Windows PID 19696 y Prometheus PID 9080 detenidos; contenedores rootless `laboratory-auth-stage003`, `laboratory-products-stage003`, `laboratory-orders-stage003` detenidos; PostgreSQL Compose de esta rama en 55440/55441 detenido. No hubo listeners en 18080–18083 ni 9090. `colab --auth=adc status -s ml` confirmó `Session 'ml' not found` (la orden `stop` recibió 404 de una sesión ya obsoleta). Servicios preexistentes y otros proyectos quedaron intactos; volúmenes se conservaron.
- Validaciones de esta continuación: `scripts/Validate-Contracts.ps1` PASS para los cinco contratos OpenAPI. Frontend separado: `npm test -- --run` PASS (3 archivos/8 pruebas), `npm run build` PASS (172 módulos), `npm run lint` PASS, `git diff --check` PASS; commit `842b17c`. `mvnw.cmd -q -pl aiops\app,laboratorio\auth,laboratorio\productos,laboratorio\pedidos -am verify` quedó interrumpido por el límite Codex al avanzar entre pruebas de AIOps/Auth/Products; no hubo resumen final, por lo que resultado integral = NO EJECUTADO/INCOMPLETO. La implementación backend de esta rama permanece sin commit.
- Servicios al reanudar: no se iniciaron listeners de esta rama. Se observaron PostgreSQL de worktrees/servicios preexistentes en Docker Desktop; se dejaron intactos. Sin comprobación runtime actual de Prometheus contra laboratorio.
- Validación integrada frontend: `npm ci` — PASS, 116 paquetes y 0 vulnerabilidades; `npm test -- --run` — PASS, 3 archivos/8 tests; `npm run build` — PASS (172 módulos, split lazy; aviso no fatal de directiva externa React compiler); `npm run lint` — PASS; `git diff --check` — PASS. No hubo pruebas REST/WS end-to-end.
- Próxima acción: completar el comando Maven de los cuatro módulos y registrar su salida final; arrancar versiones actuales del backend y laboratorio para verificar p50/p95/p99, RAM, WebSocket, notificaciones y Prometheus; revisar y luego integrar `842b17c`; completar integración ONNX Runtime Java, diagnóstico híbrido y evaluación externa independiente. No activar decisiones con modelos sintéticos. Commit backend actual pendiente y cambios sin commit conservados; no había servicios activos al guardar este checkpoint.

## Requisitos activos

- ML con CRISP-DM; tareas de diagnóstico y predicción a 60 s con ventanas de 30 s; evaluación externa independiente y ejecución ONNX local CPU.
- Colab estándar gratuito con CPU como base, sin promesa de GPU o duración. La sesión temporal Colab `ml` se consulta desde WSL2 con `--auth=adc`; no requiere `.pem`.
- Solo usar evidencia real para declarar criterios aceptados. La recuperación permanece deshabilitada hasta cumplir las etapas correspondientes.
