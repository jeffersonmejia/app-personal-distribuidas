# Checkpoint de continuación — etapa 002

## Dónde retomar

- Repositorio: `C:\Users\jeffe\Downloads\app-personal-distribuidas`.
- Worktree de trabajo que contiene los cambios de etapa 002: `C:\Users\jeffe\Downloads\app-personal-distribuidas-stage002-consolidation`.
- Rama activa: `feat/etapa-002-laboratory-services`.
- HEAD al pausar: `7331117e56545d955918ee9e7052dddd0d1dec69` (`chore: ignore local agent instructions`). El worktree estaba limpio al confirmar este checkpoint.
- `main` / `origin/main` permanece en `8e76e38b677c0659dd6fea3d9a03938b17a5567e` (merge de PR #4). Los commits de etapa 002 listados abajo siguen locales; no se abrió PR ni se publicaron.
- El trabajo continuado se pidió explícitamente como objetivo abierto. Retomar desde este worktree y rama, sin mover commits a `main` directamente.

## Estado del proyecto

- Etapa 001: `VERIFICADO`, 100% (8/8 criterios) según `ESTADO.md` y `CRITERIOS.md`.
- Etapa 002: `EN_PROGRESO`, 50% (3/6 criterios medibles de la matriz). Ese porcentaje no representa que la mitad de la funcionalidad de la etapa esté lista.
- AIOps Auth: implementado y merged previamente en PR #4; incluye bootstrap, JWT/refresh rotativo y RBAC.
- Laboratory Auth: servicio independiente implementado con OpenAPI, bootstrap inicial de ADMIN, provisión por ADMIN de ADMIN/USER, BCrypt, tokens RS256 de 15 minutos, clave privada local y pública para validación del consumidor. No existe revocación inmediata para estos JWT; los tokens duran hasta expirar.
- Laboratory Products: **solo contrato OpenAPI v1**, en `laboratorio/productos/contracts/v1/openapi.yaml`, validado por Redocly. No hay módulo Spring, tablas/migraciones, datos de catálogo, endpoint real ni verificación JWT implementada.
- Laboratory Orders: no implementado. No hay contrato, servicio, idempotencia ni historial real.
- Flujo login → catálogo → crear pedido → historial, circuit breaker/reintentos, cinco fallos del laboratorio, cliente React del laboratorio y pruebas integrales: pendientes.

## Cambios locales de esta rama

Commits posteriores a `main`, en orden:

1. `59e812e3734137762df8a44a1aea67b738f81950` — `feat: add independent laboratory auth service`.
2. `fa827c4de89f6fe1dd42eca0d864c36b82effff0` — `docs: record laboratory auth verification`.
3. `f0bbb2d2d5047500b5aaa97b9c03b2a724925051` — `feat: define laboratory products API`; también quitó `AGENTS.md` del índice Git, preservando el archivo local.
4. `7331117e56545d955918ee9e7052dddd0d1dec69` — `chore: ignore local agent instructions`; añade `AGENTS.md` a `.gitignore` y registra la decisión.

La copia de `AGENTS.md` está presente localmente e ignorada en este worktree (`git check-ignore -v AGENTS.md` PASS). La rama `main` todavía contiene su versión rastreada porque estos cambios no se han fusionado; al integrarse esta rama, el archivo dejará de distribuirse desde `main`. No sobrescribir ni borrar la copia local.

## Verificaciones con salida real

- `mvnw.cmd -q verify` — PASS, 24/24: AIOps 19/19 + Laboratory Auth 5/5. Incluye bootstrap/login, RBAC, errores de entrada (incluido límite UTF-8 de BCrypt), persistencia de prueba H2 y pruebas de contratos AIOps.
- `scripts/Validate-Contracts.ps1` — PASS para OpenAPI de AIOps, Laboratory Auth y Laboratory Products.
- `git diff --check` — PASS antes de los commits de checkpoint.
- Runtime Laboratory Auth contra PostgreSQL 18.7 aislado: Flyway V1 y Hibernate `validate` PASS; health UP; bootstrap 201, login 200, `/me` con rol ADMIN PASS. El ensayo aislado se limpió sin borrar las instancias PostgreSQL base. Este runtime **no** valida Products u Orders.
- No se ejecutaron k6, escenarios de fallos, pruebas de integración de tres servicios, ni pruebas frontend. No afirmar que pasaron.

## Próximos pasos, en orden

1. Volver a leer el estado de Git, `ESTADO.md`, `CRITERIOS.md`, este checkpoint y la etapa 002 normativa. Confirmar que el HEAD es esta rama y no cambiar `main` directamente.
2. Implementar Laboratory Products conforme al contrato ya publicado: agregar módulo al reactor Maven; separación `domain/application/infrastructure/presentation`; validación JWT RS256 local con la clave pública y mismo issuer de Auth; filtros de correlación y problemas RFC 9457; GET paginado de productos activos y GET por UUID; PostgreSQL `products_db` con rol `products_service`, Flyway y Hibernate `ddl-auto=validate`; muestras con `test_data=true`; health/readiness/métricas y script de arranque Windows.
3. Agregar pruebas unitarias/MockMvc de autenticación, paginación, errores y aislamiento; ejecutar reactor y contratos; arrancar contra la base PostgreSQL de laboratorio aislada y verificar HTTP real. Registrar evidencia/bitácora y commits semánticos.
4. Publicar contrato OpenAPI de Orders **antes** de implementar su consumidor; implementar persistencia `orders_db`, historial y clave de idempotencia. Pedidos debe llamar REST a Products fuera de una transacción abierta; no persistir pedido si Products falla; limitar reintentos a peticiones seguras y aplicar circuit breaker/timeouts configurables.
5. Probar de extremo a extremo login → catálogo → pedido → historial, roles, idempotencia ante reenvío, caída de Products, correlación en todos los saltos y aislamiento de credenciales para `auth_db`, `products_db`, `orders_db`.
6. Continuar con los cinco mecanismos reproducibles de fallo requeridos. Después, completar cliente React del laboratorio y criterios restantes. Actualizar bitácora, criterios, decisiones y estado con evidencia real; mantener los P0 incompletos como `PENDIENTE`/`EN_PROGRESO`.
7. Antes de abrir/fusionar PR: revisar diff, ejecutar pruebas pertinentes, registrar hash/evidencia y solicitar revisión de contrato al agente afectado cuando se cambie un contrato. Backend es el único integrador de merges.

## Detalles de implementación útiles

- Spring Boot padre: `4.1.2`; Java `25`; módulos Maven en el `pom.xml` raíz. `laboratorio/auth/pom.xml` y configuración/seguridad existente sirven como referencia, pero Products debe verificar JWT solo con la clave pública y **no** depender de Auth en cada petición.
- `compose.yaml` define PostgreSQL de laboratorio en loopback y ya crea `products_db` con rol exclusivo `products_service`; no publicar puertos de microservicios a interfaces externas.
- `.env` y `.secrets/` del worktree existen y están ignorados; no regenerarlos ni mostrarlos. El Compose aislado por worktree usa un nombre derivado de su directorio; confirmar recursos/puertos actuales antes de iniciar o detener contenedores.
- Las entradas recientes de actividad están en `docs/avance/BITACORA.md`; la fuente de verdad de criterios y estado siguen siendo `CRITERIOS.md` y `ESTADO.md`.
