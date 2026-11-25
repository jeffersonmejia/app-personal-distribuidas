# 001 — Fundamentos, entorno y contratos

**Prioridad:** P0. **Dependencia:** ninguna. **Estado:** verificado; evidencia medible en `docs/avance/`. **Sin fechas de ejecución.**

## Propósito y alcance
Plataforma autónoma de diagnóstico causal, predicción preventiva y recuperación controlada de sistemas distribuidos. Plataforma AIOps es el producto principal (~80% esfuerzo); laboratorio de Auth, Productos y Pedidos es sistema real de prueba (~20%). No construir ERP, inventario, pagos ni multi-tenant.

## Infraestructura compatible
- **Sistema principal Windows 11**: ejecución/desarrollo de Spring Boot, React, Git/Codex, ONNX CPU. No trasladar proyecto a WSL2 por defecto.
- **Docker Desktop en Windows** (verificado Engine 29.8.0): Compose **únicamente** para PostgreSQL (dos instancias: AIOps y laboratorio). Redirigir puertos solo a `127.0.0.1`, nunca bind a todas las interfaces; volúmenes persistentes, secrets por entorno, healthchecks, límites de CPU/RAM y número de conexiones.
- **WSL2 Ubuntu 26.04.1**: Docker Engine rootless 29.9.3 **instalado, iniciado y escuchando en `/run/user/1000/docker.sock`** conforme a salida aportada. Se utiliza solo como infraestructura del laboratorio para contenedores recuperables, no como entorno de desarrollo obligatorio. Verificar límites CPU/RAM efectivos y transporte autenticado y aislado del Recovery Executor de Windows antes de considerarlo operativo de extremo a extremo. La instalación no equivale a validación de límites ni seguridad.
- **Colab CLI para entrenamiento ML**: se ejecuta desde Ubuntu en WSL2 porque el CLI oficial no soporta Windows. WSL es solo el puente de terminal; edición, preparación de datos, control de versiones e integración de artefactos se mantienen en Windows. La cuenta disponible es Colab estándar gratuita, sin Pro/Pro+: asumir runtime CPU como base; GPU/TPU, memoria, duración y disponibilidad no están garantizadas y dependen de las cuotas y políticas vigentes de Google. No solicitar ni depender de aceleradores de pago. Usar el CLI para ejecutar scripts/notebooks de entrenamiento y transferir artefactos validados; no usar SSH ni mantener servicios remotos. No enviar secretos ni datos sensibles sin anonimización. Las credenciales OAuth del CLI y sus archivos de sesión/keyring quedan fuera de Git.
- Windows: 32 GB físicos declarados. WSL reportó ~15 GiB y 8 CPU lógicas; no confundir capacidad visible de WSL con total ni garantizar recursos exclusivos. Perfil desarrollo/evaluación/calidad; no ejecutar SonarQube con k6. Evitar competir por CPU durante benchmarks.
- Prometheus, Grafana, SonarQube, k6 y ejecutores fuera de Compose, mediante scripts/servicios separados. No incorporar sus contenedores a `docker-compose.yml`.

## Arquitectura
Monorepo: `apps/aiops/{server,client,contracts}`, `apps/laboratorio/{auth,productos,pedidos,client}`, `apps/ml`, `infra/{database,observabilidad,sonarqube}`, `quality/tests`, `tooling/scripts`, `docs/{requerimientos.md,rust.md,avance,arquitectura,etapas_aiops/001...006}`, y `AGENTS.md` en la raíz. Los contratos pertenecen a la aplicación que los publica o a los componentes que los comparten; no crear un `contracts/` raíz sin más de una aplicación consumidora. Cada aplicación backend organizada **features primero**, dentro de cada feature `domain`, `application/{ports,services}`, `infrastructure/{adapters,persistence}`, `presentation`; `shared` solo transversales. Frontends igualmente `features` y `shared`.

## Contratos antes de paralelizar
- Backend produce OpenAPI y esquemas/eventos WebSocket versionados, errores normalizados, eventos `incidentId/correlationId`, política de roles y convenciones de paginación; frontend no inventa rutas.
- Acuerdos de autenticación AIOps y laboratorio independientes; JWT firmados verificados localmente cuando corresponda.
- Los scripts Windows (PowerShell preferente) son interfaz de desarrollo. WSL solo mediante comandos explícitos para el Engine rootless.
- `.env` contiene solo valores reales suministrados o generados legítimamente en ambiente local (secretos seguros), jamás datos fingidos; `.env.example` lista variables, tipos, reglas y placeholders no secretos. Ignorar secretos en Git.

## Calidad de diseño y seguridad
SOLID, dependencias hacia el dominio; ACID local y `@Transactional` sin transacciones a través de REST. JPA + Flyway versionado + Hibernate `ddl-auto=validate`, sincronizar entidades y SQL (Flyway NO autogenera migraciones). Autenticación, autorización por endpoint/recurso, protección OWASP Top 10:2025, SSRF en endpoints de sondeo, SQL parametrizado, XSS/CSP/CORS, CSRF donde proceda, límites y timeouts. Excepciones globales sin stacktrace al cliente. Logs JSON correlacionados, sin secretos.

## Evidencia de etapa
Arranque reproducible en Windows, contenedores PostgreSQL accesibles solo por localhost, contratos revisados y versiones reales registradas. Pruebas de conectividad, seguridad base, Git/worktrees y build. Guardar avances y bloqueos en `docs/avance/`.
