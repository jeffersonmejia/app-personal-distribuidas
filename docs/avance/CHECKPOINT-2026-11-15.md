# Archivo de checkpoints — etapa 002

## Estado vigente — cierre de etapa 002

- Etapa 001: `VERIFICADO`, 100% (8/8); etapa 002: `VERIFICADO`, 100% (6/6 criterios de etapa), según `ESTADO.md` y `CRITERIOS.md`.
- Worktree backend: `C:\Users\jeffe\Downloads\app-personal-distribuidas-stage002-consolidation`, rama `feat/etapa-002-laboratory-services`; commits locales `7c0e324` (cierre/verificación backend), `fac79a0` (cliente), `90778a5` (proxy) y `af2a1d0` (documentación/checkpoint). Los cambios están locales; no se hizo push ni merge.
- Auth/Products/Orders rootless activos en WSL mirrored, readiness UP en 18081–18083; Auth verificación aislado en 18084. PostgreSQL Docker Desktop en Windows, bind solo loopback 55436.
- Flujo API y UI navegador real PASS. Fault runner de cinco escenarios PASS; evidencia consolidada `docs/avance/evidencias/etapa-002/fault-checks-20261115-184840Z.json`.
- Límites explícitos: t1 no existe hasta etapa 003; el reinicio de la verificación tardó 48 478 ms y fue manual, no cumple/pretende cumplir el umbral de recuperación automática de etapa 005. CORS cross-origin para build estático quedó pendiente; Vite proxy same-origin funciona.
- Frontend revisado e integrado por cherry-pick desde `C:\Users\jeffe\Downloads\app-personal-distribuidas-stage002-frontend`, rama `feat/etapa-002-laboratory-client`; se integraron commits `fac79a0` y `90778a5`, sin push ni merge remoto.
- Mantener `.wslconfig` mirrored, Engine rootless vivo y `.secrets/` privados. No alterar volúmenes de PostgreSQL ni tocar `AGENTS.md` (ignorado por Git).
- Próximo trabajo después de consolidar commits/documentación: empezar etapa 003; no afirmar ciclo AIOps completo ni metas de diagnóstico/detección/recuperación.

## Historial anterior (superado por el estado vigente de arriba)

## Punto actual

- Repositorio principal: `C:\Users\jeffe\Downloads\app-personal-distribuidas` (rama `main`, `7f48574`).
- Worktree activo: `C:\Users\jeffe\Downloads\app-personal-distribuidas-stage002-consolidation`.
- Rama de trabajo: `feat/etapa-002-laboratory-services`.
- Últimos commits de código: `520e3ac74a133920b88272b2ca13c45cb42d9dfe` (Orders) y `27e0abab602136e76722a73494edbb6440058553` (imágenes rootless).
- PR draft #7: [implement laboratory services and rootless images](https://github.com/jeffersonmejia/app-personal-distribuidas/pull/7); rama publicada y todavía no fusionada.
- Docker Desktop/Engine está abierto y responde. PostgreSQL de fundamentos en 55432/55433 y stacks de etapa 002 en 55436/55437 están healthy. No eliminar contenedores ni volúmenes sin identificar explícitamente el recurso temporal.
- `AGENTS.md` es una copia local ignorada por Git. Preservarla y nunca incluirla en commits.

## Estado funcional

- Etapa 001: `VERIFICADO`, 100% (8/8 criterios). La petición de reanudar desde 001 queda atendida: etapa 001 ya estaba completada; Docker abierto permite seguir con etapa 002.
- Etapa 002: `EN_PROGRESO`, 50% (3/6 criterios). Verificados: bootstrap AIOps, login/RBAC AIOps y refresh rotativo.
- Implementados: Laboratory Auth, Products y Orders. El flujo API real Auth→Products→Orders funcionó en procesos Windows con PostgreSQL Desktop: pedido 201, replay idéntico 200, reuso de clave con distinto cuerpo 409, historial/detalle 200, producto desconocido 404; caída de Products da 503 sin persistencia y circuit breaker abre. Este resultado no verifica el despliegue de esos servicios en WSL rootless.
- Pendientes P0 de 002: cliente React del laboratorio y sus recorridos UI; cinco mecanismos reproducibles de fallo y evidencia t0/t1/t2. No declarar etapa terminada.
- Mantener deshabilitada toda recuperación correctiva AIOps hasta la validación del Recovery Executor/canal autenticado de etapa 004.

## Evidencia de compilación y contratos

- `mvnw.cmd -q verify` — PASS, 35/35: AIOps 19, Laboratory Auth 5, Products 5, Orders 6. Reportes en `aiops/app/target/surefire-reports`, `laboratorio/auth/target/surefire-reports`, `laboratorio/productos/target/surefire-reports` y `laboratorio/pedidos/target/surefire-reports`.
- `scripts/Validate-Contracts.ps1` — PASS para OpenAPI AIOps, Auth, Products y Orders.
- `OrderControllerTest` — PASS, 6/6; incluye carrera concurrente con misma clave, una orden persistida y códigos 200/201 con idéntico ID.
- `scripts/Build-LaboratoryImages.ps1` — PASS; las imágenes Auth/Products/Orders se construyeron en Docker rootless. Smoke run read-only confirmó UID/GID 10001 y `docker image inspect` mostró Actuator readiness healthchecks.
- PostgreSQL aislado en 55437 confirmó bases distintas `auth_db`, `products_db`, `orders_db`, cada una con owner de servicio y Flyway v1 aplicado.
- Readiness HTTP 200 en Auth/Products/Orders del stack 55436 (18081–18083); Auth y Orders del stack 55437 (18181,18183) también 200. Products del stack 55437 (18182) permanece detenido de forma deliberada tras la prueba de caída; Products en 18082 está healthy.
- Ubuntu WSL rootless Engine 29.9.3 está disponible, pero sin contenedores del laboratorio. PostgreSQL en Docker Desktop solo está enlazado al loopback de Windows, inaccesible desde WSL NAT. El usuario eligió probar mirrored; WSL no pudo iniciar con `0x8007054f`, así que se quitó la configuración temporal y se restauró NAT. Consultar/habilitar `HypervisorPlatform` requiere privilegios de administrador; aún no se cambió ninguna característica de Windows.
- `git diff --check` — PASS antes de documentar esta reanudación. Repetir luego de editar documentación.

## Próximos pasos

1. Continuar desde este worktree y rama; revisar `git status` antes de cambios.
2. Resolver la conectividad segura WSL→PostgreSQL localhost necesaria para arrancar las imágenes ya construidas; no abrir Docker TCP ni publicar PostgreSQL a interfaces externas. Está pendiente la autorización del usuario para verificar/cambiar `HypervisorPlatform` con privilegios elevados y reiniciar Windows si hace falta.
3. Desplegar los tres servicios con montajes de secretos read-only y límites por contenedor; validar migraciones, readiness y el flujo dentro de Docker rootless.
4. Diseñar e implementar mecanismos de evaluación internos, protegidos y apagados fuera del perfil de evaluación: caída, latencia, 5xx, dependencia y CPU/RAM.
5. Capturar para cada fallo t0 (inyección efectiva), t1 (detección), t2 (recuperación verificada), más logs/mediciones reproducibles. No confundir circuit breaker con recuperación.
6. Mantener contratos publicados antes de que el cliente React los consuma; integrar el cliente vía el flujo Frontend previsto y probarlo en navegador.
7. Actualizar `ESTADO.md`, `CRITERIOS.md`, `BITACORA.md` y `DECISIONES.md` al cambiar el estado; commit semántico por cambio lógico.

## Restricciones

- No cambiar a `main`, limpiar/resetear el worktree ni reutilizar la misma identidad Compose en worktrees distintos sin revisar el impacto.
- No eliminar volúmenes, especialmente los de etapa 001 y las BDD de etapa 002.
- Mantener secretos locales en `.secrets/` y `.env`; no imprimirlos ni versionarlos.
- No alterar contratos sin revisión del agente afectado.

## Reanudación de red

El usuario eligió probar WSL mirrored; el intento anterior falló con `0x8007054f` y se revirtió a NAT. El usuario indicó ahora que habilitó `HypervisorPlatform` y que Windows solicita reiniciar, pero no se reinició ni se pudo verificar la característica desde Codex. El usuario pidió pausar mientras usa el equipo. Después de su reinicio manual, verificar `wsl --status`, iniciar Ubuntu y confirmar mirrored más conectividad PostgreSQL solo localhost. No pedir ni ejecutar otro reinicio sin instrucción.

## Checkpoint de pausa — 2026-11-15, después del reinicio pendiente

- Rama backend actual: `feat/etapa-002-laboratory-services`, worktree `C:\Users\jeffe\Downloads\app-personal-distribuidas-stage002-consolidation`. Commit de código `7acb3792be0ac073e8194145c1a20c96610f7de4`; el checkpoint quedó guardado en un commit documental local separado. No se hizo push ni merge.
- Commit nuevo `7acb379` añade inyección de latencia y HTTP 5xx de Products solo con perfil `evaluation` + bandera `LAB_PRODUCTS_FAULT_INJECTION_ENABLED=true`. Requiere clave de al menos 32 caracteres desde archivo, llamada loopback y duración limitada 100–60000 ms. No está activado por defecto.
- Verificación real: `mvnw -q -pl laboratorio\productos -am verify` — PASS (pruebas de Products: `EvaluationFaultControllerTest` 3/3 y `ProductCatalogControllerTest` 6/6); `scripts/Validate-Contracts.ps1` — PASS para los cinco OpenAPI; `git diff --check` — PASS. El primer intento de compilación falló por un import de `AutoConfigureMockMvc`; se corrigió al paquete Spring Boot 4 y la ejecución final pasó.
- El criterio de cinco fallos sigue EN_PROGRESO; solo existen dos modos de endpoint. Falta caída de contenedor, caída de dependencia, presión CPU/RAM y runner que mida `t0/t1/t2`; no hubo mediciones reales ni prueba de estos modos en contenedores rootless.
- Cliente React: rama separada `feat/etapa-002-laboratory-client`, worktree `C:\Users\jeffe\Downloads\app-personal-distribuidas-stage002-frontend`. Hay archivos de implementación sin commit y sin build/pruebas. El usuario pidió parar, así que no se validaron ni se limpiaron; revisar estado antes de continuar.
- Estado de etapas: 001 VERIFICADO 100% (8/8); 002 EN_PROGRESO 50% (3/6). No subir la rama ni cambiar el estado hasta que el usuario retome y las evidencias completas permitan hacerlo.
- Siguiente paso al volver: validar el estado mirrored tras el reinicio que hará el usuario; corregir conectividad segura y arrancar Auth/Products/Orders rootless; retomar cliente React en su worktree y terminar los cinco escenarios, guardando logs/mediciones. No exponer PostgreSQL fuera de loopback ni Docker TCP/socket.
