# Bitácora de avance

## 2026-11-15 10:29:50 -05:00 — revisión previa a integrar PR #6

- Agente: Codex Backend integrador; worktree `app-personal-distribuidas-stage001-postmerge`; rama `docs/record-stage001-merge` hacia `main`.
- Etapa/requerimiento: 001 P0, consolidación documental posterior al merge de PR #5.
- Revisión del diff: solo una entrada en `docs/avance/BITACORA.md`, confirma merge `82bda4b5c031bbc323da90bb5b28519e3fa7f835`, sincronización fast-forward y conservación local/ignorada de `AGENTS.md`.
- `git diff --check main...HEAD` — PASS. Build, pruebas y métricas — NO EJECUTADOS; es un registro de merge sin cambios funcionales.
- HEAD revisado: `e181b0b6ad5653a1fab4931338c983cd4cb8f2cd`.
- Siguiente paso: publicar el registro en un PR y sincronizar `main` tras su merge.

## 2026-11-15 10:29:32 -05:00 — consolidación posterior al merge de PR #5

- Agente: Codex Backend integrador; worktree principal sincronizado desde `main`; seguimiento en worktree `app-personal-distribuidas-stage001-postmerge`, rama `docs/record-stage001-merge`.
- Etapa/requerimiento: 001 P0, evidencia runtime Docker/PostgreSQL y exclusión Git de `AGENTS.md`.
- PR [#5](https://github.com/jeffersonmejia/app-personal-distribuidas/pull/5) — MERGED; merge commit `82bda4b5c031bbc323da90bb5b28519e3fa7f835`. `git pull --ff-only origin main` — PASS; `main` quedó en `82bda4b` sincronizada con `origin/main`.
- El checkout principal conservó su copia local de `AGENTS.md`; después del merge, `git check-ignore -v AGENTS.md` confirmó `.gitignore:16:AGENTS.md` y `git status --short --branch` sigue limpio.
- La evidencia técnica de esta sesión está en la entrada 10:25:07 y en los criterios actualizados; PR #5 fue documental y no añadió código de aplicación.
- Siguiente paso: sincronizar este registro mediante un PR breve; PostgreSQL de etapa 001 permanecen arriba y healthcheck healthy.

## 2026-11-15 10:28:29 -05:00 — revisión antes de integrar PR #5

- Agente: Codex Backend integrador; worktree `app-personal-distribuidas-stage001-docker-revalidation`; rama `docs/etapa-001-docker-revalidation` hacia `main`.
- Etapa/requerimiento: 001 P0, evidencia de runtime Docker/PostgreSQL; cambio solicitado de exclusión Git de `AGENTS.md`.
- Revisión PR [#5](https://github.com/jeffersonmejia/app-personal-distribuidas/pull/5): OPEN, `MERGEABLE`, 5 archivos (docs, `.gitignore`, retiro de `AGENTS.md` del índice); ningún cambio a código de aplicación. `gh pr checks 5` — sin checks reportados/configurados; política Branch Protection permite merge con PR y no exige aprobación configurada.
- Verificación del diff: `git diff --check main...HEAD` — PASS. Build y suite NO EJECUTADOS en esta revalidación; evidencia/runtime está detallada en la entrada 10:25:07.
- HEAD revisado: `755e1db02cfd7e926b0ae37b4bcf3c03580c46f8`.
- Siguiente paso: integrar mediante PR #5 y registrar el resultado/merge hash después de sincronizar `main`.

## 2026-11-15 10:26:51 -05:00 — exclusión de AGENTS.md solicitada por el usuario

- Agente: Codex Backend integrador; worktree `app-personal-distribuidas-stage001-docker-revalidation`; rama `docs/etapa-001-docker-revalidation`.
- Cambio: eliminar `AGENTS.md` del índice Git, conservar la copia local e ignorarla; `.gitignore` y `DECISIONES.md` registran la decisión.
- Verificación: `Test-Path AGENTS.md` — True; luego de `git rm --cached`, `git check-ignore -v AGENTS.md` mostró `.gitignore:16:AGENTS.md`; `git diff --check` — PASS.
- Commit de evidencia de etapa 001 inmediatamente anterior: `6f135a32a74b8576a4c446088eeae055dbbffd7a`.
- Commit del cambio: `2bec4c642f30c2a89da509aaf3d084df9bab629f` (`chore: ignore local agent instructions`).
- Siguiente paso: revisar y confirmar el commit del cambio de exclusión; luego abrir PR de esta rama, sin push directo a `main`.

## 2026-11-15 10:25:07 -05:00 — revalidación de etapa 001 con Docker Desktop abierto

- Agente: Codex Backend integrador; evidencia ejecutada en worktree `app-personal-distribuidas-etapa-001`, rama histórica `feat/etapa-001-fundamentos`; documentación actualizada en worktree limpio basado en `main`, rama `docs/etapa-001-docker-revalidation`.
- Etapa/requerimiento: 001 P0, ejecución Windows, PostgreSQL local solo en loopback, aislamiento de bases/roles y seguridad HTTP.
- Entorno: Docker Desktop/Engine 29.8.0, Compose 5.5.1; `docker info` reportó 8 CPU y 16,604,852,224 bytes disponibles al Engine; al inicio `docker ps` no mostró contenedores.
- Comandos/resultados: Compose `config --quiet` — PASS; `up -d --wait aiops-postgres laboratory-postgres` bajo proyecto aislado `app-personal-distribuidas-etapa-001` — PASS; ambos PostgreSQL 18.7 healthy. `docker inspect` — loopback 127.0.0.1:55432/55433, 1 CPU, 1 GiB, 100 PIDs, `no-new-privileges`. SQL real confirmó DB/owner esperados, límites de rol 20, max connections 80, statement timeout 5 s, lock timeout 2 s, idle transaction 1 min; login de app y products a sus DB PASS; `products_service` a `auth_db` DENIED como se esperaba.
- Inicio inicial de `scripts/Start-AIOps.ps1` en worktree histórico — FAIL por colisión de puerto: esa revisión del script no asigna nombre Compose por worktree y usó el nombre genérico mientras el ensayo aislado ya ocupaba 55433. Reintento con `COMPOSE_PROJECT_NAME=app-personal-distribuidas-etapa-001` — PASS; Spring Boot inició en Windows, conectó a PostgreSQL 18.7 y registró logs JSON. El script vigente en `main` sí deriva nombre del worktree; no se modificó código por este fallo de la revisión histórica.
- HTTP real: `/actuator/health` 200/UP; ruta `/api/v1/auth/me` sin token 401; correlation UUID mal formado 400; CSP, X-Frame-Options y X-Content-Type-Options presentes. Aplicación detenida después de la comprobación (`Test-NetConnection 127.0.0.1:8080` — sin listener); ambos PostgreSQL siguen activos y healthy para continuar.
- `git diff --check` — PASS; no se ejecutó build ni suite de pruebas en esta sesión. No se imprimieron credenciales.
- Cambios de documentación de evidencia: `docs/avance/CRITERIOS.md`, `BITACORA.md`.
- Siguiente paso: integrar esta evidencia mediante PR y continuar según la siguiente etapa que indique el usuario; 001 ya conserva estado VERIFICADO.

## 2026-11-14 21:20:00 -05:00 — checkpoint antes de pausar

- Agente: Codex Backend integrador; worktree `app-personal-distribuidas-stage002-consolidation`; rama `feat/etapa-002-laboratory-services`.
- Etapa/requerimiento: 002 P0; pausa solicitada por el usuario para continuar mañana.
- Cambio: creado `docs/avance/CHECKPOINT-2026-11-14.md` con branch/HEAD, estado verificable, commits locales, pruebas ejecutadas/no ejecutadas y próximos pasos ordenados. `AGENTS.md` local referencia este checkpoint.
- Estado Git previo al checkpoint: limpio en HEAD `7331117e56545d955918ee9e7052dddd0d1dec69`; sin proceso de build/runtime activo.
- Commit del checkpoint: `217486229b8dfbe3ab3d45c0f378441db51824cb` (`docs: add stage 002 continuation checkpoint`).
- Siguiente paso al reanudar: implementar Products de acuerdo con el OpenAPI v1 ya versionado; Pedidos y las demás entregas de etapa 002 continúan pendientes.

## 2026-11-14 21:18:59 -05:00 — exclusión local de AGENTS.md

- Agente: Codex Backend integrador; worktree `app-personal-distribuidas-stage002-consolidation`; rama `feat/etapa-002-laboratory-services`.
- Cambio solicitado: el usuario pidió dejar `AGENTS.md` ignorado por Git.
- Resultado: se añadió `AGENTS.md` a `.gitignore`, se quitó el archivo del índice y se conservó en el worktree (`Test-Path AGENTS.md` — True; `git check-ignore -v AGENTS.md` — PASS). La eliminación del índice quedó incluida en `f0bbb2d2d5047500b5aaa97b9c03b2a724925051`; la regla `.gitignore` y este registro se comprometen en el cambio actual.
- Riesgo de colaboración registrado: las instrucciones seguirán disponibles localmente, pero ya no llegarán a otros clones por Git.

## 2026-11-14 21:18:28 -05:00 — contrato inicial del catálogo de Productos

- Agente: Codex Backend integrador; worktree `app-personal-distribuidas-stage002-consolidation`; rama `feat/etapa-002-laboratory-services`.
- Etapa/requerimiento: 002 P0, catálogo de Productos con autenticación local y correlación.
- Cambio: contrato OpenAPI v1 para listar productos activos con paginación estable y consultar por UUID; incluye errores problem+json, healthcheck, UUID de correlación, bearer JWT RS256 validado con clave pública local y marcador `testData` para identificar muestras.
- Archivo: `laboratorio/productos/contracts/v1/openapi.yaml`.
- Comandos/resultados: `scripts/Validate-Contracts.ps1` — PASS para contratos AIOps, Laboratory Auth y Laboratory Products, sin errores; `git diff --check` — PASS.
- Implementación del servicio, persistencia, datos de muestra y prueba con PostgreSQL: NO EJECUTADO; contrato solamente.
- Siguiente paso: revisar contrato y luego construir Productos contra su contrato y `products_db`.

## 2026-11-14 21:16:56 -05:00 — commit y verificación del contrato Laboratory Auth

- Agente: Codex Backend integrador; worktree `app-personal-distribuidas-stage002-consolidation`; rama `feat/etapa-002-laboratory-services`.
- Etapa/requerimiento: 002 P0, autenticación independiente del laboratorio.
- Cambio: OpenAPI ahora refleja el patrón de usuario validado por login; prueba HTTP confirma rechazo 400 para username inválido y para contraseña UTF-8 que supera 72 bytes en bootstrap. Código Auth comprometido como `59e812e3734137762df8a44a1aea67b738f81950` (`feat: add independent laboratory auth service`).
- Archivos del incremento: `pom.xml`, `laboratorio/auth/**`, `scripts/Initialize-LocalSecrets.ps1`, `scripts/Validate-Contracts.ps1`, `scripts/Generate-LaboratoryJwtKeyPair.java`, `scripts/Start-LaboratoryAuth.ps1`.
- Comandos/resultados: `mvnw.cmd -q verify` — PASS, 24/24 (AIOps 19/19 + Laboratory Auth 5/5); `scripts/Validate-Contracts.ps1` — PASS en ambos contratos; `git diff --check` — PASS.
- Runtime PostgreSQL 18.7 aislado y limpieza están en la entrada 21:12:20; no se repitió en esta sesión.
- Criterio Auth/Productos/Pedidos continúa EN_PROGRESO; Productos, Pedidos y flujo integrado faltan.
- Siguiente paso: implementar contrato y servicio Productos con base independiente y validación local de JWT RS256.

## 2026-11-14 21:13:55 -05:00 — verificación del reactor Maven AIOps + Auth

- Agente: Codex Backend integrador; worktree `app-personal-distribuidas-stage002-consolidation`; rama `feat/etapa-002-laboratory-services`.
- Etapa/requerimiento: 002 P0, verificar que el nuevo módulo Auth no afecta al backend AIOps existente.
- Comandos/resultados: `mvnw -q verify` — PASS, 23/23 (AIOps 19/19 + Laboratory Auth 4/4); `scripts/Validate-Contracts.ps1` — PASS para ambos OpenAPI sin warnings; `git diff --check` — PASS.
- Runtime PostgreSQL 18.7 tras validación de par RSA: salud UP, bootstrap 201, login 200 y `/me` ADMIN PASS; instancias temporales limpiadas y bases originales en 55432/55433 presentes.
- Estado del laboratorio: Auth verificado como incremento; criterio conjunto Auth/Productos/Pedidos sigue EN_PROGRESO; Productos/Pedidos aún no implementados.
- Commit/hash: pendiente.
- Siguiente paso: revisar diff completo y crear commit semántico para Auth; luego continuar con Productos.

## 2026-11-14 21:12:20 -05:00 — revalidación y limpieza de Laboratory Auth

- Agente: Codex Backend integrador; worktree `app-personal-distribuidas-stage002-consolidation`; rama `feat/etapa-002-laboratory-services`.
- Etapa/requerimiento: 002 P0, estabilidad del servicio Auth aislado y firma JWT local.
- Cambio adicional: validación de arranque rechaza pares RSA cuyo módulo no coincide o cuya clave tiene menos de 3072 bits; OpenAPI documenta que tokens del laboratorio no tienen revocación activa y viven hasta su expiración de 15 minutos.
- Comandos/resultados: repetición final `mvnw -q -pl laboratorio\auth -am verify` — exit 0, 4 pruebas / 0 fallas / 0 errores; `scripts/Validate-Contracts.ps1` — PASS para AIOps y Laboratory Auth, sin warnings; `git diff --check` — PASS.
- Runtime final contra PostgreSQL 18.7 aislado: configuración revisada y lanzada desde `scripts/Start-LaboratoryAuth.ps1`; salud UP, migración V1 aplicada, Hibernate `validate` PASS, bootstrap 201, login 200, `/me` ADMIN PASS usando la clave local RSA 3072.
- Limpieza final: `docker compose -p app-personal-distribuidas-stage002-consolidation down -v` — PASS; se eliminaron solo los recursos del ensayo aislado. Instancias base continúan visibles en 55432/55433.
- Commit/hash: pendiente; este incremento aún no se ha comprometido ni enviado.
- Siguiente paso: registrar y comprometer el incremento Auth; continuar el contrato y servicio Productos en la misma etapa.

## 2026-11-14 21:09:49 -05:00 — implementación inicial de Laboratory Auth

- Agente: Codex Backend integrador; worktree `app-personal-distribuidas-stage002-consolidation`; rama `feat/etapa-002-laboratory-services`.
- Etapa/requerimiento: 002 P0, servicio de identidad del laboratorio aislado de AIOps; preparar login → catálogo → pedido.
- Cambios: módulo Spring Boot independiente `laboratorio/auth`; bootstrap de primer ADMIN de una sola vez con secreto local y auditoría; ADMIN provisiona cuentas ADMIN/USER; login emite access JWT RS256 por 15 minutos; verificación local de issuer/firma; BCrypt(12), errores RFC 9457, correlación UUID, health probes y configuración PostgreSQL/Flyway con `auth_db`/`auth_service`. Contrato OpenAPI publicado antes del consumo y validador ampliado a contratos de todos los servicios.
- Archivos: `pom.xml`, `laboratorio/auth/{pom.xml,contracts,v1,src}`, `scripts/{Initialize-LocalSecrets,Generate-LaboratoryJwtKeyPair,Start-LaboratoryAuth,Validate-Contracts}.ps1`, fixture de par RSA de pruebas, documentos de avance.
- Comandos/resultados: `mvnw -q -pl laboratorio\auth -am verify` — PASS, 4/4 pruebas MockMvc/H2; `scripts/Validate-Contracts.ps1` — PASS sin warnings para OpenAPI AIOps/Auth. PostgreSQL 18.7 aislado por puerto loopback 55436: Flyway V1 + Hibernate `validate` PASS; HTTP bootstrap 201, login admin 200, crear USER 201, `/me` USER válido, acceso USER a gestión 403, bootstrap repetido 409.
- Seguridad: RSA 3072 local generado sin imprimir material; clave privada permanece en `.secrets/` ignorado; contrato indica que Products/Orders verificarán con pública y que no hay revocación antes de expirar el JWT. Sin contraseñas por defecto.
- Limpieza: apagados solo contenedor/volumen/network del proyecto Compose del worktree; `docker ps` confirmó instancias base PostgreSQL en 55432/55433 sanas.
- Productos, Pedidos, flujo REST, reintentos/circuit breaker, idempotencia, Docker rootless WSL y clientes React: NO IMPLEMENTADO / NO EJECUTADO.
- Commit/hash: pendiente; cambio incremental sin commit ni PR todavía.
- Estado: criterio agregado de los tres servicios permanece EN_PROGRESO; etapa 002 no aumenta de 50% porque Productos/Pedidos y flujo todavía faltan.
- Siguiente paso: implementar Productos con su propia base y contrato; luego Pedidos con consulta REST tolerante a fallos e idempotencia.

## 2026-11-14 20:58:45 -05:00 — consolidación posterior al merge de PR #4

- Agente: Codex Backend integrador; worktree principal sincronizado `app-personal-distribuidas`; rama `main`.
- Etapa/requerimiento: 002 P0, autenticación, sesiones, administración ADMIN/OPERADOR.
- Resultado: PR #4 MERGED en `main` con merge commit `8e76e38b677c0659dd6fea3d9a03938b17a5567e`; `git pull --ff-only origin main` — PASS; `main...origin/main` limpio en el commit de merge.
- Commits incluidos: `c65fa47143791bf4f01f188fd85d4687af247c97` implementación; `3fcc95839a11dc09eb632d7125774faa0188b9e7` evidencia/criterios; `1f9c8207ed742b5313a01708959be33c51112648` revisión previa al merge.
- Evidencia: 19/19 pruebas backend PASS, OpenAPI Redocly PASS, ejecución real PostgreSQL 18.7 PASS (migraciones V1–V3, bootstrap/login, control ADMIN/OPERADOR, revocación de tokens y protección del último ADMIN). El PR no reportó checks automáticos configurados.
- Estado: 002 EN_PROGRESO, 50% (3/6 criterios); quedan pendientes los servicios del laboratorio, flujo funcional y cinco mecanismos de fallo con recuperación verificada.
- Siguiente paso: construir los servicios Auth, Productos y Pedidos con contratos y BDD separadas, sin habilitar acciones correctivas AIOps antes de etapa 004.

## 2026-11-14 20:57:56 -05:00 — revisión previa a integrar PR #4

- Agente: Codex Backend integrador; worktree `app-personal-distribuidas-etapa-002-auth-tokens`; rama `feat/etapa-002-auth-tokens`.
- Etapa/requerimiento: 002 P0, autenticación, refresh rotativo, administración ADMIN/OPERADOR; integración protegida a `main`.
- Revisión: PR [#4](https://github.com/jeffersonmejia/app-personal-distribuidas/pull/4) — `MERGEABLE`, abierto hacia `main`; 2 commits (`c65fa47` implementación, `3fcc958` evidencia); cambios listados por GitHub limitados a backend, contrato, pruebas, scripts y avance. No hay reviews ni comentarios. `gh pr checks 4` — sin checks configurados/reportados; validación local reproducible registrada arriba.
- Comandos/resultados: `mvnw -q -pl aiops\app -am verify` — PASS 19/19; `scripts/Validate-Contracts.ps1` — PASS; PostgreSQL 18.7 runtime aislado — PASS; `git diff --check` — PASS; `git status --short --branch` — limpio y sincronizado con la rama remota.
- Métricas k6/ML: NO EJECUTADO, fuera del incremento.
- Bloqueo: el repositorio no reportó checks automáticos para este PR; las verificaciones locales requeridas pasaron y no existe requisito de aprobación adicional configurado.
- Siguiente paso: integrar PR #4 y después consolidar el estado de avance en el worktree integrador.

## 2026-11-14 20:56:50 -05:00 — revisión previa al commit de autenticación/RBAC

- Agente: Codex Backend integrador; worktree `app-personal-distribuidas-etapa-002-auth-tokens`; rama `feat/etapa-002-auth-tokens`.
- Etapa/requerimiento: 002 P0; completar el incremento de autenticación AIOps y preparar revisión de integración.
- Revisión: código, migraciones V2/V3, restricciones ADMIN, revocación de sesión, contrato OpenAPI, pruebas y exclusión de secretos local inspeccionados; archivos reales `.env` y `.secrets/` ignorados por Git.
- Comandos/resultados finales: `mvnw -q -pl aiops\app -am verify` — PASS 19/19; `scripts/Validate-Contracts.ps1` — PASS; `git diff --check` — PASS; runtime PostgreSQL 18.7 descrito en la entrada anterior — PASS; volúmenes de ensayo retirados y PostgreSQL principal saludable.
- Métricas k6, ML y laboratorio: NO EJECUTADO, no aplican a este incremento.
- Commit de implementación: `c65fa47143791bf4f01f188fd85d4687af247c97` (`feat: add AIOps JWT sessions and user RBAC`); commit documental de evidencia pendiente.
- Estado: criterios de bootstrap, login/JWT/RBAC y refresh rotativo verificados; etapa 002 50% (3/6), sin declarar terminado el proyecto.
- Siguiente paso: crear commit semántico, abrir PR y hacer revisión final antes de integrar en `main`.

## 2026-11-14 20:54:11 -05:00 — gestión ADMIN/OPERADOR y revocación de cuentas

- Agente: Codex Backend integrador; worktree `app-personal-distribuidas-etapa-002-auth-tokens`; rama `feat/etapa-002-auth-tokens`.
- Etapa/requerimiento: 002 P0, gestión de usuarios ADMIN/OPERADOR con RBAC; proteger último ADMIN activo y revocar sesiones cuando se desactive una cuenta.
- Cambios: rutas contract-first `POST /api/v1/auth/users` y `DELETE /api/v1/auth/users/{userId}`; contraseñas BCrypt, eventos auditados en la transacción, bloqueo de mutaciones por fila guard, invalidación de access JWT consultando estado activo y revocación de refresh tokens al desactivar.
- Archivos: `aiops/app/src/main/java/.../features/auth/`, `aiops/app/src/main/java/.../shared/error/ApiExceptionHandler.java`, migración `V3__serialize_user_administration.sql`, contrato OpenAPI y pruebas auth/contrato, `docs/avance/{ESTADO,CRITERIOS,DECISIONES,BITACORA}.md`.
- Comandos/resultados: primera `mvnw -q -pl aiops\app -am verify` — FAIL porque `ApiContractsTest` esperaba el conjunto anterior de rutas; se amplió la prueba para el contrato nuevo y la repetición — PASS, 19/19 (2 contrato, 6 bootstrap, 6 sesión/RBAC, 3 correlación, 2 seguridad). `scripts/Validate-Contracts.ps1` — PASS (Redocly); `git diff --check` — PASS.
- PostgreSQL 18.7/HTTP aislado: `scripts/Start-AIOps.ps1` — PASS, Flyway V1–V3 y Hibernate `validate`; bootstrap 201, login 200, crear ADMIN/OPERADOR 201; OPERADOR sin permiso 403; desactivar OPERADOR 200, access token revocado 401 y refresh revocado 401; desactivar primer ADMIN 200 y desactivar al único ADMIN restante 409. Estado de la cuenta seguía autenticado tras rechazo 409.
- Limpieza: `docker compose -p app-personal-distribuidas-etapa-002-auth-tokens down -v` — PASS; quitados solo los volúmenes del worktree. `docker ps` confirmó PostgreSQL base en loopback 55432/55433.
- Build frontend, servicios de laboratorio, flujo catálogo/pedido, caos, k6 y métricas ML: NO EJECUTADO / pendiente de su alcance.
- Commit/hash de implementación: `c65fa47143791bf4f01f188fd85d4687af247c97` (`feat: add AIOps JWT sessions and user RBAC`); documentación pendiente de commit/PR.
- Resultado verificable: criterios 002 de login/JWT/RBAC y refresh rotativo quedan VERIFICADOS; etapa 002 en 50% (3/6), faltan los tres criterios del laboratorio.
- Siguiente paso: implementar Auth, Productos y Pedidos con sus bases segregadas y contratos de integración.

## 2026-11-14 20:45:03 -05:00 — login JWT y refresh rotativo AIOps

- Agente: Codex Backend integrador; worktree `app-personal-distribuidas-etapa-002-auth-tokens`; rama `feat/etapa-002-auth-tokens`.
- Etapa/requerimiento: 002 P0, login con access JWT de 15 minutos y refresh de 7 días con rotación/revocación familiar; criterio de gestión ADMIN/OPERADOR permanece EN_PROGRESO porque falta la administración de usuarios.
- Cambios: login, refresh, logout, `/me`, token CSRF, firma JWT local, persistencia hash del refresh y revocación familiar al detectar reutilización; contrato OpenAPI actualizado antes del consumo. Secretos de ensayo generados solo localmente.
- Archivos: `aiops/app/pom.xml`, código auth bajo `aiops/app/src/main/java/.../features/auth/`, migración `V2__refresh_token_families.sql`, `aiops/contracts/v1/openapi.yaml`, pruebas auth y configuración/scripts locales, `docs/avance/{ESTADO,CRITERIOS,DECISIONES,BITACORA}.md`.
- Comandos/resultados: `mvnw -q -pl aiops\app -am verify` — PASS, 17/17; `scripts/Validate-Contracts.ps1` — PASS (Redocly); `git diff --check` — PASS. `scripts/Start-AIOps.ps1` contra PostgreSQL 18.7 aislado en 55434 con API 18080 — PASS, Flyway V1/V2 y Hibernate `validate`; bootstrap 201, login 200, `/me` autenticado ADMIN, refresh 200 con token rotado; reuso del token anterior 401 y rechazo del token sustituto por revocación familiar 401.
- Pruebas CSRF: primera llamada HTTP manual FAIL (403), porque el cliente de prueba no envió explícitamente la cookie `Secure` por HTTP; repetida con cookie/header explícitos — PASS. El fallo inicial no altera el resultado final; documenta el requisito del cliente HTTP de ensayo.
- Limpieza/evidencia: `docker compose -p app-personal-distribuidas-etapa-002-auth-tokens down -v` — PASS; removidos solo los dos volúmenes de prueba nombrados por el worktree. `docker ps` confirmó que las instancias base siguen en loopback 55432/55433.
- Build frontend, CRUD de usuarios, servicios de laboratorio, carga/k6 y métricas de ML: NO EJECUTADO / pendientes de su alcance.
- Commit/hash: pendiente; cambios en revisión local sin commit ni PR todavía.
- Bloqueo/pendencia: falta gestión administrativa de usuarios y pruebas RBAC para completar criterio de login/autorización; etapa 002 queda EN_PROGRESO (33%, 2/6).
- Siguiente paso: implementar endpoints administrativos contract-first y probar ADMIN/OPERADOR, incluyendo protección del último ADMIN activo; luego registrar nuevo criterio antes de integrar.

## 2026-11-14 20:28:29 -05:00 — consolidación posterior al merge de PR #3

- Agente: Codex Backend integrador; worktree principal `app-personal-distribuidas`; rama `main`.
- Etapa/requerimiento: 002 P0, bootstrap inicial del ADMIN AIOps.
- Resultado: PR #3 quedó MERGED en `main`, merge commit `c5d394371667bcdf9ca17a2628d2406544f83b7d`. El checkout principal hizo `git pull --ff-only origin main` — PASS; `main...origin/main` limpio y sincronizado.
- Commits integrados: `97e535a93767bd3590b9b68bfd903dc6ac1fa832`, `f9ea00e4b38a415320fe73b103d91caf7b5edc7d` y `4528b72` (entrada previa a merge).
- Criterios: bootstrap único verificado; etapa 002 continúa EN_PROGRESO (17%, 1/6). Login/JWT, RBAC y refresh siguen pendientes.
- Siguiente paso: implementar autenticación con access JWT y refresh rotativo en worktree separado; después cerrar administración de usuarios y continuar el laboratorio.

## 2026-11-14 20:27:00 -05:00 — revisión previa a integrar PR #3

- Agente: Codex Backend integrador; worktree `app-personal-distribuidas-etapa-002`; rama `feat/etapa-002-aiops-auth-base`.
- Etapa/requerimiento: 002 P0, bootstrap único del primer ADMIN AIOps; integración a `main` protegida.
- Revisión: PR #3 abierto contra `main`, mergeable. `gh pr checks 3` — sin checks configurados/reportados; validaciones locales PASS registradas arriba. Revisados migración, API, seguridad, tests y exclusión de secretos.
- Commits a integrar: `97e535a93767bd3590b9b68bfd903dc6ac1fa832` (implementación) y `f9ea00e4b38a415320fe73b103d91caf7b5edc7d` (evidencia).
- Bloqueo/pendencia: no bloquea este incremento; el resto de etapa 002 sigue pendiente.
- Siguiente paso: fusionar PR #3 tras esta revisión; después continuar con login, access JWT, RBAC y refresh rotativo.

## 2026-11-14 20:25:41 -05:00 — bootstrap seguro del primer administrador AIOps

- Agente: Codex Backend integrador; worktree `app-personal-distribuidas-etapa-002`; rama `feat/etapa-002-aiops-auth-base`.
- Etapa/requerimiento: 002 P0, autenticación AIOps — bootstrap único sin cuentas predeterminadas, contraseña protegida, roles backend y auditoría.
- Cambios: endpoint contractual `POST /api/v1/auth/bootstrap`; secreto local comparado en tiempo constante, hash BCrypt, guard serializado con bloqueo pesimista, creación del ADMIN + consumo del guard + evento auditado en una transacción (`actor_type=SYSTEM_BOOTSTRAP`). Se añadió la migración Flyway y pruebas H2. Los cinco criterios restantes de etapa 002 siguen PENDIENTE.
- Archivos: `aiops/app/src/main/java/.../features/auth/`, `aiops/app/src/main/resources/db/migration/V1__aiops_auth_foundation.sql`, `aiops/contracts/v1/openapi.yaml`, pruebas de auth, `scripts/Initialize-LocalSecrets.ps1`, `scripts/Start-AIOps.ps1`, `docs/avance/ESTADO.md`, `CRITERIOS.md`, `DECISIONES.md`.
- Comandos/resultados: `mvnw -q -pl aiops\app -am verify` — primera ejecución FAIL por configuración de esquema de prueba; tras alinear H2/PostgreSQL, el perfil de pruebas y el fixture del secreto, PASS final 13/13 (2 contratos, 6 bootstrap incluyendo carrera concurrente, 3 correlación, 2 seguridad); `scripts/Validate-Contracts.ps1` — PASS (Redocly); `git diff --check` — PASS. La inicialización de secretos falló inicialmente en Windows PowerShell 5.1 por API aleatoria estática no disponible; se cambió a `RandomNumberGenerator.Create()` y se comprobó PASS sin imprimir valores. El primer arranque contra PostgreSQL falló por sintaxis de nombre de índice cualificado; corregida la migración, `scripts/Start-AIOps.ps1` — PASS, arranque y apagado graceful. PostgreSQL 18.7 temporal por loopback — Flyway + Hibernate `validate` PASS, salud HTTP 200, bootstrap real 201 y repetición 409 `BOOTSTRAP_ALREADY_USED`; consulta SQL: 1 usuario / 1 evento `SYSTEM_BOOTSTRAP` / guard consumido.
- Operación local: un primer `docker compose up` desde worktree compartió el nombre de proyecto y recreó los contenedores PostgreSQL originales; se restauraron enseguida con el `.env` y secretos del worktree 001, verificando `healthy` y puertos originales 55432/55433. El script ahora deriva el nombre Compose del worktree; el proyecto temporal se apagó y se retiraron únicamente sus volúmenes identificados por etiqueta, sin tocar los volúmenes base.
- Build frontend, pruebas de laboratorio, login/JWT/refresh y k6: NO EJECUTADO; fuera del alcance de este incremento. Rendimiento/métricas: NO EJECUTADO.
- Commit de implementación: `97e535a93767bd3590b9b68bfd903dc6ac1fa832` (`feat: bootstrap initial AIOps administrator`). Commit de evidencia documental: se registra después de la implementación en un commit `docs:` independiente.
- Bloqueos: login JWT, gestión RBAC, refresh familiar y servicios de laboratorio todavía no existen; la etapa 002 permanece EN_PROGRESO (1/6).
- Siguiente paso: registrar y revisar este cambio en un commit/PR; continuar con login, autorización por rol y refresh rotativo antes de servicios laboratorio.

## 2026-11-14 18:49:22 -05:00 — revisión de alcance y bloqueo

- Agente: Codex; directorio de trabajo indicado por el usuario; no existe worktree ni rama Git.
- Etapas/requerimientos: 001, 002; se leyeron `requerimientos.md` y las seis etapas ubicadas en la raíz.
- Cambio: se corrigieron los enlaces del índice normativo para que apunten a los seis archivos existentes en la raíz; se creó el estado de avance y esta bitácora.
- Archivos: `requerimientos.md`, `docs/avance/ESTADO.md`, `docs/avance/BITACORA.md`, `docs/avance/DECISIONES.md`, `docs/avance/CRITERIOS.md`.
- Comandos/resultados: `Get-ChildItem -Force` — PASS, confirma que no hay `.git` ni código en la ruta; `git rev-parse --show-toplevel` — FAIL, “not a git repository”; búsqueda de repositorios locales — encontró proyectos vecinos con requerimientos distintos, descartados como sustitutos.
- Compilación/pruebas/métricas: NO EJECUTADO; no hay código AIOps que compilar o probar.
- Commit: NO DISPONIBLE; esta carpeta no es un repositorio Git.
- Bloqueo: falta repositorio AIOps con su código. Acción necesaria: ubicarlo aquí o indicar su ruta exacta.
- Siguiente paso: retomar etapas 001 y 002 contra el repositorio correcto, sin trasladar proyectos no relacionados.

## 2026-11-14 — revalidación del bloqueo

- Agente: Codex; directorio de trabajo indicado; no existe worktree/rama.
- Etapas: 001–002.
- Comando: Get-ChildItem -Force; Test-Path .git, Test-Path aiops, Test-Path backend, Test-Path laboratorio — todos confirman ausencia de repositorio/código.
- Resultado: NO EJECUTADO para compilación y pruebas; no hay código.
- Métricas/commit: no aplican; no se inventan.
- Bloqueo: repositorio AIOps ausente, persistente tras revalidación.
- Próximo paso: recibir repositorio o su ruta exacta para implementar y verificar criterios P0.

## 2026-11-14 — auditoría del bloqueo

- Agente: Codex; directorio solicitado; sin repositorio Git/worktree.
- Alcance: objetivo 001–002.
- Evidencia: Get-ChildItem -Force; Test-Path .git/aiops/laboratorio — repositorio y código ausentes.
- Compilación/pruebas: NO EJECUTADO; no hay fuentes AIOps.
- Commit: no disponible.
- Bloqueo reiterado: falta repositorio AIOps en la ruta y ninguna ruta correcta proporcionada.
- Acción necesaria para salir del bloqueo: montar/indicar repositorio AIOps; después se puede continuar implementación y verificación.

## 2026-11-14 19:23:05 -05:00 — inicialización de GitHub

- Agente: Codex; worktree principal indicado por el usuario; rama main.
- Etapas/requerimientos: habilitador previo a 001; repositorio creado para iniciar el trabajo AIOps.
- Cambios: se inicializó Git, se añadió .gitignore para secretos/configuración local y artefactos de build, se actualizaron estado/decisiones/criterios y se creó el repositorio remoto privado.
- Archivos: .gitignore, docs/avance/ESTADO.md, docs/avance/DECISIONES.md, docs/avance/CRITERIOS.md, docs/avance/BITACORA.md.
- Comandos/resultados: git init --initial-branch=main — PASS; git diff --cached --check — PASS (antes del commit inicial); git commit -m "chore: initialize AIOps repository" — PASS; gh repo create app-personal-distribuidas --private --source . --remote origin --push — PASS; gh repo view — PASS, privacidad PRIVATE, rama main; git status --short --branch — PASS, main...origin/main limpio.
- Pruebas de aplicación/build/métricas: NO EJECUTADO; todavía no hay código de aplicación.
- Commit inicial publicado: 9c268577e0898c32a3684c7c4ff917e6c3b4ccbe (chore: initialize AIOps repository).
- Bloqueo: no hay bloqueo para repositorio; las seis etapas funcionales siguen pendientes por falta de implementación.
- Siguiente paso: iniciar etapa 001 creando estructura y contratos conforme a P0.

## 2026-11-14 19:23:32 -05:00 — protección de la rama principal

- Agente: Codex; worktree principal; rama main.
- Requerimiento: proteger main conforme al contrato del repositorio.
- Cambio: GitHub Branch Protection activada; PR requerido, administración incluida, borrado y force push deshabilitados; sin requisito de aprobaciones porque todavía no hay equipo revisor configurado.
- Comandos/resultados: gh api --method PUT repos/jeffersonmejia/app-personal-distribuidas/branches/main/protection — PASS; lectura posterior de la API confirmó nforce_admins=true, llow_force_pushes=false, llow_deletions=false; git status --short --branch — PASS, limpio.
- Pruebas de aplicación: NO EJECUTADO; no hay código de aplicación.
- Commit de esta evidencia: pendiente al registrar la entrada.
- Bloqueos: no se detectan para creación y protección del repositorio.
- Siguiente paso: iniciar la implementación de etapa 001 mediante PR.

## 2026-11-14 20:02:00 -05:00 — cierre de etapa 001

- Agente: Codex; worktree `app-personal-distribuidas-etapa-001`; rama `feat/etapa-001-fundamentos`; rol integrador.
- Etapa/requerimientos: 001 P0, fundamentos, entorno, límites y contratos.
- Cambios: monorepo Spring Boot/React, organización hexagonal/features-first, PostgreSQL AIOps y laboratorio separados, esquema y configuración segura, contratos OpenAPI/WS versionados, scripts locales, documentación de plataforma y estructura. Se movieron las seis etapas a `etapas_aiops/` y se corrigió el índice. Estado 001 actualizado a VERIFICADO 100% (8/8); el canal Windows–executor–WSL queda pendiente en 004 y las acciones correctivas siguen deshabilitadas.
- Archivos: `pom.xml`, `aiops/`, `compose.yaml`, `database/`, `scripts/`, `docs/arquitectura/`, `docs/avance/`, `etapas_aiops/`, `requerimientos.md`, `.gitignore`, `.gitattributes`, `redocly.yaml`, estructura `laboratorio/`, `ml/`, `observabilidad/`, `sonarqube/`, `tests/`.
- Comandos/resultados: `mvnw -pl aiops\app -am verify` — PASS, 7/7 pruebas; intento anterior FAIL por contraseña local de `aiops_app` divergente del volumen, sincronizada desde el archivo secreto local ignorado sin imprimirla, repetición PASS. `npm run build` — PASS. `scripts/Validate-Contracts.ps1` — PASS, OpenAPI válido. `docker compose --env-file .env --file compose.yaml config --quiet` — PASS. PostgreSQL Desktop AIOps y laboratorio healthy; límites y roles cruzados observados previamente; raíz WSL2 rootless y límites efectivos verificados previamente. `git diff --cached --check` — PASS excepto aviso existente de línea vacía final en `application.yml`. Secretos locales `.env` y `.secrets/` ignorados y excluidos del commit.
- Métricas de rendimiento/k6: NO EJECUTADO (fuera de etapa 001).
- Commit de implementación: `243084570930b2944a2ffe78f43d5346f815be75` (`feat: establish AIOps stage 001 foundation`).
- Bloqueo/pendencia: transporte autenticado y aislado a Recovery Executor no implementado; criterio P0 de etapa 004 permanece PENDIENTE. No se publica Docker TCP ni se entrega socket Docker al backend.
- Siguiente paso: publicar rama, abrir PR, revisar e integrar con `main` protegida; después iniciar etapa 002.
## 2026-11-15 10:43 -05:00 — pausa y checkpoint etapa 002

- Agente: Codex; worktree `app-personal-distribuidas-stage002-consolidation`; rama `feat/etapa-002-laboratory-services`.
- Etapa/requerimientos: 002 P0, laboratorio Auth/Products y preparación para Orders.
- Cambio: se creó `docs/avance/CHECKPOINT-2026-11-15.md` con ubicación exacta, rama/HEAD, modificaciones sin commit, evidencia de pruebas/runtime conocida, desfases documentales y pasos para reanudar. Se actualizó el puntero local de `AGENTS.md`; ese archivo está ignorado por Git a petición del usuario.
- Archivos: `docs/avance/CHECKPOINT-2026-11-15.md`, `docs/avance/BITACORA.md`; cambio local ignorado `AGENTS.md`.
- Comandos/resultados de esta pausa: `git status --short --branch` — PASS, rama correcta; Products tiene cambios sin commit según la lista detallada en el checkpoint; `git check-ignore -v AGENTS.md` — PASS, ignorado por `.gitignore:16`. No se ejecutó build ni pruebas en esta pausa.
- Evidencia previa resumida, aún pendiente de consolidación en CRITERIOS: `mvnw.cmd -q verify` — PASS 29/29; validación de contratos — PASS; Auth→Products con PostgreSQL aislado y JWT real — PASS según sesión anterior. Orders y flujo completo — NO EJECUTADO.
- Commit/hash de esta pausa: pendiente; no se hizo commit.
- Bloqueo: documentación fuente (`ESTADO.md` y `CRITERIOS.md`) está desfasada respecto a Products. La etapa 002 permanece EN_PROGRESO; se debe sincronizar la matriz con evidencia antes de continuar.
- Siguiente paso: reanudar con el checkpoint, revisar el diff Products, actualizar estado/criterios/decisiones, registrar hashes reales y luego continuar con contrato Orders.

## 2026-11-15 10:46 -05:00 — verificación y documentación de Products

- Agente: Codex; worktree `app-personal-distribuidas-stage002-consolidation`; rama `feat/etapa-002-laboratory-services`.
- Etapa/requerimientos: 002 P0, servicio real Products y primer tramo del flujo Auth → catálogo.
- Cambios: se actualizó `ESTADO.md` para orientar el siguiente paso a Orders; `CRITERIOS.md` refleja que Products funciona, sin marcar completo el flujo ni la etapa; `DECISIONES.md` registra el contrato técnico del catálogo. La implementación Products y su ajuste OpenAPI siguen pendientes de commit separado.
- Archivos documentales: `docs/avance/ESTADO.md`, `docs/avance/CRITERIOS.md`, `docs/avance/DECISIONES.md`, `docs/avance/BITACORA.md`.
- Comandos/resultados: `mvnw.cmd -q verify` — PASS (exit 0); informes Surefire: AIOps 19/19 (ApiContracts 2, Bootstrap 6, Session/RBAC 6, Correlation 3, Security 2), Laboratory Auth 5/5, Laboratory Products 5/5; total 29/29. `scripts/Validate-Contracts.ps1` — PASS para AIOps, Auth y Products. Runtime PostgreSQL/Auth→Products — evidencia PASS de sesión previa, resumida en checkpoint; no se volvió a ejecutar runtime en esta sesión.
- Métricas: no se ejecutaron k6 ni escenarios de fallo; no hay evidencia de Orders.
- Commit funcional Products: `4cfe3492615afe0169ab21781b6bfc56ba08f7da` (`feat: add laboratory products service`). Commit de checkpoint anterior: `922d88dba2fad61a9f84dd0caad2b82331fe70a7`.
- Bloqueo/pendencia: Orders, `orders_db`, idempotencia/historial y extremo a extremo siguen sin implementar. Etapa 002 sigue 50% (3/6 criterios verificados).
- Siguiente paso: guardar este registro y el estado/matriz/decisión en commit documental, luego continuar con el contrato OpenAPI de Orders.

## 2026-11-15 10:49 -05:00 — preparación de integración de main

- Agente: Codex Backend integrador; worktree `app-personal-distribuidas-stage002-consolidation`; rama `feat/etapa-002-laboratory-services`.
- Etapa/requerimientos: preparación de integración de cambios P0 de etapa 002 con los PR #5/#6 ya fusionados en `main`.
- Cambio: se registró la revisión previa a integrar `origin/main` (`7f48574`, incluye PR #5/#6). La rama local contiene Products en `4cfe349` y sus documentos en `c8d7cc0`; el HEAD esperado de la rama antes de integrar es `c8d7cc0`. Se preservará `AGENTS.md` local e ignorado.
- Archivos: esta entrada en `docs/avance/BITACORA.md`; la entrada debe incluir el hash de este registro y el resultado real de la integración después de ejecutarla.
- Revisión previa: `git status --short --branch` — PASS, limpio antes de esta edición; `git log --graph --all` confirmó la divergencia; no se ha ejecutado aún `git merge`.
- Pruebas/métricas: no aplica a la preparación de merge; Productos tiene evidencia 29/29 y validación de contratos registrada en la entrada anterior.
- Commit/hash pre-merge: `6a9fab71d2e4efc500b7c70b9c2899cf842e0323` (`docs: record stage 002 pre-merge review`).
- Riesgo/conflicto anticipado: posible solapamiento en `.gitignore` y documentos de avance por los PR #5/#6; resolver conservando ambas entradas y evidencia. No usar reset ni force push.
- Siguiente paso: confirmar hash del registro, fusionar `origin/main`, resolver y revisar conflictos, repetir `git diff --check`, y registrar resultado post-merge antes de abrir PR.

## 2026-11-15 10:50 -05:00 — integración de main en etapa 002

- Agente: Codex Backend integrador; worktree `app-personal-distribuidas-stage002-consolidation`; rama `feat/etapa-002-laboratory-services`.
- Etapas/requerimientos: 001 P0, consolidar evidencia de los PR #5/#6; 002 P0, preservar evidencia y código de Auth/Products.
- Cambio: se integró `origin/main` (`7f48574`, PR #5/#6) en la rama. Conflictos manuales en `BITACORA.md`, `CRITERIOS.md` y `DECISIONES.md` resueltos manteniendo la evidencia de revalidación de etapa 001 y las entradas de etapa 002; estado y matriz resultante mantienen etapa 002 EN_PROGRESO (3/6 criterios verificados, 50%).
- Hash de integración: `afb017ff8936830151ae0be9fec21cbf7da58342` (`chore: merge latest main into stage 002`). Registro previo al merge: `6a9fab71d2e4efc500b7c70b9c2899cf842e0323`.
- Verificación: `git diff --check` — PASS antes de completar el merge; merge commit creado sin usar reset/force. `AGENTS.md` local sigue ignorado (`git check-ignore -v` confirma `.gitignore:16`). Código de aplicación no cambió en la integración; build y pruebas no se repitieron durante este merge documental.
- Bloqueos: no detectados en la integración. Orders y flujo completo de etapa 002 continúan pendientes.
- Siguiente paso: revisar contratos de Laboratory Auth y Products para diseñar Orders antes de implementar el consumidor.

## 2026-11-15 10:50 -05:00 — revisión documental posterior a integrar main

- Agente: Codex Backend integrador; worktree `app-personal-distribuidas-stage002-consolidation`; rama `feat/etapa-002-laboratory-services`.
- Etapas/requerimientos: 001 y 002, consolidación de criterios de etapa 001 con evidencia de Products.
- Resultado: `BITACORA.md` conserva los registros previos de etapa 001 (PR #5/#6) y etapa 002; `CRITERIOS.md` contiene el nuevo resultado Products y la evidencia de Docker/PostgreSQL de 001; `DECISIONES.md` conserva la política local de `AGENTS.md` y las decisiones de Auth/Products. `ESTADO.md` informa 001 VERIFIED y 002 EN_PROGRESO 50% (3/6).
- Integración: `git diff --check` — PASS; merge commit `afb017ff8936830151ae0be9fec21cbf7da58342`. El registro pre-merge es `6a9fab71d2e4efc500b7c70b9c2899cf842e0323`.
- Build/pruebas de aplicación: NO EJECUTADOS durante la resolución porque el merge solo combinó documentación; la verificación de código 29/29 está registrada en 10:46.
- Siguiente paso: iniciar contrato de Orders desde claims confirmados del JWT (`uid`, `sub`, `role`/`roles`) y contrato real de Products; no abrir una transacción DB durante la llamada REST.

## 2026-11-15 10:52 -05:00 — contrato OpenAPI de Laboratory Orders

- Agente: Codex Backend integrador; worktree `app-personal-distribuidas-stage002-consolidation`; rama `feat/etapa-002-laboratory-services`.
- Etapa/requerimiento: 002 P0, pedido válido contra Products, idempotencia por usuario y pedido/historial privados.
- Cambio: se creó `laboratorio/pedidos/contracts/v1/openapi.yaml`: POST idempotente, GET de historial paginado y detalle con ownership; captura de snapshot de producto; correlación, errores para producto no disponible/clave en conflicto/dependencia caída y endpoints Actuator. El actor procede de `uid` UUID de JWT RS256; `sub` es username normalizado.
- Decisiones de flujo: validar todos los productos por REST fuera de una transacción local; persistir orden/items solo al completar validación; la dependencia caída no deja una orden; mismo usuario+clave+payload devuelve el resultado previo y la misma clave con payload distinto es 409.
- Comandos/resultados: primera ejecución de `scripts/Validate-Contracts.ps1` — FAIL por `responses` indentadas dentro de `schemas`; se corrigió la estructura OpenAPI. Repetición — PASS para AIOps, Auth, Orders y Products. `git diff --check` — PASS antes del commit.
- API/runtime/tests de Orders: NO EJECUTADO; solo existe contrato. La integración React deberá revisar el contrato antes de consumirlo.
- Commit del contrato: `4d2faebcfa43565d6edc25cb0220382a47d0132f` (`feat: define laboratory orders API`); documentación en commit separado pendiente.
- Estado: etapa 002 permanece EN_PROGRESO 50% (3/6 criterios verificados); Auth→catálogo verificado; crear pedido/historial y fallos siguen pendientes.
- Siguiente paso: implementar Orders con `orders_db` y sus pruebas, siguiendo contrato y evitando llamadas REST bajo transacción.

## 2026-11-15 11:17:50 -05:00 — reanudación, servicio Orders y verificación del laboratorio

- Agente: Codex Backend integrador; worktree `app-personal-distribuidas-stage002-consolidation`; rama `feat/etapa-002-laboratory-services`.
- Requerimiento: etapa 001 (Docker disponible y revalidado) y etapa 002 P0, Orders, BDD segregadas, idempotencia, historial y correlación.
- Cambios: se implementó el servicio Spring Boot Laboratory Orders conforme a `laboratorio/pedidos/contracts/v1/openapi.yaml`, su persistencia Flyway, validación RS256 offline, cliente REST protegido hacia Products, reintentos/circuit breaker, ownership de pedidos, snapshots monetarios y manejo de idempotencia concurrente. Se agregó al reactor Maven y un script Windows de arranque.
- Archivos principales: `pom.xml`, `laboratorio/pedidos/`, `scripts/Start-LaboratoryOrders.ps1`.
- Verificación: prueba dirigida `OrderControllerTest` — PASS, 6/6 incluyendo dos POST simultáneos con misma clave (una sola fila; respuestas 200 y 201 con mismo ID). `mvnw.cmd -q verify` — PASS, 35/35 (AIOps 19, Auth 5, Products 5, Orders 6). `scripts/Validate-Contracts.ps1` — PASS para los cuatro OpenAPI. `git diff --check` — PASS. PostgreSQL Docker Desktop disponible: cuatro contenedores reportados healthy; PostgreSQL aislado puerto 55437 contiene `auth_db`, `products_db`, `orders_db`, owners por servicio y migración Flyway v1 exitosa en cada base. Readiness de Auth, Products y Orders devolvió HTTP 200 en 18081–18083; Auth y Orders adicionales devolvieron 200 en 18181 y 18183. `AGENTS.md` local permanece ignorado según `.gitignore`.
- Evidencia de flujo real Auth→Products→Orders en el stack PostgreSQL aislado: pedido 201 con total USD 25.50; reenvío idéntico 200 con el mismo ID; reutilización con cuerpo distinto 409; historial y detalle propios 200; producto desconocido 404 sin escritura. Durante parada de Products, Orders devolvió 503 y no escribió; cinco solicitudes posteriores también 503 y el siguiente rechazo por circuit breaker tardó 16 ms. El proceso Products de ese stack permanece detenido intencionalmente; el stack regular en 18082 está saludable.
- Commit de código: `520e3ac74a133920b88272b2ca13c45cb42d9dfe` (`feat: implement laboratory orders service`).
- Métricas k6 y escenarios de fallo con t0/t1/t2: NO EJECUTADO. Cliente React del laboratorio: NO IMPLEMENTADO; por eso el criterio del recorrido UI permanece EN_PROGRESO.
- Estado inicial registrado: etapa 001 VERIFICADO, 100% (8/8). Se corrigió luego en la entrada 11:22:31: etapa 002 permanece en 50% (3/6), pues falta ejecutar los tres servicios como contenedores rootless WSL2 y validar su acceso PostgreSQL.
- Bloqueos: ninguno para la implementación backend de Orders. No habilitar recuperación automática; el executor aislado pertenece a etapa 004.
- Siguiente paso: implementar y verificar mecanismos de inyección reproducibles para los cinco fallos P0; luego conectar/validar el cliente React del laboratorio con el flujo frontend previsto.

## 2026-11-15 11:22:31 -05:00 — corrección del criterio de despliegue rootless

- Agente: Codex Backend integrador; worktree `app-personal-distribuidas-stage002-consolidation`; rama `feat/etapa-002-laboratory-services`.
- Etapa/requerimiento: 002 P0, ejecutar servicios del laboratorio en Docker Engine rootless de WSL2, conservando PostgreSQL Desktop en loopback.
- Corrección: el comentario previo que movía etapa 002 a 67% contaba los servicios Windows como criterio de contenedores. La etapa exige despliegue rootless real; por ello no se verifica el criterio y el porcentaje vuelve a 50% (3/6). La implementación y pruebas Orders no se retiran.
- Evidencia: Docker Desktop Windows Engine 29.8.0 disponible. `wsl --list --verbose` mostró Ubuntu inicialmente detenida; luego `wsl -d Ubuntu` confirmó Docker Engine 29.9.3 rootless con `docker ps` vacío. Desde WSL falló TCP a `127.0.0.1:55432/55433` y al gateway `172.25.160.1:55433`; Compose publica PostgreSQL solo en `127.0.0.1` como exige seguridad. No se expuso TCP ni se cambió configuración de red/WSL.
- Estado de etapa 001: sigue VERIFICADO, 100% (8/8); etapa 002 EN_PROGRESO, 50% (3/6). El criterio de servicios permanece EN_PROGRESO hasta el despliegue rootless con conectividad segura a PostgreSQL; el recorrido React y los cinco fallos también siguen pendientes.
- Próximo paso: diagnosticar por qué WSL no inicia mirrored; la consulta de `HypervisorPlatform` requiere elevación y DISM devolvió error 740. No se intentará habilitar características Windows ni reiniciar el host sin autorización expresa.
- Commit de esta corrección documental: pendiente.

## 2026-11-15 11:26:49 -05:00 — resultado y reversión de prueba WSL mirrored

- Agente: Codex Backend integrador; worktree `app-personal-distribuidas-stage002-consolidation`; rama `feat/etapa-002-laboratory-services`.
- Requerimiento: etapa 002 P0, despliegue del laboratorio en Docker Engine rootless WSL2; el usuario eligió probar WSL mirrored para conectar a PostgreSQL Windows enlazado a loopback.
- Cambio de entorno: se creó temporalmente `%USERPROFILE%\.wslconfig` con `[wsl2] networkingMode=mirrored`, se reinició WSL y el arranque devolvió `CreateInstance/CreateVm/ConfigureNetworking/0x8007054f`, seguido de fallback a `networkingMode=None`.
- Reversión/estado: se quitó el archivo temporal (no existía antes) y se reinició WSL otra vez; Ubuntu volvió a la ruta NAT `default via 172.25.160.1`, Engine 29.9.3 rootless operativo y `docker ps` vacío. Docker Desktop se recuperó: los seis contenedores listados quedaron `running/healthy`, incluidos los cuatro PostgreSQL con puertos bound a 127.0.0.1:55432–55437; los procesos de Apps siguen escuchando. No se tocaron volúmenes ni secretos.
- Diagnóstico no elevado: Windows build 26300.9974, WSL 2.7.14, kernel 6.18.33.2-2. `netsh` mostró rango TCP dinámico 1024–65535 con varias exclusiones; `Get-WindowsOptionalFeature` y DISM no pudieron leer `HypervisorPlatform` porque requieren elevación (DISM error 740). El mismo código WSL está reportado en el repositorio oficial microsoft/WSL, pero no se atribuye una causa raíz a este host sin más evidencia.
- Seguridad: no se expuso Docker TCP ni PostgreSQL a interfaces no-loopback. La conexión WSL→127.0.0.1:55432/55433 sigue sin funcionar en NAT, así que no se lanzaron microservicios en el Engine rootless.
- Porcentaje: etapa 001 VERIFICADO 100% (8/8); etapa 002 EN_PROGRESO 50% (3/6). El 67% de la entrada previa se revoca: el criterio de servicios requiere contenedores rootless, aún no cumplido.
- Siguiente paso: esperar decisión/autorización para consultar/habilitar `HypervisorPlatform` y reiniciar Windows si fuese necesario; alternativa: diseñar un túnel autenticado y limitado a PostgreSQL localhost. Luego desplegar microservicios y verificar acceso/aislamiento.
- Commit de esta entrada documental: pendiente.

## 2026-11-15 11:33:41 -05:00 — empaquetado rootless de los servicios del laboratorio

- Agente: Codex Backend integrador; worktree `app-personal-distribuidas-stage002-consolidation`; rama `feat/etapa-002-laboratory-services`.
- Requerimiento: etapa 002 P0, preparar Auth/Products/Orders para ejecución bajo Docker Engine rootless WSL2 sin incluir secretos en imágenes.
- Cambios: Dockerfile por servicio con Eclipse Temurin JRE 25 Noble, usuario 10001, app JAR copiado con ownership no privilegiado, bind de servidor a la interfaz del contenedor, healthcheck Actuator readiness y `.dockerignore` para excluir clases/pruebas. Se añadió `scripts/Build-LaboratoryImages.ps1`, que llama solo el Engine rootless de Ubuntu WSL y convierte rutas Windows a `/mnt/<drive>/...`.
- Archivos: `laboratorio/{auth,productos,pedidos}/Dockerfile`, `.dockerignore` respectivos, `scripts/Build-LaboratoryImages.ps1`.
- Verificación: parser PowerShell — PASS; `git diff --check` — PASS; `scripts/Build-LaboratoryImages.ps1` — PASS, imágenes `app-personal-distribuidas/laboratory-{auth,products,orders}:local` construidas en Docker rootless 29.9.3. La primera ejecución falló por separadores de ruta Windows al pasar a `wslpath`; se corrigió a rutas con `/` y la repetición construyó las tres. `docker image inspect` confirmó USER `10001:10001`, healthcheck de readiness y puertos 18081/18082/18083. `docker run --rm --read-only --tmpfs /tmp ... sh -c 'id -u; id -g'` — PASS para cada imagen, salida `10001`/`10001`.
- No se arrancaron apps dentro de contenedores: WSL NAT no conecta a PostgreSQL Desktop en loopback. No se ejecutó suite adicional; el reactor verificado previamente permanece 35/35. No hubo k6 ni ensayos t0/t1/t2.
- Commit de implementación: `27e0abab602136e76722a73494edbb6440058553` (`feat: package laboratory services as rootless images`).
- Estado: etapa 001 VERIFICADO 100% (8/8); etapa 002 EN_PROGRESO 50% (3/6). Construir imágenes no satisface despliegue/flujo real, así que el criterio sigue pendiente.
- Bloqueo: acceso WSL→PostgreSQL localhost; prueba mirrored fallida con `0x8007054f`. La solicitud de autorización para verificar/cambiar `HypervisorPlatform` con elevación y reiniciar Windows está pendiente de respuesta.
- Siguiente paso: una vez resuelta la red, arrancar los tres contenedores con montajes de secretos read-only, recursos acotados y publicación solo loopback; validar migraciones, healthchecks y flujo API real.

## 2026-11-15 11:37:53 -05:00 — publicación para revisión backend

- Agente: Codex Backend integrador; worktree `app-personal-distribuidas-stage002-consolidation`; rama `feat/etapa-002-laboratory-services`.
- Cambio: se publicó la rama de etapa 002 y se abrió PR #7 en estado Draft para revisión del incremento de Auth/Products/Orders y empaquetado rootless. El PR documenta los resultados verificables y las condiciones pendientes; no se fusionó.
- Comandos/resultados: `git push --set-upstream origin feat/etapa-002-laboratory-services` — PASS; `gh pr create --draft --base main --head feat/etapa-002-laboratory-services` — PASS; `gh pr view` confirma #7 OPEN/Draft, base `main`. `git status --short --branch` — limpio y sincronizado con `origin`.
- Commit de código más reciente: `27e0abab602136e76722a73494edbb6440058553`; documentación de evidencia del build: `b45085c0dc86b812ec313b2f929f67d30a763df6`.
- Estado: etapa 001 VERIFICADO 100% (8/8); etapa 002 EN_PROGRESO 50% (3/6). El PR es parcial y no proclama cumplimiento P0 completo.
- Bloqueos: WSL→PostgreSQL localhost, cliente React y ensayos de fallos permanecen pendientes; no habilitar acciones correctivas.
- Siguiente paso: obtener resultado de la prueba de red autorizada o decidir el túnel local; luego ejecutar contenedores e integrar solo tras completar las verificaciones necesarias.

## 2026-11-15 11:38:57 -05:00 — confirmación de ruta de red para reanudación

- Agente: Codex; worktree `app-personal-distribuidas-stage002-consolidation`; rama `feat/etapa-002-laboratory-services`.
- Requerimiento: etapa 002 P0, conectividad segura entre WSL rootless y PostgreSQL de Docker Desktop.
- Decisión del usuario: probar WSL mirrored (opción recomendada). La prueba ya ejecutada para esta sesión devolvió `CreateInstance/CreateVm/ConfigureNetworking/0x8007054f`; se retiró el `.wslconfig` temporal y WSL volvió a NAT. No se habilitaron características de Windows ni se reinició el host.
- Archivos: `docs/avance/BITACORA.md`, `docs/avance/CHECKPOINT-2026-11-15.md`.
- Comandos/resultados: no se repitió el cambio de red porque el resultado de la prueba autorizada ya está registrado arriba; `git diff --check` — pendiente tras actualizar.
- Estado: etapa 001 VERIFICADO 100% (8/8); etapa 002 EN_PROGRESO 50% (3/6). PR #7 sigue abierto en Draft.
- Bloqueo: acceso WSL→PostgreSQL localhost. Verificar/cambiar `HypervisorPlatform` con elevación y reiniciar Windows, si hiciera falta, requiere autorización aparte.
- Siguiente paso: resolver conectividad segura sin publicar PostgreSQL fuera de loopback; luego desplegar y validar los tres servicios.

## 2026-11-15 11:52:22 -05:00 — pausa solicitada por reinicio pendiente

- Agente: Codex Backend integrador; worktree `app-personal-distribuidas-stage002-consolidation`; rama `feat/etapa-002-laboratory-services`.
- Requerimiento: etapa 002 P0, mecanismos de fallo internos, cliente React y despliegue raízless. El usuario pidió parar hasta hacer un reinicio manual de Windows.
- Cambio de código: endpoint interno de Products disponible solo bajo perfil `evaluation` y bandera explícita; valida llamada loopback y clave en archivo, admite latencia y HTTP 5xx con expiración, permite limpiar el estado. Contrato OpenAPI interno agregado. Commit `7acb3792be0ac073e8194145c1a20c96610f7de4` (`feat: add evaluation-only product fault injection`), local, todavía no publicado.
- Archivos: `laboratorio/productos/src/main/java/.../EvaluationFault*`, `laboratorio/productos/src/main/java/.../LabProductsSecurityConfiguration.java`, `laboratorio/productos/src/main/resources/application.yml`, `laboratorio/productos/contracts/internal/evaluation/v1/openapi.yaml`, pruebas de Products y `laboratorio/productos/src/test/resources/keys/evaluation-test-key` (clave solo de prueba).
- Comandos/resultados: `mvnw -q -pl laboratorio\productos -am verify` — PASS, `EvaluationFaultControllerTest` 3/3 y `ProductCatalogControllerTest` 6/6; `scripts/Validate-Contracts.ps1` — PASS, cinco contratos; `git diff --check` — PASS. Primer intento de compilación — FAIL por import incorrecto; tras corregir el paquete Spring Boot 4, rerun PASS.
- Estado: etapa 001 VERIFICADO 100% (8/8); etapa 002 EN_PROGRESO 50% (3/6). El criterio de cinco fallos está EN_PROGRESO con 2/5 mecanismos implementados; faltan 3 mecanismos y medición `t0/t1/t2`. No se midió runtime rootless.
- Red/host: el usuario indicó que habilitó `HypervisorPlatform` y Windows pide reinicio. Codex no pudo consultar la característica por falta de elevación; el comando elevador fue bloqueado por política y el helper UI no puede operar una ventana de integridad alta. No se reinició. El usuario pospuso el reinicio porque usa el equipo.
- Frontend: rama `feat/etapa-002-laboratory-client` y worktree `app-personal-distribuidas-stage002-frontend` contienen archivos nuevos sin commit, build o pruebas; el agente Frontend fue interrumpido por solicitud del usuario. Preservar y revisar, no limpiar.
- Siguiente paso: esperar a que el usuario complete su reinicio y retome; comprobar WSL mirrored y acceso seguro a PostgreSQL. Después desplegar servicios rootless, validar/terminar React, completar escenarios y evidencias. No hacer push, merge, reset, limpieza ni cambios adicionales mientras está pausado.

## 2026-11-15 13:42:35 -05:00 — cierre de etapa 002 con evidencia rootless y cliente integrado

- Agente: Codex Backend integrador; worktree `app-personal-distribuidas-stage002-consolidation`; rama `feat/etapa-002-laboratory-services`.
- Requerimientos: etapa 002 — servicios/Auth aislado, flujo UI real, cinco inyecciones de fallo reproducibles.
- Entorno: Windows 11 ejecuta React/Vite, PowerShell, Git y PostgreSQL de Docker Desktop; Engine rootless 29.9.3 en WSL mirrored; PostgreSQL usa bind loopback 55436. Se mantuvo Ubuntu vivo con un proceso auxiliar para que systemd del usuario y Docker rootless persistieran (`Linger=no`, no se pudo habilitar sin elevación). No se expusieron puertos al exterior ni se entregó el socket al backend.
- Cambios backend: configtree Spring para secretos montados; script de despliegue loopback/host-network con límites y secretos read-only; perfil evaluation separado con modo CPU pressure acotado, contrato OpenAPI corregido, script para desplegar Products evaluation, contenedor Auth y base Auth de verificación aislados, y runner de cinco fallos que registra timestamps sin fingir detección `t1`.
- Verificación: reactor Maven de AIOps+laboratorio — PASS, 40/40 (AIOps 19, Auth 5, Products 10, Orders 6); `scripts/Validate-Contracts.ps1` — PASS para contratos públicos e interno; `git diff --check` y parseo PowerShell — PASS; `scripts/Build-LaboratoryImages.ps1` — PASS. Auth/Products/Orders rootless readiness `UP` en 18081–18083; Auth de verificación en 18084. PostgreSQL Docker Desktop solo loopback.
- Flujo API real: Auth aislado bootstrap 201/login 200; Products devolvió 4 filas; Orders creó pedido, replay idempotente devolvió el mismo ID e historial total 1. No se cambió/eliminó usuario existente. El contenedor Auth de verificación usa la base adicional vacía `auth_stage002_verify` (owner `auth_service`); no sustituye la base operacional `auth_db`.
- Flujo UI real: frontend reporta Edge headless en `http://127.0.0.1:5173`: login, catálogo (4), carrito/crear pedido, historial/detalle, siguiente pedido y logout — PASS vía proxy same-origin. La integración local agregó dos pedidos de prueba en `orders_db`; se preservaron. Los commits frontend y revisión de hash quedan pendientes de recibir e integrar.
- Fallos: `scripts/Invoke-LaboratoryFaultChecks.ps1 -Scenario all` — PASS: parada Auth de verificación/readiness manualmente recuperada en 49 908 ms; latencia 2 049 ms para configuración 2 000 ms; HTTP_5XX 503 y posterior 200; dependencia Products→Orders produjo 503 sin escritura y se recuperó; CPU_PRESSURE acotado (request 523 ms, readiness UP). Evidencia `docs/avance/evidencias/etapa-002/fault-checks-20261115-184225Z.json`. `t1` se registra como no disponible porque observabilidad/detección corresponden a etapa 003; recuperación fue manual y no acredita ≤30 s de etapa 005.
- Incidencia de CORS: preflight directa a 18081–18083 devolvió 200 sin `Access-Control-Allow-Origin`; el proxy Vite mantiene el flujo local same-origin. Cross-origin para build estático sigue pendiente y no se declara aprobado.
- Estado: etapa 001 VERIFICADO 100% (8/8), etapa 002 VERIFICADO 100% (6/6 criterios de etapa); etapa 003 PENDIENTE. Esta marca no completa etapas 003–006 ni los umbrales de recuperación del ciclo AIOps.
- Commit backend: pendiente de crear tras revisión final. PR #7 continúa Draft, sin merge. `AGENTS.md` se mantuvo ignorado.
- Siguiente acción: integrar/revisar los commits de Frontend, registrar su hash y reproducibilidad; luego commit semántico backend con evidencia consolidada. Mantener t1/recuperación automática/cross-origin estático como pendientes de sus criterios posteriores.

## 2026-11-15 13:51:51 -05:00 — revalidación e integración local final

- Agente: Codex Backend integrador; worktree `app-personal-distribuidas-stage002-consolidation`; rama `feat/etapa-002-laboratory-services`.
- Commits de código: `7c0e324` (`feat: complete laboratory stage 002 verification`), `fac79a0` (`feat: add laboratory React client`) y `90778a5` (`feat: proxy laboratory APIs in local client`). Los commits no se publicaron; PR #7 permanece Draft, no hubo push ni merge.
- Backend: `mvnw.cmd -q -pl laboratorio\auth,laboratorio\productos,laboratorio\pedidos -am verify` — PASS; los XML reportan 40/40 pruebas en reactor AIOps+laboratorio (19+5+10+6). `scripts/Validate-Contracts.ps1` — PASS para OpenAPI públicos e interno. `scripts/Build-LaboratoryImages.ps1` — PASS. `git diff --check` — PASS previo al commit. `AGENTS.md` ignorado confirmado con `git check-ignore -v`.
- Frontend (validado por el agente en su worktree después de los commits): `npm test` 6/6 PASS; `npm run build` PASS; `npm run lint` PASS; `npm audit --audit-level=moderate` PASS, 0 vulnerabilidades; `git diff --check` PASS. Edge headless contra servicios reales: login, catálogo de 4 productos, 2 pedidos de prueba, replay con misma clave sin tercera fila, historial (2), detalle 200 y logout PASS; se verificaron headers de correlación e idempotencia sin guardar sus valores.
- Cinco ensayos reejecutados: parada de `laboratory-auth-verification` → outage y readiness recuperada manualmente 48 478 ms; latencia medida 2 025 ms/configuración 2 000 ms; HTTP_5XX 503 y catálogo recuperado 200; Products como dependencia → Orders 503, ninguna escritura nueva y Products readiness UP tras limpiar; CPU pressure 500 ms/request 522 ms/readiness UP. Reporte: `docs/avance/evidencias/etapa-002/fault-checks-20261115-184840Z.json`. `t1` se declara NO DISPONIBLE hasta etapa 003; `t2` corresponde a recuperación manual y no prueba el umbral automático de 30 s de etapa 005.
- CORS: OPTIONS directa a 18081–18083 siguió sin `Access-Control-Allow-Origin` aun con origen configurado; el cliente local funciona por proxy Vite same-origin. Cross-origin de build estática queda explícitamente pendiente.
- Estado: etapa 002 VERIFICADO 100% (6/6 criterios de alcance); etapas 003–006 siguen pendientes. Esto no representa cierre del ciclo AIOps ni metas de detección/recuperación.
- Documentación actualizada en `ESTADO.md`, `CRITERIOS.md`, `DECISIONES.md`, `CHECKPOINT-2026-11-15.md` y esta bitácora. Dos pedidos de UI permanecen en `orders_db`; no se borraron datos ni volúmenes.
- Siguiente paso: iniciar etapa 003 según dependencias; resolver CORS para static cross-origin antes de servir así. Mantener Engine rootless activo mientras siga requerido (`Linger=no` impide persistencia al cerrar WSL sin helper).
## 2026-11-22 10:47:55 -05:00 — revalidación completa de etapa 002

- Agente: Codex Backend integrador; worktree `C:\Users\jeffe\Downloads\app-personal-distribuidas-stage002-consolidation`; rama `feat/etapa-002-laboratory-services`.
- Objetivo: cerrar solo la etapa 002 en el alcance de laboratorio Auth/Productos/Pedidos, interfaz real y mecanismos reproducibles. La detección automática, `t1`, recuperación automática y límites temporales globales siguen perteneciendo a las etapas 003–005.
- Revalidación de código: `mvnw.cmd -q -pl laboratorio\auth,laboratorio\productos,laboratorio\pedidos -am verify` — PASS, 40/40 (AIOps 19, Auth 5, Products 10, Orders 6); XML Surefire: 9 suites, 40 pruebas, 0 fallas/errores/skips. `scripts/Validate-Contracts.ps1` — PASS para AIOps, Auth, Products, Orders y fault-injection. `git diff --check` — PASS antes de esta entrada.
- Cliente React: `npm ci` — PASS, 66 paquetes auditados, 0 vulnerabilidades; `npm test` — PASS, 2 archivos/6 tests; `npm run build` — PASS (60 módulos, bundle generado); `npm run lint` — PASS. La sesión anterior ya había verificado recorridos Edge reales (login, catálogo, pedido, historial, idempotencia y logout) vía proxy Vite.
- Runtime: Windows 11, `.wslconfig` networking mirrored; Ubuntu WSL2 y Docker Engine rootless 29.9.3 activos para verificación. Auth, Products, Orders y Auth de verificación reportaron readiness `UP` en loopback 18081–18084; PostgreSQL Desktop 18.7 en loopback 55436 saludable. SQL read-only confirmó tres DBs con dueño exclusivo y CONNECT solo al DB asignado por rol.
- Fallos: `scripts/Invoke-LaboratoryFaultChecks.ps1 -Scenario all` — PASS para los 5 modos; evidencia `docs/avance/evidencias/etapa-002/fault-checks-20261122-154653Z.json`. Container stop/manual readiness 116 732 ms; latency observada 2 028 ms con 2 000 configurados; HTTP 503→200; dependencia 503 sin pedido persistido; CPU pressure 554 ms con ventana 500 ms. `t1` no disponible: `NOT_AVAILABLE_STAGE_003_MONITORING_NOT_IMPLEMENTED`. El reinicio manual no acredita el límite automático de 30 s de etapa 005.
- Cambio documental: añadido `README.md` con formato normativo y actualizadas `CRITERIOS.md`, `BITACORA.md` y el checkpoint vigente. Etapa 002 se mantiene VERIFICADO 100% (6/6 criterios propios); esto no cierra el ciclo AIOps ni las etapas 003–006.
- `/status`: 37% usado / 63% restante de ventana de 5 h al consultar durante esta sesión; semana 14% usada.
- Commit anterior de la rama: `5b39f5359f4f355628faf23c2f74fccab509ffce`; los cambios de esta revalidación y README están sin commit todavía. PR #7 ya está fusionado hasta su revisión parcial; los commits finales de etapa 002 son locales y necesitan PR de seguimiento hacia `main`.
- Servicios usados: detenidos `laboratory-auth`, `laboratory-products`, `laboratory-orders` y `laboratory-auth-verification` en Docker rootless; `wsl --terminate Ubuntu` dejó Ubuntu en estado Stopped y no hay listeners en 5173 ni 18081–18084. PostgreSQL preexistente de Docker Desktop continúa saludable y accesible solo en loopback 55436/55437; no se tocaron contenedores ni volúmenes.
- Commit documental/README y reporte de esta revalidación: pendiente. Siguiente paso: `git diff --check`, commit semántico, preparar PR de seguimiento con los commits locales de finalización y revisar/fusionar según checks; después actualizar la rama abierta del usuario a `main` para mostrar etapa 002 integrada.

## 2026-11-22 10:54:06 -05:00 — integración final de etapa 002

- Agente: Codex Backend integrador; worktree `C:\Users\jeffe\Downloads\app-personal-distribuidas-stage002-consolidation`; rama fuente `feat/etapa-002-laboratory-services` y PR `#8` (`feat/etapa-002-finalization`).
- Integración: PR #8 fusionado a `main` por merge commit `67bb9c9089d3bd1532e9b590490618d8aa2e29e2`. GitHub reportó `MERGED`, `MERGEABLE`, sin checks requeridos y sin aprobaciones requeridas. El diff cubrió etapa 002, README y su documentación/evidencia.
- Commit lógico de verificación documental y evidencia: `17b7a96f527abc99b607296fd90deef1a6651c7d`; pruebas y resultados constan en la entrada anterior de esta bitácora.
- Checkout de trabajo actualizado a `main` en `67bb9c9` por fast-forward; la rama local de etapa 003 se conserva en su worktree. `ml-runs/` aparece como elemento no rastreado preexistente en el checkout y no se incluyó en el PR.
- Estado: etapa 002 VERIFICADO 100% (6/6 criterios de su alcance) e integrada. Detección `t1`, recuperación automática, umbral temporal global y CORS de origen desplegado siguen pendientes según sus etapas/dependencias; no se atribuyen a esta etapa.
- Servicios: contenedores de laboratorio detenidos y WSL Ubuntu detenido, según la revalidación previa. PostgreSQL preexistente de Docker Desktop permanece intacto.
- Siguiente acción: iniciar etapa 003 conforme a `ESTADO.md` y dependencias; revalidar estado de ramas/procesos antes de continuar.
