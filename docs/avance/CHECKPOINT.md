# Checkpoint de continuidad

## Pausa — 2026-11-24 23:10 -05:00 — etapa 004, microtarea 3

- Implementada la ruta de reintentos acotados solo para fallos transitorios confirmados antes del envío. Base y máximo son explícitos en configuración; cada intento se persiste y audita antes de esperar. Las decisiones de política denegadas también se registran; migración V8 añade el esquema correspondiente.
- `rustfmt` PASS y `git diff --check` PASS. Compilación, pruebas y aplicación de migraciones NO EJECUTADAS por instrucción del usuario. La microtarea queda implementada en código pero pendiente de validación de ejecución; no afirmar aceptación de etapa.
- Commits de código de esta sesión: `67c60c8` (recuperación), `061c74b` (diagnóstico/telemetría), `e691b53` (métricas laboratorio), `a7d3dd2` (herramientas), `1339028` (avance). El destino autorizado es `main`; subir esta historia y retirar las ramas remotas de trabajo. Siguiente: continuar secuencialmente con la microtarea siguiente de etapa 004.

## Continuación — 2026-11-24 22:13 -05:00 — aprobación y reconciliación 004

- Nuevos `RecoveryApprovalService`, puerto `RecoveryApprovalStore` y `PostgresRecoveryApprovalStore`: grant/revoke auditado, ADMIN actual en DB, scope allowlisted en aplicación, TTL configurable en constructor, consumo/revocación serializados. V7 auditoría distingue sujetos approval/command; schema check incluye approval_id. Sin rutas/servicios ni migración ejecutada.
- Corregido fallo parcial PG-verificado/journal-pendiente: `reconcile_verified_recovery` confirma resultado terminal del mismo permiso y repara solo journal (RUNNING/UNKNOWN→SUCCEEDED). Idempotente si ya Succeeded, sin executor ni liberar dispatch desconocido. `record_verified_recovery` invoca esa reconciliación antes de pedir evidencia nueva.
- Formato/diff PASS. NO compilación/pruebas/SQL/acciones/ML; HEAD `fcf7b82`, sin commit/push. 004 sigue EN_PROGRESO 0% verificado, 003 56% 5/11. Seguir foco004 ordenado por el usuario, sin compilar. Próximos: transporte mTLS, wiring/config/contratos de aprobación y fuentes reales; faltantes en índice004.

## Continuación — 2026-11-24 22:09 -05:00 — verificación persistida 004

- Último código: evidencia opaca `VerifiedRecovery` y método de store `complete_verified_recovery`, con comprobación target/inicio contra acuse real, frescura DB tras locks y antes del commit, evidencia JSONB y auditoría atómicas. Solo RESTART_ACKNOWLEDGED puede pasar a RECOVERY_VERIFIED/liberar reserva; UNKNOWN sigue bloqueado. Journal se actualiza después; fallo parcial requiere reconciliación.
- V7 fuente ampliada y schema check actualizado; NO APLICADA. Proto v1 amplía CommandResult con oneof de inspección/salud/acuse y timestamp, conservando campos anteriores y mTLS. No codec ni transporte aún. No se cambió el monitor de cierre de incidentes.
- Formato/diff PASS; compilación/pruebas/servicios/acciones/ML NO EJECUTADOS. HEAD `fcf7b82`, sin commit/push. Mantener instrucción NO COMPILAR. 004 EN_PROGRESO 0% verificado, 003 56% (5/11 microtareas). Siguiente: transporte autenticado y origen real de señales; ver pendientes en índice004.

## Continuación — 2026-11-24 22:06 -05:00 — persistencia y dispatcher 004

- Añadidos `RecoveryDispatchStore`, `RecoveryCommandDispatcher`, `PostgresRecoveryDispatchStore` y V7 (aprobaciones, reservas y auditoría de recuperación). Dispatcher conecta validador/journal existentes a reserva/auditoría previa y puerto executor; no hay transporte ni ruta de ejecución operativa. V7 registrada/validada en código, NO APLICADA.
- Reserva transaccional con exclusión por target entre procesos, actor activo, aprobación ADMIN persistida con consumo único, política, límites y reloj DB después de locks/auditoría. Ack/unknown retienen reserva. Rechazo definitivo libera aceptación local; timeout posenvío produce incertidumbre. El resultado normalizado/persistido gobierna la respuesta del dispatcher.
- Formato/diff PASS; no compilación, pruebas, servicios, acciones ni ML. HEAD `fcf7b82`; cambios sin commit/push. Mantener prohibición de compilar y foco 004. Aceptación permanece 004 0% verificado, 003 56% y 5/11 microtareas.
- Siguiente: transporte autenticado aislado y ciclo persistido de aprobación/reconciliación; falta auditoría completa de rechazos/modelo/retención. Leer pendientes explícitos en `docs/avance/004/README.md` antes de habilitar cualquier ruta. No dar por completado el P0 por estos módulos sin ejecución.

## Continuación — 2026-11-24 22:00 -05:00 — código 004 sin compilación

- Se mantiene el foco 004 pedido por el usuario y la prohibición de compilar. Añadidos `RetrySchedule` (máximo tres según política, backoff con jitter), clasificación segura de errores de executor y validación de identidad/acción/frescura de respuestas. `RecoveryVerification::check_at` caduca señales sin recibir muestras nuevas.
- Archivos: `features/agents/commands/domain/{retry_schedule,recovery_verification,mod}.rs` y `application/ports/recovery_executor.rs`. `rustfmt` y `git diff --check` PASS; compilación/pruebas NO EJECUTADAS. HEAD permanece `fcf7b82`, sin commit/push ni servicios nuevos.
- Falta implementar auditoría/reserva durable y su integración con el dispatcher antes de cualquier acción; canal autenticado y adapter también pendientes. No cerrar criterios: 004 EN_PROGRESO 0% verificado; 003 conserva 56% y 5/11 microtareas. Índice 004 actualizado. No entrenamiento/evaluación ML.

## Continuación — 2026-11-24 21:58 -05:00 — paso solicitado a 004

- El usuario exige pasar a etapa 004 y prohíbe compilar. Se cambia el foco a código de recuperación/resiliencia; 003 conserva 56% (5/9 P0), 5/11 microtareas, sin cierre ficticio. No ejecutar cargo check/test/run, Maven, builds frontend ni runners que reconstruyen.
- Rama `codex/monorepo-layout-review`, HEAD `fcf7b82`, cambios previos preservados. Último signals `stage003-signals-20261125023602-84f9007e`: FAIL, resultado local fechado 21:41:33 -05. No se completó la ventana de inferencia antes del límite; no se demostró diagnóstico híbrido real ni recuperación.
- Inspección de TSDB guardada detectó rechazo indebido de etiquetas Prometheus `job`/`instance`. Corregido parser conservando identidad del target; fixture real de 81 series, 11 familias y cinco muestras por serie, regresión Rust escrita NO EJECUTADA. Evidencia: `docs/avance/evidencias/etapa-003/real-telemetry-parser-20261125.json`. Nuevos logs distinguen errores de fuente/ensamblado en vez de descartarlos silenciosamente. Solo rustfmt y revisión estática; ninguna compilación.
- Observador guardado: 106 segundos distintos, segmento máximo de 32 consecutivos y huecos reales. Esto no prueba una ventana integrada válida; no se imputaron muestras ni relajaron tiempos. Fuentes/worker/híbrido escritos siguen pendientes de validación conjunta.
- 004: añadido dominio `recovery_verification.rs` para healthcheck + prueba de negocio, continuidad, frescura, target, orden temporal y plazo explícitos. Puerto `RecoveryExecutor` añadido y exportado, basado en comandos firmados existentes; errores tipados y resultado incierto sin repetición ciega. Formato y diff revisados; compilación y pruebas NO EJECUTADAS. Sin canal operativo ni acciones habilitadas; 004 EN_PROGRESO, 0% verificado. Siguiente: conectar orquestación con auditoría persistida, exclusión por servicio y executor autenticado, conservando denegación por defecto.
- No procesos cargo/rustc/AIOps/Java encontrados en la revisión de 21:55. No se arrancaron servicios en este tramo. Inventario WSL actual no comprobado. Sin entrenamiento/evaluación ML ni push. `/status` Codex no disponible.

## Continuación — 2026-11-24 20:20 -05:00

- Meta activa: terminar 11/11 microtareas en `docs/avance/003/README.md`. Verificado 5/11 (001–005); etapa003 56% (5/9 P0). 006 y 008 EN_PROGRESO; no entrenamiento/evaluación ML. El usuario prepara ML de forma independiente cuando sea necesario.
- Rama `codex/monorepo-layout-review`. Commits nuevos: `da046c0` contador real Orders→Products (Maven12 PASS), `558b978` observador Rust rootless (7 pruebas PASS), `dc864da` motor de ventanas y ambos ONNX CPU (suite inteligencia24 PASS tras corregir entorno único y precisión de medias). Sin push de este tramo.
- Ensamblador de muestras y tipos de aplicación nuevos: tests dirigidos6 PASS. Rechaza rolling60/300, ausencia de numerador5xx, fuentes incompatibles, huecos y timestamps no alineados. Fuentes actuales no se convierten automáticamente en entradas1s del modelo. Solo Orders tiene dependencia instrumentada; AIOps Rust no tiene JVM/Hikari.
- Integración real anterior `stage003-signals-20261125010606-bc8a49af` FAIL por acceso Windows al loopback interno rootless. Contenedores estaban healthy internamente; se limpiaron propios recursos. Implementado helper de reenvío local por Unix API RootlessKit con IDs de propiedad y cleanup explícito. Nuevo runner signals activo: comprobar su proceso/resultado vivo antes de repetir. No declarar PASS por arranque interno.
- Pendientes de integrar/validar: cambios del cliente AIOps (skip-link, Escape/foco, tema y spec accesibilidad), queries/cache de dependencia/contenedor, prueba Rust real, runner/helper de red y secretos faltantes. Los archivos nuevos de secretos están ignorados y no se imprimieron; no incluirlos en commits.
- Próximo paso: terminar corrida signals y corregir defectos reales; ejecutar browser con `-IncludeAccessibility` desktop/móvil; conectar fuente temporal y workerCPU, después diagnóstico híbrido009 y aceptación externa010. No confundir prueba ONNX de desarrollo con aceptación ML. Recursos de cada runner deben limpiarse, preservando contenedores previos.
- `/status` Codex no disponible; no se inventa uso. Este checkpoint registra continuidad, no solicitud de pausa ni cierre de meta.

## Continuación — 2026-11-24 18:49:55 -05:00

- El usuario autorizó programar y ejecutar pruebas de integración; confirmó que deben ser en Rust y Java se trata solo como legacy.
- Nuevo test `apps/aiops/server/tests/incident_event_flow.rs` integra servidor Axum real en TCP efímero, REST de tickets y detalle, `IncidentMonitor`, `PostgresIncidentObservationStore`/`PostgresIncidentReader` reales, y WebSocket tipado. Comprueba evento inicial, desconexión, transición resuelta consultada por REST, ticket fresco, reconexión y segundo ciclo de incidente recibido.
- Validación: target compilado (`cargo test --test incident_event_flow --no-run` PASS); test ejecutado contra PostgreSQL 18.7 desechable Compose, V1–V5, `127.0.0.1:55441` — PASS 1/1 (0.26 s); `rustfmt --check` y `git diff --check` PASS. Se eliminaron solo contenedor/volumen/red del proyecto `codex-stage003-rust-it-20261124-1507`; no hay listener 55441. El test usa identidad HTTP y estado de cuenta simulados, por lo que aún no prueba autenticación JWT ni UI React en navegador.
- Estado etapa 003: EN_PROGRESO 44% (4/9 P0). Este test aumenta evidencia integrada del backend pero no cierra el P0 que pide evento y reconexión con React ni los criterios ML; no elevar porcentaje.
- API Rust/Prometheus no se arrancaron ni reiniciaron; no se ejecutó Java, entrenamiento o evaluación ML. No se hizo commit/push. Se preservan todos los cambios staged/unstaged previos.
- Siguiente paso: instrumentar un navegador E2E contra el server Rust aislado, verificar UI React con evento y reconexión/consulta REST, y mantener el criterio pendiente hasta tener autenticación real; continuar luego con señales del modelo que no estén disponibles.

## Continuación — 2026-11-24 15:02:35 -05:00

- El usuario indicó continuar el objetivo previamente pausado y mantuvo el alcance de migración de código; no se entrenó ni evaluó ML.
- Revalidación Git: rama `codex/monorepo-layout-review`, HEAD `dd30e5f`, con cambios staged/unstaged y untracked anteriores; preservados. Solo Vite estaba escuchando en 5173; API Rust y Prometheus no estaban activos. Ningún proceso fue reiniciado.
- Cambio nuevo: `apps/aiops/server/src/features/observability/infrastructure/collector.rs` separa sondeo de snapshot cada 1 s de refresco de históricos/conteos cada 3 s. Motivo: `infra/observabilidad/prometheus/prometheus.yml` tiene scrape de 1 s, pero el collector Rust anterior solo producía snapshot cada 3 s, impidiendo crear una ventana de 30 muestras consecutivas a 1 s.
- `cargo check --manifest-path apps/aiops/server/Cargo.toml --locked --offline` PASS. Pruebas y runtime NO EJECUTADOS por instrucción operativa. No está demostrado que 11 consultas Prometheus completen dentro de cada segundo; `MissedTickBehavior::Skip` omite ticks si hay retraso.
- La lectura del catálogo Java confirmó que administración de usuarios ya existe en Rust; no debe contarse como brecha. Servicios React también ya contiene el grafo `@xyflow/react`. El avance 003 permanece EN_PROGRESO 44% (4/9 P0): faltan al menos señales completas reales para 14 features (Hikari, dependencia y contenedor ausentes/no verificadas), diagnóstico híbrido runtime, evaluación independiente elegible y evento + reconexión E2E React↔Rust.
- Artefacto ONNX existente sigue `development_only_synthetic`, `acceptance_eligible=false`; no activarlo ni imputar métricas. No hay nuevo criterio verificable, commit ni push.
- Siguiente acción: inspeccionar fuentes concretas disponibles de Hikari y Resilience4j y su scrape; tratar `container_running_ratio_min` como desconocido hasta contar con un canal seguro autorizado. No declarar la etapa completa ni aumentar porcentaje sin evidencia P0.

## Pausa solicitada — 2026-11-24 13:02:57 -05:00

- Objetivo: completar etapa 003 y migrar el código AIOps Java a Rust. Estado actual: 003 EN_PROGRESO 44% (4/9 P0 verificados). La migración Java→Rust es incompleta y no tiene paridad integral comprobada. El usuario pidió parar; reanudar solo por su instrucción.
- Worktree principal `C:\Users\jeffe\Downloads\app-personal-distribuidas`, rama `codex/monorepo-layout-review`, HEAD `dd30e5f`. Hay cambios staged, unstaged y archivos sin seguimiento preexistentes y de esta sesión, en Rust, React, ML y documentación. Preservarlos y revisar autoría/diff. No se creó commit ni se hizo push en este tramo.
- Cambios de esta sesión: integración parcial Rust de incidentes y WebSocket, catálogo de ambos ONNX sintéticos, agregación de 30 muestras por servicio, migraciones/Flyway, esquema y retención, colector y exportador Prometheus; React actualiza incidentes y notificaciones al reconectar. La predicción operativa sigue `UNKNOWN`: faltan fuentes reales compatibles para Hikari, fallos de dependencias y contenedores, y conectar las 14 señales.
- Validación registrada: últimos `cargo check --locked --offline` y `npm run build` PASS; build React con advertencia previa `react-compiler-runtime`. Los cambios recientes de PostgreSQL, WebSocket, agregación y telemetría no tienen verificación runtime ni pruebas ejecutadas. El artefacto seleccionado es sintético de desarrollo, `acceptance_eligible=false`; evaluación externa previa no cumple metas o quedó `NO_EVALUABLE_FOLDS`. No se entrenó ni evaluó el modelo en este tramo.
- Corrección de evidencia CPU: la entrada de las 13:01:44 que afirmaba que el divisor anterior era siempre 1 es incorrecta para Windows. Al revisar `sysinfo` 0.35.2, `refresh_processes_specifics` llama `self.cpus.len()` y esa llamada inicializa la lista. La carga explícita agregada permanece, pero no se ha medido un defecto previo de escala ni el valor corregido en runtime.
- Estado vivo: API Rust anterior PID 8084 en 127.0.0.1:8080, Prometheus PID 12780 en 9090 y Vite PID 5480 en 5173. Puertos 55441 y 18081 sin listener observado. Los procesos existentes no se reiniciaron para cargar el código reciente.
- Próximo paso al reanudar: inspeccionar Git y servicios nuevamente; completar el proveedor de señales de 30 s con fuentes reales, conectar inferencia de desarrollo conforme al manifiesto y completar diagnóstico híbrido. La aceptación aún requiere evidencia independiente elegible y recorrido integrado React↔Rust con eventos y reconexión. Conservar Java y no activar recuperación sin paridad y criterios cumplidos.
- Uso Codex: `/status` no está disponible en esta sesión. `get_goal` reportó 1 967 820 tokens y 5 633 segundos, sin presupuesto configurado; es lectura de la herramienta, no sustituto de `/status`.

## Revalidación — 2026-11-24 13:02:13 -05:00

- Las muestras de la ventana ONNX Rust incluyen `service_id`; la agregación rechaza ventanas con identidad vacía o servicios mezclados. `cargo check --locked --offline` PASS; inferencia y pruebas NO EJECUTADAS. Faltan las fuentes reales y su conexión al runtime. 003 sigue 44% (4/9 P0), Java→Rust sin paridad integral.

## Revalidación — 2026-11-24 13:01:44 -05:00

- El exportador Rust carga la lista de CPU antes de normalizar el uso del proceso y omite la métrica si no se obtiene la cantidad de CPU. Antes `System::new()` no cargaba esa lista y se usaba 1 como divisor. `cargo check --locked --offline` PASS; medición runtime NO EJECUTADA. 003 sigue 44% (4/9 P0), Java→Rust sin paridad integral.

## Revalidación — 2026-11-24 13:00:50 -05:00

- La comprobación del índice parcial Rust exige que pertenezca a `ops_incidents`, que su única clave sea `fingerprint` y que esté válido y listo. El predicado exacto permanece pendiente de comprobación. `cargo check --locked --offline` PASS; PostgreSQL NO EJECUTADO. 003 sigue 44% y Java→Rust sin paridad integral.

## Revalidación — 2026-11-24 13:00:27 -05:00

- Al iniciar, Rust comprueba existencia y tipos de columnas usadas por auth e incidentes y presencia de un índice parcial único válido para huellas activas. Esta validación es parcial: no comprueba todas las restricciones ni el predicado exacto. `cargo check --locked --offline` PASS; arranque PostgreSQL NO EJECUTADO. 003 sigue 44% (4/9 P0); Java→Rust sin paridad integral.

## Revalidación — 2026-11-24 13:00:00 -05:00

- La lectura del detalle de incidentes Rust usa una transacción PostgreSQL `REPEATABLE READ` para estado, cronología y dependencias. Si falla la consulta de dependencias, el detalle devuelve indisponibilidad en lugar de un resultado parcial. `cargo check --locked --offline` PASS; runtime PostgreSQL NO EJECUTADO. 003 sigue 44% (4/9 P0); Java→Rust sin paridad integral.

## Revalidación — 2026-11-24 12:59:35 -05:00

- El cliente valida que los identificadores WebSocket sean cadenas UUID y que evento y payload sean objetos, conforme al esquema v1. `npm run build` PASS con advertencia preexistente; pruebas NO EJECUTADAS. 003 sigue 44% (4/9 P0); Java→Rust sin paridad integral.

## Revalidación — 2026-11-24 12:59:13 -05:00

- Los conteos de incidentes PostgreSQL se actualizan en un ciclo independiente de la captura Prometheus. Al fallar o agotar el timeout quedan desconocidos. `cargo check --locked --offline` PASS; verificación runtime y detección t1 NO EJECUTADAS. Etapa 003 sigue 44% (4/9 P0), migración Java→Rust sin paridad integral.

## Revalidación — 2026-11-24 12:58:48 -05:00

- El colector Rust actualiza métricas instantáneas e históricos en tareas concurrentes con límites independientes. Las consultas de históricos ya no retrasan la publicación de cada captura para el monitor. `cargo check --locked --offline` PASS; detección y rendimiento en runtime NO MEDIDOS. Etapa 003 continúa 44% (4/9 P0); Java→Rust sin paridad integral.

## Revalidación — 2026-11-24 12:57:49 -05:00

- Rust clasifica como UNKNOWN una lectura con scrape exitoso pero sin p95 o tasa 5xx, salvo que otra señal confirme degradación. Así no resuelve un incidente solo por ausencia de datos. `cargo check --locked --offline` PASS; prueba runtime NO EJECUTADA. Etapa 003 sigue 44% (4/9 P0) y Java→Rust sin paridad integral.

## Revalidación — 2026-11-24 12:57:20 -05:00

- Las páginas de incidentes y notificaciones Rust leen conteos y filas en una transacción PostgreSQL `REPEATABLE READ` de solo lectura, con desempate por ID. `cargo check --locked --offline` PASS; verificación de concurrencia en PostgreSQL NO EJECUTADA. 003 sigue 44% (4/9 P0) y Java→Rust sin paridad integral.

## Revalidación — 2026-11-24 12:56:49 -05:00

- El cliente conserva el backoff cuando un WebSocket abre y se cierra repetidamente. Reinicia el contador tras 10 segundos de conexión estable y cierra la instancia que produjo el error. `npm run build` PASS con advertencia preexistente; pruebas y navegador NO EJECUTADOS. Etapa 003 sigue 44% (4/9 P0); Java→Rust sin paridad integral.

## Revalidación — 2026-11-24 12:56:29 -05:00

- El panel Inicio React solicita el resumen ante cada evento, incluso transiciones del mismo incidente. `npm run build` PASS con la advertencia previa de `react-compiler-runtime`; pruebas y E2E NO EJECUTADOS. Etapa 003 sigue 44% (4/9 P0); Java→Rust no tiene paridad integral verificada.

## Revalidación — 2026-11-24 12:56:09 -05:00

- El colector Rust conserva el estado de scrape si falla una consulta de métrica secundaria. Ante fallo de consulta de 5xx o p95 no presenta el servicio como saludable y mantiene desconocidos los valores correspondientes. `cargo check --locked --offline` PASS; prueba runtime NO EJECUTADA. 003 continúa 44% (4/9 P0); migración Java→Rust sin paridad integral.

## Revalidación — 2026-11-24 12:55:39 -05:00

- El arranque Rust usa una sola transacción y bloqueo transaccional para importar Flyway y aplicar las migraciones pendientes. La cancelación o fallo revierte el conjunto y libera el bloqueo. `cargo check --locked --offline` PASS; prueba PostgreSQL NO EJECUTADA. 003 sigue 44% (4/9 P0); migración Java→Rust sin paridad integral comprobada.

## Revalidación — 2026-11-24 12:55:06 -05:00

- Rust agrega ventanas de 30 muestras consecutivas de 1 s en las 14 columnas del modelo existente y rechaza datos faltantes, no finitos o fuera de rango. Los adaptadores ONNX aceptan esta ventana en modo desarrollo. `cargo check --locked --offline` PASS; no se ejecutaron inferencia ni pruebas. Las fuentes reales de algunas señales y el cableado operativo siguen pendientes. Etapa 003 44% (4/9 P0); migración Java→Rust incompleta.

## Revalidación — 2026-11-24 12:54:06 -05:00

- Incidentes, detalle y notificaciones React vuelven a consultar REST al cambiar el estado de conexión WebSocket y al recibir cada evento. Esto cubre la recuperación de eventos ocurridos durante la desconexión y transiciones sucesivas del mismo incidente. `npm run build` PASS (174 módulos, advertencia previa `react-compiler-runtime`); navegador E2E NO EJECUTADO. 003 sigue 44% (4/9 P0); Java→Rust sin paridad integral.

## Revalidación — 2026-11-24 12:53:38 -05:00

- El store Rust ignora observaciones con hora anterior o igual a la última observación de la misma huella, bajo el bloqueo transaccional. Esto protege estados y ciclos frente a entregas fuera de orden. `cargo check --locked --offline` PASS; verificación PostgreSQL NO EJECUTADA. 003 conserva 44% (4/9 P0) y la migración Java→Rust sigue sin paridad integral.

## Revalidación — 2026-11-24 12:53:17 -05:00

- El colector Rust conserva la captura instantánea si una consulta de históricos Prometheus falla. La serie afectada queda vacía y el fallo se registra. `cargo check --locked --offline` PASS; verificación runtime NO EJECUTADA. 003 sigue en 44% (4/9 P0) y la migración completa Java→Rust permanece sin comprobar.

## Revalidación — 2026-11-24 12:52:54 -05:00

- WebSocket Rust comprueba cuenta activa al consumir el ticket, antes de enviar cada evento y cada 15 s mientras permanece conectado. Rechaza o cierra cuando la cuenta está inactiva o la consulta falla. `cargo check --locked --offline` PASS. Verificación de revocación y caída de PostgreSQL en runtime NO EJECUTADA. Etapa 003 sigue en 44% (4/9 P0), sin paridad completa Java→Rust.

## Revalidación — 2026-11-24 12:52:28 -05:00

- WebSocket Rust ahora se suscribe al canal antes de completar el handshake, para conservar eventos que ocurran durante la conexión. `cargo check --locked --offline` PASS. Entrega y reconexión en navegador NO EJECUTADAS. Etapa 003 sigue en 44% (4/9 P0), migración Java→Rust incompleta.
- Pendiente de seguridad observado en revisión: el ticket valida usuario al emitirse, pero el socket abierto no comprueba desactivación posterior. Implementar y verificar cierre por revocación y fallo de PostgreSQL.

## Revalidación — 2026-11-24 12:52:00 -05:00

- El colector Rust invalida métricas instantáneas y conteos de una captura vencida y limpia los valores de cada nodo sin scrape reciente. Los históricos conservan sus timestamps. Si falta un servicio en el agregado, sus métricas instantáneas se muestran desconocidas. `cargo check --locked --offline` PASS; pruebas NO EJECUTADAS. 003 sigue 44% (4/9 P0) y Java→Rust sin paridad integral comprobada.

## Revalidación — 2026-11-24 12:50:55 -05:00

- Prometheus local respondió a consultas instantáneas: `up` de Auth, Products y Orders fue 0 para los tres jobs. No devolvió series Hikari, Resilience4j ni de contenedores en esas consultas. La ausencia observada no determina si esas métricas aparecen cuando los servicios están activos.
- El generador `apps/ml/src/train_synthetic.py` calcula las 14 columnas sobre 30 muestras de un segundo, incluyendo Hikari, fallo de dependencia y estado de contenedor. Falta observar fuentes reales con semántica compatible antes de construir la entrada de inferencia. La etapa 003 sigue 44% (4/9 P0); Java→Rust sigue sin paridad integral comprobada.

## Revalidación — 2026-11-24 12:50:30 -05:00

- El ledger Rust rechaza ahora historiales con versiones faltantes antes de aplicar migraciones. `cargo check --locked --offline --manifest-path apps/aiops/server/Cargo.toml` PASS. Prueba contra PostgreSQL NO EJECUTADA en esta continuación.
- Etapa 003 sigue en 44% (4/9 P0 verificados). La migración Java→Rust continúa incompleta y sin paridad integral comprobada. Siguiente acción: integrar las señales de 30 s, verificar el historial Flyway y el recorrido de notificaciones en entorno aislado.

## Revalidación — 2026-11-24 12:48:02 -05:00

- Alcance vigente: migración de código AIOps a Rust. La etapa 003 sigue EN_PROGRESO al 44% (4/9 P0 verificados).
- Rust ya conecta los conteos de incidentes de PostgreSQL al resumen, conserva capturas Prometheus con puntos `NaN`, usa el tiempo del scrape por servicio y convierte los históricos de latencia a milisegundos. Importa el historial Flyway compatible y programa las purgas de operaciones a 90 días y auditoría a 365 días.
- El detalle de incidentes cruza dependencias `CALLS` y cronología registrada dentro de 30 s. Devuelve un posible origen cuando hay una primera anomalía inequívoca. La evidencia se calcula al consultar y la confianza queda sin asignar.
- Los dos ONNX sintéticos existentes disponen de adaptador Rust CPU. El catálogo comprueba checksum, manifiesto y esquema del runtime antes de informar `DEVELOPMENT_ONLY`. La predicción operativa conserva `UNKNOWN` con la hora de la telemetría. La entrada compatible de 14 señales reales aún está pendiente.
- `cargo check --locked --offline --manifest-path apps/aiops/server/Cargo.toml` PASS. Pruebas de runtime, entrenamiento y evaluación ML NO EJECUTADO en esta pasada. Los servicios existentes se conservaron y la base Flyway de etapa 001 fue consultada en solo lectura. Su V1 histórico tiene otro nombre y requiere una ruta de migración específica.
- Migración total Java→Rust sin verificar. Próximo trabajo de código: completar el proveedor de señales reales de 30 s. Para cerrar 003 también falta evidencia ML independiente y comprobar las cinco vistas y la entrega/reconexión WebSocket con React y Rust.

## Revalidación — 2026-11-24 12:37:09 -05:00

- Instrucción vigente del usuario: continuar migración a nivel de código; no volver a iniciar entrenamiento. No se inició entrenamiento ni evaluación ML en esta continuación.
- Se corrigió la serialización de timestamps del store de incidentes PostgreSQL Rust (`String` → texto → `timestamptz`). Prueba integrada en PostgreSQL temporal V1–V5: inserción, deduplicación concurrente, resolución y nuevo ciclo PASS (1/1). Suite Rust PASS (83 aprobadas, 1 ignorada); formato del archivo tocado y `git diff --check` PASS.
- Recursos temporales de PostgreSQL y runtime de prueba eliminados. Puertos 55441/18081 libres; listeners originales 8080/9090/5173 preservados.
- Etapa 003 sigue EN_PROGRESO 44% (4/9 P0); no se cuenta un criterio nuevo hasta completar el E2E React↔Rust con evento/reconexión. Evaluación ML previa NO_EVALUABLE_FOLDS; el ONNX suministrado/local revisado es desarrollo sintético inelegible, así que no hay aceptación ML.
- AIOps Java **no está migrado completamente**. Siguen 116 fuentes Java frente a 78 Rust y no existe prueba de paridad funcional total. Mantener Java hasta completar reemplazo y comparar contratos/capacidades.
- Próximo trabajo: inspeccionar y migrar las capacidades restantes de etapa 003 en Rust usando el modelo existente solo donde su esquema/procedencia lo permitan; priorizar recorrido integrado de notificaciones y diagnóstico híbrido. Luego verificar la lista de funciones/rutas Java y paridad Rust. No habilitar recuperación ni retirar Java mientras falten P0/evidencia.

## Revalidación — 2026-11-24 12:21:02 -05:00

- Nueva prueba de red Rust PASS: `IncidentMonitor` → publisher → socket, evento JSON tipado, desconexión y reconexión manual con ticket fresco; prueba dirigida 1/1 y suite Rust 83/83. No simula React ni persistencia Postgres; el E2E completo cliente/backend sigue pendiente.
- La verificación aislada previa de V5 continúa PASS en PostgreSQL Compose desechable; proyecto y volumen temporales eliminados. Servicios originales 8080/9090/5173 permanecen intactos.
- Etapa 003 conserva EN_PROGRESO 44% (4/9 P0). La evaluación ML externa sigue sin aceptación y AIOps Java no se ha migrado completamente a Rust.

## Revalidación — 2026-11-24 12:17:31 -05:00

- La migración Rust V5 se aplicó mediante el arranque de AIOps en una base temporal aislada de Compose (`127.0.0.1:55441`); ledger V1–V5 y `/actuator/health` HTTP 200. Prueba transaccional PASS: rechaza dos incidentes activos con la misma huella y permite otro ciclo tras resolver el primero; `ROLLBACK` dejó la base sin filas de prueba.
- Se apagó el runtime temporal y se retiró solo el proyecto/volumen de prueba; 55441 y 18081 quedaron libres. API/Prometheus/Vite existentes en 8080/9090/5173 permanecen activos y sin reinicio.
- V5 está verificada en PostgreSQL desechable, pero falta probar concurrencia del store Rust y entrega/reconexión WebSocket E2E. La etapa 003 sigue en 44% (4/9 P0); el cambio no cierra por sí solo el criterio de notificaciones.

## Revalidación — 2026-11-24 12:13:43 -05:00

- Se corrigió el ciclo de incidentes recurrentes en Rust: V5 deja único el `fingerprint` solo entre incidentes activos; `observe` y `resolve` se serializan por servicio. `cargo test` PASS (82/82), validación de contratos PASS (6) y formato de los archivos tocados PASS.
- V5 aún no se aplicó a PostgreSQL; no se probó la restricción parcial en DB, concurrencia ni recepción/reconexión E2E. Se preservaron los listeners existentes en 8080, 9090 y 5173; no se reinició el AIOps vivo. 003 permanece 44% (4/9 P0).
- Manifiesto de OpenRCA run4 ya local: SHA-256 `314c1e5ed487d21be6a2b1e5dcb0916543c83de2c550adfed73aa829e79f2073`; confirma `NO_EVALUABLE_FOLDS`, sin métricas ni ONNX. El hash del extractor de features en ese run difiere del actual por la corrección posterior; run7 se mantiene interrumpido, sin evaluación terminal.
- Migración completa Java→Rust: **no**. Permanecen 116 fuentes AIOps Java y 78 Rust, sin paridad total verificada. Mantener Java, ONNX inelegibles y recuperación desactivada.

## Revalidación — 2026-11-24 12:06:58 -05:00

- El usuario indicó que ya había dejado el modelo entrenado. Se detuvo el run innecesario `openrca2-581eba39-run7` tras 150/455 casos: `colab stop -s ml` confirmó `Session terminated`; `colab sessions` confirmó que no quedan sesiones activas. El run no descargó manifiesto ni métricas y no cuenta como evaluación.
- Modelo local inspeccionado: `apps/ml/runs/colab/20261115T195118Z/manifest.json` y sus dos ONNX son de desarrollo sintético, inelegibles para aceptación. La evidencia híbrida `docs/avance/evidencias/etapa-003/ml-hybrid-20261122T192131Z.json` incumple los umbrales P0. Revisar el artefacto concreto entregado por el usuario y su manifiesto/schema/hashes antes de usarlo; no repetir entrenamiento sin necesidad.
- Etapa 003 sigue EN_PROGRESO 44% (4/9 P0). AIOps Java permanece: no existe evidencia de paridad completa con Rust. Mantener ONNX inelegibles, Java instalado y recuperación desactivada.

## Revalidación — 2026-11-24 11:41 -05:00

- Smoke del nuevo endpoint: instancia Rust temporal en `127.0.0.1:8081` ejecutada contra PostgreSQL AIOps local sano; `/actuator/health` devolvió HTTP 200, `{"status":"UP"}` y devolvió sin cambios el `X-Correlation-Id` solicitado. Se apagó solo la instancia temporal; puerto 8081 quedó libre. Runtime original 8080 y Prometheus 9090 siguen activos, `/actuator/prometheus` original continúa en 200. El servidor viejo en 8080 sigue dando 404 para health porque no se reinició.
- Queda por ensayar 503 con fallo de DB aislado. Este smoke no cierra criterio 003 ni altera el 44% (4/9 P0). Los 82 tests Rust y los seis contratos pasaron según la revalidación inmediatamente anterior. `cargo fmt --check` global sigue fallando por formato de varios archivos Rust WIP, aunque `server.rs` individual pasa.
- Migración Java→Rust incompleta: módulo Java persiste y no existe paridad total verificada. Evaluación ML `NO_EVALUABLE_FOLDS`; WebSocket evento/reconexión y diagnóstico híbrido siguen pendientes. Mantener Java, modelos inelegibles y recuperación desactivada.

## Revalidación y avance — 2026-11-24 11:35 -05:00

- Objetivo: continuar etapa 003 en Rust y confirmar paridad frente a AIOps Java. Etapa 003 sigue EN_PROGRESO 44% (4/9 P0); evaluación ML previa `NO_EVALUABLE_FOLDS`, sin artefactos aceptables.
- Git: worktree principal, rama `codex/monorepo-layout-review`, HEAD `a4d822b`. Había cambios staged y unstaged en múltiples áreas antes del trabajo; se preservaron. Cambios de esta sesión sin commit: `apps/aiops/server/Cargo.toml`, `Cargo.lock`, `src/runtime/server.rs`, corrección de import de test en `src/features/intelligence/infrastructure/development_catalog.rs` y esta documentación.
- Salud: se implementó la ruta OpenAPI existente `/actuator/health` en Rust con `SELECT 1`, respuesta UP y error 503 correlacionado. Cargo test compila el código. El runtime que ya estaba activo en `127.0.0.1:8080` es anterior al cambio: la verificación en vivo sigue dando 404; Prometheus `/actuator/prometheus` da 200 y `aiops-app` se observó UP. No se detuvo ni reinició el proceso existente.
- Comandos: `cargo test --manifest-path apps/aiops/server/Cargo.toml` PASS (82/82 unitarias, 0 fallos); primer intento falló por feature TLS omitida de ort-sys y luego se corrigió con `tls-rustls`; también se corrigieron pool movido e import faltante. `tooling/scripts/Validate-Contracts.ps1` PASS (seis contratos); `rustfmt --edition 2024 --check apps/aiops/server/src/runtime/server.rs` PASS; `git diff --check` PASS. `cargo fmt --check` global FAIL por formato pendiente en los otros archivos Rust WIP, conservados sin reformatear.
- Paridad: AIOps Java sigue presente (`apps/aiops/app/pom.xml`, 116 fuentes Java); hay 78 fuentes Rust. No hay porcentaje de migración ni evidencia de paridad completa. No declarar migración completa ni retirar Java.
- Siguientes pasos: cuando sea seguro reiniciar el runtime, validar health 200/503 en vivo y correlación; completar evento/reconexión WebSocket E2E y diagnóstico híbrido. Resolver evaluación ML externa no evaluable con evidencia por sistema antes de aceptación; mantener modelos inelegibles y recuperación desactivada.

## Checkpoint 003 — continuidad desde etapa 23/11; revalidado 24/11

- Fecha/hora real de revalidación: 2026-11-24 11:27:31 -05:00 (2026-11-24 16:27:31 UTC). Este checkpoint continúa el estado de etapa 003 registrado el 23/11; la revalidación se hizo hoy y no se atribuyen cambios de hoy a la fecha anterior.
- Objetivo: continuar etapa 003 en Rust, completando primero observabilidad/diagnóstico con evidencia real. El modelo de diagnóstico indicado por el usuario es un artefacto sintético de desarrollo; debe seguir `DEVELOPMENT_ONLY`, `acceptance_eligible=false` y sin decisiones ni acciones automáticas.
- Estado medible: etapa 003 EN_PROGRESO 44% (4/9 P0), sin nuevo P0 verificado en este trabajo. No declarar etapa finalizada. Los P0 de calidad ML siguen sujetos a evaluación independiente y umbrales reales.
- Revalidación Git: worktree `C:\Users\jeffe\Downloads\app-personal-distribuidas`, rama `codex/monorepo-layout-review`, HEAD `a4d822bd2086e7189ab23ebe673c91d1ff3ac30a` (`feat: expose Rust AIOps Prometheus metrics`). No se creó commit ni se hizo push. Hay cambios staged y unstaged compartidos en el worktree; revisar cada diff antes de stage/commit y no asumir que pertenecen a este trabajo.
- Cambios Rust de este trabajo, sin compilar: dependencia `ort = 2.0.0-rc.15`; bundle bajo `apps/aiops/server/models/development-only/`; catálogo valida manifiesto, `acceptance_eligible=false`, esquema ordenado y SHA-256 fijado `613e3a6c587fea6bd7fee099e3e025e84454e051e60549d6fbf7a341b403e347`; adapter ONNX valida los nombres/tipos/formas de entrada/salida y acepta solo `DiagnosisFeatureInput`; la validación rechaza features faltantes o inválidas. El registry valida el ONNX al iniciar y descarta la sesión, conserva solo metadata de desarrollo. No se ejecuta inferencia en el servidor ni se habilitan acciones.
- Verificación: inspección del checkpoint y código mediante `rg`; `git branch --show-current` devolvió `codex/monorepo-layout-review`; `git rev-parse HEAD` devolvió el hash anterior; `git status --short` mostró cambios WIP en múltiples áreas, incluidos los archivos Rust anteriores; revisión de procesos con `Get-Process` encontró `cargo`, `aiops-server`, `Docker Desktop`, `docker-agent` y `java` activos. No se verificó el propósito de esos procesos. No se ejecutaron `cargo check`, compilación, pruebas, entrenamiento ni evaluación en esta sesión.
- Bloqueo concreto para inferencia operativa: el collector existente no proporciona las 14 features del modelo con semántica y ventana de 30 s compatibles. Falta fuente fiable para Hikari, fallos de dependencias y mínimo de contenedores; varias series actuales son latest o ventana de 5 min. No imputar ni inferir estas señales a partir de otras métricas.
- Siguiente acción: definir/adquirir las métricas y agregados faltantes para ventana 30 s con contratos observables; luego conectar el proveedor al guard de features y al adapter de inferencia en modo solo diagnóstico. Después ejecutar compilación y pruebas pertinentes, corregir fallos, actualizar evidencia y criterios; no borrar AIOps Java hasta verificar paridad Rust. Mantener Spring Boot del laboratorio.
- Uso Codex consultado mediante herramienta de límites de uso de Codex: ventana primaria 100% usada (5 h), secundaria 77% usada (7 días); créditos disponibles. No hay comando `/status` expuesto en esta sesión, por lo que no se registran tokens usados inventados.

Leer al iniciar una sesión después de `docs/requerimientos.md` y todas las etapas `docs/etapas_aiops/001_...` a `006_...`. Revalidar rama, archivos y procesos; este checkpoint orienta y no sustituye evidencia actual.

## Revalidación vigente — 2026-11-24 10:39:16 -05:00

Este bloque prevalece sobre los apuntes históricos de sesiones anteriores que aparecen más abajo.

- Worktree principal `C:\Users\jeffe\Downloads\app-personal-distribuidas`, rama `codex/monorepo-layout-review`, HEAD `a4d822b`; `origin/main` sigue en `9cd392a` y la rama local está 7 commits adelante. Durante esta organización apareció el commit compartido `a4d822b feat: expose Rust AIOps Prometheus metrics`; no fue creado ni verificado en esta tarea.
- Instrucción vigente del usuario: no implementar la migración Java → Rust en esta petición. Se revisó el historial y se ordenó el proyecto ML. Etapa 003 permanece EN_PROGRESO 44% (4/9 P0); no existe porcentaje medible de migración.
- OpenRCA `openrca2-581eba39-run4` procesó 455/455 casos, pero concluyó `NO_EVALUABLE_FOLDS`, sistemas evaluados `[]`, sin métricas ni ONNX y `acceptance_eligible=false`; el manifiesto sigue remoto y no descargado. No declarar aceptación ni cambiar umbrales. Ver `README.md` y `docs/avance/{CRITERIOS.md,BITACORA.md}`.
- Estructura ML en curso: fuente/pipeline/validadores bajo `apps/ml/src/`, pruebas bajo `apps/ml/tests/`, shell heredado bajo `apps/ml/scripts/`; manifiestos y documentación en raíz `apps/ml/`. El orquestador mantenido está en `tooling/scripts/ml/colab_openrca2.py`. Temporales generales quedan en `apps/ml/runs/temp/`; salida/checkpoints por run en `apps/ml/runs/colab-orchestrator/<run_id>/`. Ambas rutas están ignoradas por Git.
- Índice normativo y especificación Rust se movieron a `docs/requerimientos.md` y `docs/rust.md`. El índice enlaza las seis etapas con rutas relativas a `docs/`; `AGENTS.md`, el checkpoint y el documento Rust apuntan a las nuevas ubicaciones.
- Verificación de la organización: `python -B tooling/scripts/ml/colab_openrca2.py --help` — PASS; búsqueda `rg` usada para localizar referencias. No se ejecutaron suites ni entrenamiento. La raíz del modelo ya no tiene scripts sueltos; los nombres y salidas del pipeline se están actualizando para la nueva estructura.
- El commit `a4d822b` y los documentos que lo acompañan reportan scrape Prometheus HTTP 200/UP, `cargo test` 74/74, formato, seis contratos y `promtool check config` PASS. Esta tarea no repitió esos comandos. Mantener AIOps Java y no afirmar paridad total.
- Próxima acción: terminar y verificar rutas de fuentes, tests, shell runner y utilidades; guardar la reorganización. No continuar la migración Rust por iniciativa propia; retomarla solo con nueva instrucción del usuario.

## Revalidación histórica — 2026-11-23 22:31 -05:00

Este bloque prevalece sobre los apuntes históricos de sesiones anteriores que aparecen más abajo.

- Worktree principal: `C:\Users\jeffe\Downloads\app-personal-distribuidas`, rama `codex/monorepo-layout-review`, HEAD `19c9db3`. Los siete commits de esta rama ya están publicados en `origin/main`; el push fast-forward `4904b4e..19c9db3` fue aceptado. Tres archivos nuevos de adaptadores Rust aparecieron después de los commits y quedan sin commit para revisar cuando el cambio concurrente esté completo.
- Etapa 003 sigue EN_PROGRESO 44% (4/9 P0). Métricas RCAEval vigentes siguen bajo metas; ninguna evidencia permite activar modelos.
- Primer intento integral OpenRCA CPU Standard procesó 455/455 casos en aproximadamente 25 minutos: 274 casos con ventanas, 273 para predicción, 238 para diagnóstico, 201843 filas diagnóstico, 182966 predicción, 0 omitidos y 30 exclusiones diagnósticas. Falló antes de métricas/ONNX con `no leave-one-system-out fold had sufficient training/evaluation classes`; logs locales ignorados en `apps/ml/runs/colab/openrca2-581eba39-run2/attempt1.ipynb`. No es una evaluación válida ni cumple aceptación.
- `apps/ml/evaluate_openrca2.py` ahora evalúa folds de diagnóstico/predicción de forma independiente, reporta conteos/clases por sistema y guarda manifiesto de cobertura si no hay folds válidos. Regresiones: 14/14 PASS; el validador OpenRCA compila, pero aún no se ejecutó con un manifiesto ONNX real.
- La sesión Colab `ml` usa CPU Standard y quedó IDLE después de subir el evaluador corregido; la siguiente corrida `openrca2-581eba39-run3` aún no se ha iniciado. No hay métricas OpenRCA finales ni artefactos nuevos descargados.
- Siguiente acción: revisar los tres archivos Rust aún no comprometidos y verificar con Cargo cuando esté disponible. La próxima evaluación OpenRCA sigue sin iniciarse; mantener umbrales/modelos inelegibles y no afirmar métricas nuevas.

## Estado actual

- Objetivo activo: completar primero los P0 pendientes de etapa 003 — Observabilidad, incidentes, diagnóstico y predicción; después iniciar la integración del plano de ejecución Rust solicitada en `rust.md`.
- Rama/worktree de continuidad: worktree principal `C:\Users\jeffe\Downloads\app-personal-distribuidas`, `main` en `4904b4e`; etapa 003 está integrada mediante PR #10 y checkpoint previo mediante PR #11. Worktree local de etapa `C:\Users\jeffe\Downloads\app-personal-distribuidas-stage003`, rama `feat/etapa-003-observabilidad`, HEAD `291ff1c`, conservado para continuación puntual. GitHub remoto tiene solo `main`. Frontend integrado por commits `7b35548`, `f229377`, `0b4244b`; E2E/docs `a17b167`, `76faa32`, `8670f9b`; pipeline OpenRCA `68ced5b`; harness móvil `53299d1`; contrato multiagente `7783138`.
- Estado: etapa 002 VERIFICADO 100% (6/6); etapa 003 EN_PROGRESO 44% (4/9 P0 verificados). La evaluación ML independiente ya se ejecutó pero queda BLOQUEADA: los tres umbrales fallaron. No declarar etapa cerrada ni habilitar decisiones con estos ONNX.
- Evidencia ML vigente: RCAEval, revisión `8b6c06a7a15bcecdbf70b611a13b789c5925dc17`; RE1-OB 125 casos + 5.040 filas sintéticas para entrenamiento, RE2-OB 90 casos/23.814 ventanas/87 incidentes para holdout. Colab CLI cuenta estándar, CPU Standard, ejecución final `20261122T192131Z`, duración observada 113,285 s. Resultados y checksums en `docs/avance/evidencias/etapa-003/ml-hybrid-20261122T192131Z.json` y `ml-hybrid-20261122T192131Z-validation.json`; modelos/cuaderno descargados localmente bajo `ml-runs/colab/20261122T192131Z/` (ignorado por Git). Diagnóstico macro estricto 0,1713238 (clases soportadas 0,2055886); recall de fallos 0,8417157; predicción F1 0,0503817. HTTP 5xx no tiene clase etiquetada en RE2-OB. Ambos ONNX pasan hash/checker e inferencia ONNX Runtime CPU; cobertura de clases incompleta y `acceptance_eligible=false`.
- Nuevo pipeline OpenRCA 2.0: `ml/openrca2_features.py` crea features únicamente desde 4 parquet de telemetría con spans Server, 5xx real, duración ns→s, CPU `k8s.pod.cpu_limit_utilization`, ventanas 30 s/stride 5 s; `ml/evaluate_openrca2.py` une etiquetas `required` después y evalúa leave-one-system-out con sistemas enteros retenidos. Sonda real del caso HTTP seleccionado: 802 ventanas normales/622 anormales; max ratio 5xx 0 antes y 0,98989899 durante. Evidencia exploratoria `docs/avance/evidencias/etapa-003/openrca2-feature-probe.json`, sin datos brutos. `test_openrca2_features`, `test_evaluate_openrca2` y `test_train_hybrid`: 12/12 PASS; `compileall` PASS. Estos features aún no son compatibles con el schema de inferencia Java.
- Limitaciones ML por resolver: RCAEval no dispone de ground-truth HTTP 5xx; OpenRCA sí incluye 5xx observado en los casos HTTP, pero la nueva evaluación integral todavía no se ha completado. La sonda de un caso no cumple metas ni acredita representatividad del producto. Los benchmarks OpenRCA/RCAEval son muestreados a 5 s, distinto del scrape objetivo de 1 s. Inferencia ONNX Runtime Java sigue siendo smoke test; `PredictionController` retorna `UNKNOWN`. Falta diagnóstico operativo que combine topología/cronología. No bajar umbrales ni activar modelos inelegibles.
- Estado de procesos al pausar: Colab `ml` fue detenido explícitamente por el usuario tras último stdout 225/455 (`feature_cases=225`, 3001 filas diagnosis, 1818 prediction, 0 casos omitidos, 1 excluido de diagnóstico); `colab status` confirmó antes BUSY/CPU Standard y luego `colab stop` respondió `Session terminated`; status posterior `Session 'ml' not found`. No se alcanzó manifiesto, métricas ni modelos finales. El contador `feature_cases` cuenta dataframes de casos anexados, incluso si vacíos; filas no aumentaron desde 150 hasta 225, por lo que el próximo intento debe reportar casos con ventanas no vacías y conteos por sistema. Servicios locales stage003 permanecen apagados: API/Vite/DB temporal detenidos o eliminados, sin listeners en 18080/5173/55440 y sin contenedores stage003. Servicios de otros proyectos intactos.
- Revalidaciones previas vigentes: Maven `mvnw.cmd -q -pl aiops\app,laboratorio\auth,laboratorio\productos,laboratorio\pedidos -am verify` PASS (17 suites/54 pruebas, cero fallos); `scripts/Validate-Contracts.ps1` PASS (5 contratos); frontend integrado tests 8/8, build 172 módulos y lint PASS. Runtime previamente probado con API y 4 targets Prometheus UP, dashboard Grafana 9 paneles. No son benchmark k6 ni E2E autenticado del frontend.
- Cambios ML posteriores a `be7fcfc`: corrección de semántica `loss` → `network_impairment`, nombre de proxy de errores, macro-F1 estricto con clases requeridas ausentes penalizadas, validación de cobertura y cuatro regresiones. Estos cambios/evidencia están en el árbol de trabajo sin commit y deben revisarse y guardarse en commit semántico antes de continuar.
- Trabajo posterior en la misma etapa: commit `17035a4 fix: persist notification read states portably`; `IncidentWebSocketIntegrationTest` recorre bootstrap/login, ticket, socket/evento tipado, REST de notificaciones y marcas de lectura separadas por usuario. Se corrigieron consultas de lectura para usar JPQL/JPA portable tras un 500 reproducible por conversión. Prueba dirigida PASS (1/1); `mvnw.cmd -q -pl aiops\app -am verify` PASS (14 suites/34 pruebas, 0 fallas/errores/skips); `git diff --check` PASS. La matriz sigue 44% porque falta el cliente React E2E y continúan bloqueados ML/diagnóstico híbrido.
- HEAD antes de la integración frontend: `cde1da2 docs: reconcile remaining stage status`. Frontend revalidado en esta continuación: `npm test -- --run` PASS (3 archivos/8 pruebas), `npm run build` PASS (172 módulos; aviso de directiva de dependencia), `npm run lint` PASS. No es E2E autenticado del navegador.
- Revisión e integración posterior: frontend commit `0626d8b test: cover AIOps notification event flows` revisado y merge backend `7b35548 feat: integrate AIOps notification client`; post-merge `npm test -- --reporter=dot` PASS (5 archivos/12 pruebas), build 172 módulos PASS y lint PASS. `scripts/Validate-Contracts.ps1` PASS (seis contratos OpenAPI). Base `842b17c` ya era ancestro de la rama backend. La cobertura frontend usa mocks y no verifica login E2E con Spring; criterios UI/notificaciones siguen EN_PROGRESO. HEAD funcional actual `7b35548`; checkpoint/doc HEAD actual al guardar esta entrada: `026a305`.
- Inferencia ONNX actualizada en matriz: `OnnxRuntimeCpuSmokeTest` ya demuestra carga y ejecución en Java CPU para ambos modelos sintéticos, pero `PredictionController` se mantiene `UNKNOWN`; embeddings usan 14 features y run híbrido fallido usa 5. Criterio EN_PROGRESO, ningún modelo activado.
- Estado de procesos revalidado: API AIOps, Prometheus, Grafana, los dos PostgreSQL de este worktree y tres servicios rootless `stage003b` estaban activos y sanos al retomar; se apagaron. Puertos 18080–18083, 3000, 9090, 55440/55441 quedaron sin listeners; `docker ps` local y en WSL ya no muestra servicios de etapa 003. Contenedores de otros proyectos se dejaron intactos. Aún hay que volver a consultar procesos antes de la próxima ejecución.
- Fuente candidata de HTTP 5xx: `anon-ops/ops-lite` revisión `581eba39d0bfd2d397eded6cd7cbe3303255521a`, manifiesto SHA-256 `b73137ea8daf0e86b7728250d32a48c3334a70f07a0e0028917d31c62d988a0e`; sonda de 10 casos `HTTPResponseReplaceCode` confirmó spans 5xx en todos. Sonda de features independiente sobre un caso en `docs/avance/evidencias/etapa-003/openrca2-feature-probe.json`; ninguna es aceptación.
- E2E autenticado contra Spring Boot, Vite y PostgreSQL Docker Desktop aislado: desktop PASS 1/1; tras merge de accesibilidad, móvil 390×844 PASS 1/1 en 7,6 s. Login por UI, cinco vistas, WebSocket live, notificaciones, refresh tras recarga; comprobación explícita de `documentElement.scrollWidth <= innerWidth` en login, cada vista, notificaciones y después de recarga. Allowlist exacta `http://127.0.0.1:5173`. DB temporal eliminada tras la ejecución; contenedor y procesos apagados. No se recibió evento tipado ni se probó reconexión real en navegador.
- Apagado después de la E2E: proceso API (18080), Vite (5173) y los dos contenedores PostgreSQL identificados por nombre del worktree stage003 detenidos; base temporal eliminada. Reconsulta actual: ningún listener en 18080/5173 y `docker ps` no muestra contenedores stage003. Contenedores de otros proyectos no se tocaron.
- Revisión frontend e integración: commit fuente `268e078905c5f062dfbb5b930ff78d44a5677e8e` integrado por `f229377`; accesibilidad `e9f53131c728e4547b141d387939116e082072d0` revisada e integrada por `0b4244b`. Post-merge `npm test -- --reporter=dot` PASS (7 archivos/16 pruebas), build 174 módulos PASS con warning no fatal `react-compiler-runtime`, lint PASS y `scripts/Validate-Contracts.ps1` PASS (6). E2E autenticado actualizado a 390×844 PASS 1/1; harness ahora admite `AIOPS_E2E_VIEWPORT_WIDTH/HEIGHT` y comprueba scroll horizontal.
- GitHub: PR #10 fusionado en `main`, merge commit `33b6161`; rama temporal del PR borrada. Se verificó que las dos ramas Stage 002 eran ancestros de `main` y se borraron. API de ramas remotas ahora devuelve únicamente `main`. Worktree local `main` actualizado por fast-forward a `33b6161`; el directorio sin seguimiento `ml-runs/` se dejó intacto.
- Próxima acción: corregir el reporte de cobertura por caso/sistema del evaluador OpenRCA, ejecutar la evaluación externa completa en Colab CPU, conservar métricas reales sin alterar umbrales y actualizar criterios solo con manifiesto/hashes verificables. Continuar luego con los P0 de inferencia, diagnóstico híbrido y entrega/reconexión WebSocket. El usuario indicó completar 003 antes de desarrollar Rust; no iniciar etapa 004 ni habilitar recuperación hasta verificar sus dependencias.
- Etapa 006: realizar primero verificación integral contra `CRITERIOS.md`; únicamente al cierre, después, construir imágenes limpias multi-stage y aplicar revisión verificable OWASP Top 10:2025. Requisito registrado; ejecución pendiente.
- Revisión de accesibilidad Frontend integrada: commit `e9f5313`. Shell ahora anuncia status WS, usa H1 único; Servicios incluye alternativa textual de relaciones y botones de nodo. E2E móvil a 390×844 verificó overflow en todas las pantallas y pasó. No hay auditoría con lector de pantalla ni medición de contraste. Auditoría backend indica no cablear modelos mientras schema OpenRCA (5 features) no coincida con modelos Java sintéticos (14), y no añadir endpoints sin contrato aprobado. Etapa 003 permanece 44% y sus P0 siguen pendientes.

## Requisitos activos

- ML con CRISP-DM; tareas de diagnóstico y predicción a 60 s con ventanas de 30 s; evaluación externa independiente y ejecución ONNX local CPU.
- Colab estándar gratuito con CPU como base, sin promesa de GPU o duración. CLI desde Ubuntu WSL2 con `--auth=adc`; no requiere `.pem`.
- Solo usar evidencia real para declarar criterios aceptados. La recuperación permanece deshabilitada hasta cumplir las etapas correspondientes.

## Revalidación de la sesión actual

- Worktree principal en `main`, HEAD local `4904b4e`; los documentos `BITACORA.md`, `CHECKPOINT.md`, `CRITERIOS.md` ya tenían cambios al iniciar y se conservaron. `rust.md` ya estaba presente sin seguimiento y no se modificó.
- La etapa 003 continúa EN_PROGRESO 44% (4/9 P0). La última evaluación independiente válida reporta macro-F1 diagnóstico 0,1713, recall de fallos 0,8417 y F1 predictivo 0,0504; falla los tres umbrales. ONNX inelegibles; no cablear para decisiones.
- Se consultó el estado actual de Colab `ml`: la CLI devolvió `Session 'ml' not found`; no hay una corrida que esperar o cuyos resultados descargar. Rust/Cargo tampoco están instalados en Windows ni Ubuntu WSL, según auditoría de herramientas.
- Se registró en `docs/avance/cambio.md` la división arquitectónica solicitada: control y laboratorio en Spring Boot; agentes Rust como ejecutores de recuperación. Su implementación queda después de completar 003 por instrucción del usuario y por la dependencia normativa.
- Pendiente inmediato: corregir cobertura/contadores de OpenRCA, repetir evaluación externa con reporte por sistema, y completar los otros criterios P0 003. No ejecutar acciones de recuperación.

## Checkpoint — continuación Rust pausada por el usuario

- Fecha/hora real: 2026-11-23 22:46:55 -05:00 (2026-11-24 03:46:55 UTC).
- Objetivo activo: completar la plataforma AIOps en Rust, con `features/agents` dentro de AIOps; Spring Boot se conserva para el laboratorio. El entrenamiento/evaluación de IA queda para la fase final y la recuperación sigue desactivada.
- Revalidación: worktree `C:\Users\jeffe\Downloads\app-personal-distribuidas`, rama `codex/monorepo-layout-review`. Cambios sin commit; no se creó commit. AIOps Java continúa en `apps/aiops/app` y el `main.rs` Rust aún inicia solo el proceso de agente, así que la migración no está terminada.
- Cambios WIP visibles: dependencias HTTP/crypto/PostgreSQL y `futures-util` en `apps/aiops/server/Cargo.toml`; puertos y servicios de incidentes convertidos a async; módulos de infraestructura/presentación exportados; adaptadores PostgreSQL/auth, collector Prometheus, rutas HTTP de auth/incidentes/observabilidad y WebSocket de incidentes; copia de migraciones SQL V1–V4 y runner WIP en `apps/aiops/server/src/runtime/migrations.rs`. Estos cambios aún no están conectados al arranque del servidor ni validados integralmente. El archivo de configuración del pool todavía debe revisarse/terminarse.
- Entorno Windows: persistidos a nivel de usuario `Path` (Cargo, linker MSVC y SDK), `LIB` e `INCLUDE`, preservando el `Path` previo. Los directorios añadidos existen. Terminales ya abiertas no reciben automáticamente los nuevos valores; abrir una nueva sesión para comprobar `cargo --version` y el linker.
- Comandos/resultados: `cargo fmt --manifest-path apps/aiops/server/Cargo.toml` y su `--check` PASS. Primer `cargo test` FAIL por reexports de telemetría ausentes, `serde_json` no declarado y `async_trait` faltante en `TicketStore`; se aplicaron esas correcciones. Una corrida posterior se canceló por instrucción del usuario. La última corrida `cargo test` FAIL durante compilación (sin ejecutar tests): `EncodingKey/DecodingKey::from_secret` ahora devuelve `Result`; seis transacciones necesitan `mut client`; macros `async_trait` faltan en implementaciones fake de tests; y un test de ticket no se convirtió a async. No se corrigió este resultado por instrucción expresa del usuario.
- Procesos/agentes: la última compilación terminó con FAIL, sin procesos Cargo activos. `rust_migrations` y `rust_pg_config` quedaron interrumpidos y sus archivos parciales necesitan revisión. Los adaptadores y handlers entregados por auth, incidents y observability no están integrados/verificados en runtime.
- Estado normativo sin cambio: etapa 003 continúa EN_PROGRESO 44% (4/9 P0) conforme a la última evidencia registrada; las métricas ML reportadas allí fallan los umbrales. No iniciar entrenamiento/evaluación fuera de la fase final, no habilitar recuperación y no retirar el módulo Java de AIOps antes de sustituirlo y verificar sus contratos.
- Siguiente acción al reanudar: revisar `git status` y cada archivo WIP; terminar/registrar el pool PostgreSQL y el runner; correr `cargo fmt --check` y `cargo test` con los valores persistidos en una terminal nueva; corregir errores; integrar router y `main` del servidor; validar auth, seguridad, endpoints y WebSocket contra contratos existentes y PostgreSQL local; luego migrar el script de arranque y retirar Java AIOps solo tras paridad verificada. Mantener Spring Boot únicamente para las tres aplicaciones del laboratorio.
- Uso Codex consultado mediante `get_goal` (no hay comando `/status` en esta sesión): 1,145,543 tokens; 2,936 segundos; sin presupuesto de tokens configurado.

## Publicación posterior del trabajo Rust

- Fecha/hora real: 2026-11-23 22:51:12 -05:00 (2026-11-24 03:51:12 UTC).
- Commits semánticos creados: `138b67e chore: add Rust service dependencies`; `9724ac7 feat: add Rust AIOps auth persistence`; `373d2d5 feat: add Rust incident and telemetry adapters`.
- `git push origin HEAD:main` PASS; GitHub avanzó `5131edb..373d2d5` mediante fast-forward. `HEAD` local y `origin/main` quedaron en `373d2d560ba4a980ff3a935134ad31f923ff517f` antes de este update documental.
- Verificación pre-commit: `git diff --check` y `git diff --cached --check` PASS para cada grupo staged. `cargo fmt --check` PASS. `cargo test` FAIL antes de ejecutar pruebas; errores Rust exactos están descritos en la sección anterior. Por instrucción del usuario no se corrigieron antes de commitear/publicar. No afirmar build ni tests PASS.
- El push contiene una base Rust parcial sin router de aplicación/wiring en el entrypoint ni configuración de pool terminada; AIOps Java/Maven/Start-AIOps siguen sin reemplazar. El estado debe permanecer BLOQUEADO/EN_PROGRESO según evidencia, no terminado. Próxima acción: revisar y corregir los errores de compilación; integrar pool/migraciones/router y validar contra PostgreSQL/contratos antes de mover o eliminar `apps/aiops/app`.
- Queda este update documental por guardar en un commit `docs:` y publicar a `main`.
## Revalidación — 2026-11-24 19:00:19 -05:00

- Objetivo: completar la etapa 003 con pruebas de integración en Rust, por instrucción explícita del usuario. No se entrenó ni evaluó un modelo y no se modificó Java.
- Worktree: `C:\Users\jeffe\Downloads\app-personal-distribuidas`; rama `codex/monorepo-layout-review`; HEAD `dd30e5f`. Worktree compartido tiene cambios staged y unstaged preexistentes y nuevas modificaciones; no se creó commit/push y deben revisarse por archivo antes de stage.
- Estado etapa 003: EN_PROGRESO 44% (4/9 P0). No hay evidencia para mover porcentaje: artefacto ONNX sigue sintético e inelegible, la evaluación externa no supera los umbrales/no tiene folds evaluables y el recorrido React→Rust de evento/reconexión en navegador no está demostrado.
- Verificaciones ejecutadas: Cargo suite PASS 83/0 fallos/1 integración ignorada por DB; Cargo check PASS; rustfmt check PASS. Prueba PostgreSQL integrada `incident_event_flow.rs` ejecutada contra DB local desechable con migraciones V1–V5: PASS 1/1 (0,26 s), cubre persistencia, REST, WebSocket tipado y reconexión con ticket nuevo. React Vitest PASS 7 archivos/16; build PASS 174 módulos con warning de dependencia; lint exit 0 con 2 warnings; `git diff --check` PASS.
- Recursos temporales PostgreSQL Compose de esta prueba fueron retirados; no se dejó runtime del test ejecutándose. Mantener recursos ajenos intactos.
- Archivos de continuidad: `docs/avance/BITACORA.md` y `docs/avance/CRITERIOS.md` registran las pruebas y límites; `docs/avance/ESTADO.md` ya conserva etapa 003 en 44% y la próxima acción técnica.
- Próxima acción: (1) E2E autenticado del browser contra runtime Rust que observe frame de incidente y reconexión; (2) features operativas reales de ventana 30 s y flujo de diagnóstico; (3) evaluación independiente válida con manifiesto/hashes y métricas dentro de umbrales. Si falta modelo elegible o dataset/folds, conservar P0 pendiente; no fabricar evidencia ni cambiar umbrales.
- `/status` no está disponible en esta sesión; no se registra uso Codex inventado.
## Continuación — 2026-11-24 19:09:07 -05:00

- Alcance activo corregido por el usuario: migrar únicamente el backend Java AIOps a Rust. Los servicios de laboratorio Auth, Productos y Pedidos permanecen en Java. No entrenar modelos. El cambio es code-first; no ejecutar validaciones sin necesidad autorizada.
- Rama/worktree `codex/monorepo-layout-review`, HEAD `dd30e5f`; WIP staged/unstaged previo sigue compartido. No commit/push.
- Código Rust añadido en este tramo: exportador Prometheus ahora publica pool DB (active/idle/waiting/max) y memoria total/usada/ratio más indicador de límite cgroup v2, conservando fallback a memoria del host. Runtime sondea pool a 1 s. Dashboard AIOps usa las métricas genéricas de Rust y conserva Hikari para los tres servicios Java del laboratorio.
- No se ejecutaron pruebas ni build en este tramo. No se borró ni cambió `apps/aiops/app`; no se declara migración terminada. Estado de etapa 003 sigue 44% y paridad total Java→Rust sigue sin porcentaje/verificación.
- Próxima acción: completar contraste de rutas y semántica de AIOps Java frente a Rust; portar las brechas concretas antes de cambiar el launcher predeterminado o retirar Spring de AIOps.

## Continuación — 2026-11-24 19:13:38 -05:00

- Alcance confirmado: migrar solo AIOps Java→Rust. Laboratorio Auth/Productos/Pedidos conserva Java. La migración AIOps no está terminada; Java se mantiene como referencia mientras falte paridad.
- Código modificado desde el último checkpoint: Prometheus exporter/runtime con métricas de pool PostgreSQL y memoria cgroup; dashboard actualizado; CORS/CSP y rechazo de correlation ID inválido alineados; ID validado se inyecta aguas abajo; CSRF global para operaciones mutantes con excepción del bootstrap; subject JWT Rust normalizado como Java; collector arranca con telemetría vacía/UNKNOWN en vez de responder unavailable antes del primer scrape.
- No se ejecutó build ni tests por la instrucción de enfocarse en migración de código. Cambios WIP preexistentes del worktree están preservados; no commit/push. Etapa 003 continúa 44%.
- Siguiente acción: unificar los Problem Details/códigos de errores de Auth, Incidents y Observability con la API AIOps; completar el cotejo de paridad. No cambiar launcher ni eliminar AIOps Java hasta revisión/compilación y paridad.
- `/status` no disponible en la sesión; uso Codex no registrado.

## 2026-11-24 19:19 -05:00 — errores/configuración Rust y backend Spring legacy

- Worktree principal, rama `codex/monorepo-layout-review`, HEAD `dd30e5f`; sin commit/push. Alcance autorizado: solo AIOps; laboratorio Java intacto por esta tarea.
- Renombrado `apps/aiops/app` a `apps/aiops/legacy` conservando contenido. Actualizados `pom.xml`, `tooling/scripts/Start-AIOps.ps1` y documentación de arquitectura/propiedad. El lanzador Spring conserva su función explícita; Rust usa `Start-AIOps-Rust.ps1`.
- Rust: Auth conserva códigos Java específicos (bootstrap, usuarios, último ADMIN, autenticación); middleware completa Problem Details con status/code/instance/correlationId para errores HTTP y no expone texto bruto de fallos. Dos regresiones prueban preservación del código/identidad y ocultación de texto interno.
- Retención diaria UTC configurable mediante `AIOPS_RETENTION_CLEANUP_TIME_UTC` y `AIOPS_RETENTION_AUDIT_CLEANUP_TIME_UTC`, formatos HH:MM[:SS], validación estricta, defaults 02:15/02:30; documentadas en `.env.example`. Horarios arbitrarios cron de Spring no se interpretan: el esquema Rust configura la hora diaria equivalente.
- Incluye el wiring anterior de CSRF global, JWT subject normalizado, telemetría inicial UNKNOWN, métricas pool/RAM y dashboard compatible Rust/Java.
- Validación final: `cargo test --manifest-path apps/aiops/server/Cargo.toml --locked --offline` PASS: 85 unitarias, 0 fallidas, 1 unit de DB ignorada y 1 integración DB ignorada; doctests PASS (0). `cargo fmt --check` PASS. `cargo check --locked --offline` PASS antes de última edición Auth; la suite final recompiló ese código. JSON Grafana, rutas de módulos Maven y renombrado legacy PASS. `git diff --check` de archivos de código/configuración PASS.
- Primer intento de suite: unitarias 83 PASS, doctest FAIL por lectura concurrente de Auth durante edición; corrida final secuencial anterior reemplaza ese resultado. No se arrancaron servicios ni se repitieron pruebas DB/navegador/Java.
- Etapa 003 sigue 44%; la cobertura 17/17 operaciones REST portadas mide endpoints, no aceptación integral. No declarar cierre del producto ni activar recuperación/modelos inelegibles. Próxima acción: revisión de diff y recorrido integrado Rust si se solicita validación runtime.

## 2026-11-24 19:21:33 -05:00 — commits y revisión de Maven raíz

- Instrucción del usuario: crear varios commits y publicar en main; luego revisar Maven raíz. Rama `codex/monorepo-layout-review`, worktree principal. No se incluyeron cuatro cambios preexistentes en `apps/laboratorio/client`.
- Commits de esta sesión: `e929eb1` renombrado Spring legacy (142 archivos con hash Git idéntico); `c5d2737` adaptadores Rust/runtime; `45765e8` refresco de cliente; `d3171fe` organización ML; `35b60f8` contratos/arquitectura. Suite Rust final previa PASS 85, 0 fail, 2 DB omitidas; cliente previo PASS 16/build. No se repitieron por no cambiar su código en este tramo.
- Revisión ML sin entrenamiento: runner 3/3 PASS; otros tres módulos de tests no importan en WSL por Python 3.14 fuera del rango del proyecto y numpy/pandas ausentes. No declarar suite ML PASS; no instalar dependencias ni entrenar en esta tarea. Revisión de rutas/imports y diff sin secretos, PASS.
- Revisión Maven: `pom.xml` raíz sigue siendo padre y agregador de Auth/Productos/Pedidos Java y `aiops/legacy`; cada laboratorio usa `../../../pom.xml`. `mvnw.cmd` lo usan los tres lanzadores Windows y Build-LaboratoryImages documenta empaquetado con wrapper; `mvnw` es su equivalente Unix/WSL. Ambos wrappers leen `tooling/maven-wrapper/wrapper/maven-wrapper.properties`. Conservar los tres archivos raíz y configuración wrapper; eliminarlos rompería flujo actual del laboratorio. AIOps Rust usa Cargo independientemente.
- Publicación: pendiente ejecutar push normal de HEAD a refs/heads/main tras este commit documental; no force ni modificación de protecciones. Las evidencias de etapa 003 mantienen 44%, no aceptación integral.

## 2026-11-24 19:21:55 -05:00 — publicación confirmada

`git push origin HEAD:main` PASS: `9cd392a..a61a906`. `git ls-remote origin refs/heads/main` confirmó `a61a90621f65a536c77807ac002695cd648bdd87`, idéntico a HEAD. Se publicaron seis commits de esta sesión más los doce locales previos, sin force ni bypass. Revisión posterior de Maven raíz confirma que `pom.xml`, `mvnw` y `mvnw.cmd` se conservan por el laboratorio Java y legacy. Quedan únicamente cuatro archivos WIP preexistentes del cliente del laboratorio, fuera de estos commits. Este registro se guarda en un commit documental adicional y se publica con push normal.

## 2026-11-24 19:23:08 -05:00 — verificar y publicar cliente del laboratorio

- Usuario autoriza revisar, commit y push de los cuatro archivos pendientes y solicita worktree limpio. Rama `codex/monorepo-layout-review`, base `7da6033`.
- Cambios revisados: identidad visible Pedidos, login con formulario e ilustración para escritorio, ajustes responsive/reduced-motion y tema inicial claro que respeta preferencia guardada. No hay cambios de backend Java ni de contratos.
- `npm test -- --reporter=dot`: primer intento FAIL por expectativa antigua de H1 `Tus pedidos`; se corrigió `src/App.test.tsx` para el encabezado `Iniciar sesión`. Reejecución PASS 2 archivos/6 pruebas. Test de sesión en memoria y autenticación conserva assertions de JWT no persistido y bearer al catálogo.
- `npm run build` PASS 60 módulos. `npm run lint` PASS sin warnings. `git diff --check` PASS. No se ejecutó navegador E2E ni auditoría visual; validación limitada a código, build y regresiones existentes.
- Se agrupa en un commit semántico el cliente y esta evidencia; después se ejecuta push normal a main y se comprueba hash remoto y status sin modificaciones. No se altera protección ni se usa force.

## 2026-11-24 19:28:36 -05:00 — microtareas ordenadas 003 y primer cambio Rust

- Instrucción: carpeta 003, microtareas por prioridad/dependencia, hasta cuatro subagentes en trabajo independiente, priorizar código, avisar si requiere entrenamiento para ejecución independiente del usuario. No iniciar entrenamiento/evaluación ML.
- Base limpia `094d6c1`, rama `codex/monorepo-layout-review`, worktree principal. Integrador + tres subagentes: buffer Rust (edición exclusiva de diagnosis_window.rs/application mod), contrato de señales (solo lectura), diseño E2E (solo lectura). Sin servicios nuevos ni cambios laboratorio/legacy.
- Creado `docs/avance/003/README.md` y once archivos de microtarea con orden, estado, dependencias, objetivo, aceptación, modelo y validación. ESTADO enlaza índice; no sustituye criterios existentes.
- Cerradas 001 (organización), 002 (buffer Rust), 003 (inventario de señales); 3/11 microtareas, 003 sigue EN_PROGRESO 44% (4/9 P0). El diseño 004 está documentado, su implementación y runtime 005 pendientes.
- Código commit `d741da2 feat: buffer consecutive diagnosis samples per service`: 30 observaciones/servicio, límite configurable de identidades, no mezcla servicios, rechaza repetidos/antiguos, reinicia gaps, no imputa ausentes, permite liberar slot. Pruebas dirigidas Rust PASS 7/7; primera corrida 6/7 por precisión del fixture .4, cambiada a .5 exacto sin alterar validadores, reejecución PASS. Rustfmt de dos archivos ejecutado; `git diff --check` PASS. Índice/enlaces y once microtareas comprobados PASS.
- Dependencia ML real: faltan productores de dependencia/contenedor y el esquema JVM/Hikari no cubre AIOps Rust. No requiere entrenamiento para buffer/WS/instrumentación. Avisar antes de pedir nuevo modelo si se redefine schema para Rust; usuario lo entrena por separado. Modelo actual permanece development-only/inelegible.
- Próxima acción: 004 programar fixture Prometheus Rust aislado y E2E browser de evento/reconexión; después 005 ejecutar contra API Rust/DB temporal con auth real. Evidencia sintética no acredita telemetría real ni metas ML. En paralelo 006 puede instrumentarse según contrato 003. No push nuevo en este tramo.

## 2026-11-24 19:47:36 -05:00 — 003-004/005 cerradas; etapa avanza a 56%

- Meta activa permanece culminar 11/11 microtareas. Turno clasificado PROGRESO: código, pruebas reales y nuevo P0 verificable; objetivo completo aún no logrado. Rama codex/monorepo-layout-review; no entrenamiento/evaluación ML.
- Integrador y 3 subagentes: fixture Rust, spec E2E, consultas pool. Commit `2a86787` lectura de pool con procedencia/frescura; `1f6719f` fixture gated + runner aislado + spec permanente. Fuente falta dependencia/contenedor y verificación real: 006 sigue EN_PROGRESO.
- E2E final desktop 1/1 PASS 12,7 s y móvil 1/1 PASS 12,9 s. Bootstrap/login reales; frame tipado monitor→PostgreSQL→WS; ticket fresco; REST recupera RESUELTO perdido durante desconexión; lectura de notificaciones separada ADMIN/OPERADOR. Telemetría fixture sintética, no métricas de producción.
- Iteraciones de programación: fallo inicial por gate de ticket armado durante montaje; corregida sincronización por socket abierto. Segundo fallo seleccionó socket Vite HMR; filtrado por path real. Tercero no detectó incidente por etiqueta instance ausente en fixture; añadido emparejamiento job/instance y time. Primer extendido de lectura falló 401 por helper operador sin prefijo Bearer; corregido header. Sin relajar aserciones/umbrales ni cambiar backend para forzar prueba.
- Suite Cargo con feature fixture PASS: 95 lib + 6 fixture, 0 FAIL, dos pruebas DB explícitas omitidas; doctests PASS0. cargo fmt --check PASS; PowerShell AST PASS; Playwright --list PASS2. Se corrigió lifetime de helper pool y prueba de expiración de cache vacía antes de suite final.
- Runner retiró procesos/contendedores/volúmenes/red propios. Comprobación final sin listeners en 8080/9090/5173/55441 ni contenedores stage003-e2e. No alteró servicios previos ni laboratorio Java. Evidencia depurada en docs/avance/evidencias/etapa-003/rust-browser-events-20261125.json; logs locales ignorados por run_id.
- Criterio notificaciones WS VERIFICADO; 003 5/9 P0 (56%); microtareas 001–005 VERIFICADAS, 5/11. Próxima acción 006: instrumentación real de dependencia/contenedor, Prometheus real y contratos temporales, después 008/009. Mantener modelo de desarrollo inelegible; avisar al usuario si hace falta schema/modelo nuevo. No push en este tramo; meta activa.
