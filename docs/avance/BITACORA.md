# Bitácora de avance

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
