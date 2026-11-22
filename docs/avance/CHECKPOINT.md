# Checkpoint de continuidad

Leer al iniciar una sesión después de `requerimientos.md` y todas las etapas 001–006. Revalidar rama, archivos y procesos; este checkpoint orienta y no sustituye evidencia actual.

## Estado actual

- Objetivo activo: etapa 003 — Observabilidad, incidentes, diagnóstico y predicción.
- Rama: `feat/etapa-003-observabilidad`; revalidada 2026-11-22. HEAD `81ce491 feat: integrate AIOps observability client`, con backend/contrato y cliente ya integrados en este worktree de etapa; `main` no se modificó.
- Estado medible: etapa 002 VERIFICADO, 100% (6/6 criterios propios). Etapa 003 EN_PROGRESO, 44% (4/9 criterios P0 verificados); se añadió criterio explícito de UI al denominador. No declarar cierre: UI aún no integrada, runtime real del lab pendiente, evaluación independiente, diagnóstico híbrido y WebSocket siguen pendientes.
- Grafana OSS 13.3.1: servidor, datasource y dashboard runtime verificados en esta sesión; la evidencia reproducible está en `docs/avance/CRITERIOS.md` y `BITACORA.md`. Dashboard de 6 paneles, refresh 3 s; consultas PromQL respondieron con una serie cada una. Runtime acotado a métricas de la API AIOps, sin métricas del laboratorio.
- Script de inicio `scripts/Start-Grafana.ps1`; datos, provisioning y contraseña aleatoria quedan localmente bajo `%LOCALAPPDATA%\AIOps`, fuera del Git. URL de desarrollo: `http://127.0.0.1:3000`. Credenciales no copiadas a este archivo.
- Artefactos Colab siguen siendo sintéticos (`development_only_synthetic`, `acceptance_eligible=false`), ejecutados con cuenta estándar en CPU; artefactos y notebook están solo locales, no subidos a Drive. No activar modelos ni inferir aceptación de sus métricas.
- `/status` consultado 2026-11-22 09:39 America/Guayaquil: 11% usado / 89% restante en ventana de 5 h; ventana semanal 9% usada. Consultar periódicamente al continuar; detener al llegar a 5% restante o ante petición explícita del usuario.
- Servicios de esta validación apagados: Grafana 3000, Prometheus 9090, API 8080 y PostgreSQL de esta rama 55440/55441. Sin listeners en 3000, 8080, 9090 ni 55438–55441. Bases y servicios Docker preexistentes de etapas 001/002 y otros proyectos quedaron intactos. Volúmenes de PostgreSQL de esta rama se conservaron.
- Validaciones reanudadas: `mvnw.cmd -q -pl aiops\app -am -DskipTests test-compile` PASS; `mvnw.cmd -q -pl aiops\app -Dtest=OnnxRuntimeCpuSmokeTest test` PASS en ONNX Runtime Java CPU (modelos sintéticos, no elegibles); `mvnw.cmd -q -pl aiops\app -am verify` PASS, 6 suites/22 tests/0 fallas; `scripts/Validate-Contracts.ps1` PASS; `git diff --check` PASS. La revisión inicial detectó y corrigió auto-unboxing NPE del recolector.
- Servicios al reanudar: no se iniciaron listeners de esta rama. Se observaron PostgreSQL de worktrees/servicios preexistentes en Docker Desktop; se dejaron intactos. Sin comprobación runtime actual de Prometheus contra laboratorio.
- Validación integrada frontend: `npm ci` — PASS, 116 paquetes y 0 vulnerabilidades; `npm test -- --run` — PASS, 3 archivos/8 tests; `npm run build` — PASS (172 módulos, split lazy; aviso no fatal de directiva externa React compiler); `npm run lint` — PASS; `git diff --check` — PASS. No hubo pruebas REST/WS end-to-end.
- Próxima acción: implementar handlers de modelos/predicciones/notificaciones/tickets y WebSocket, completar diagnóstico e inferencia conectados a APIs, runtime de Prometheus contra laboratorio y evaluación externa independiente. No activar decisiones con modelos sintéticos.

## Requisitos activos

- ML con CRISP-DM; tareas de diagnóstico y predicción a 60 s con ventanas de 30 s; evaluación externa independiente y ejecución ONNX local CPU.
- Colab estándar gratuito con CPU como base, sin promesa de GPU o duración. La sesión temporal Colab `ml` se consulta desde WSL2 con `--auth=adc`; no requiere `.pem`.
- Solo usar evidencia real para declarar criterios aceptados. La recuperación permanece deshabilitada hasta cumplir las etapas correspondientes.
