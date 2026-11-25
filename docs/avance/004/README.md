# Etapa 004 — recuperación y resiliencia

Estado: **EN_PROGRESO, 0% verificado**. El usuario solicita avanzar código de esta etapa el 2026-11-24, conservando pendientes de 003. No compilar ni activar recuperación.

| Prioridad | Entregable | Estado |
| --- | --- | --- |
| 1 | Reutilizar políticas y comandos firmados existentes; puerto tipado del executor | Dispatcher añadido; runtime PENDIENTE |
| 2 | Verificación sostenida con healthcheck y señal de negocio | Código añadido; NO EJECUTADO |
| 3 | Auditoría persistida antes de actuar; exclusión por servicio, límites y reintentos | Código de reserva/auditoría PostgreSQL y backoff añadido; NO EJECUTADO |
| 4 | Executor aislado WSL rootless y canal autenticado desde Windows | PENDIENTE |
| 5 | Modo degradado por fallo de PostgreSQL/auditoría | PENDIENTE |
| 6 | Backups protegidos y restauración aislada | PENDIENTE |
| 7 | Evidencia real de decisión, ejecución, rechazo y recuperación | PENDIENTE |

La política existente está en `features/policies/domain/recovery_policy.rs`; los comandos firmados y journal están en `features/agents/commands`. No duplicarlos ni convertir aprobación o aceptación de comando en éxito de recuperación.

`application/ports/recovery_executor.rs` define operaciones mediante `SignedCommand` y su enum cerrado, con resultados de inspección, salud o acuse de reinicio. Un resultado incierto requiere reconciliación; no autoriza repetición ciega. Puerto sin implementación de transporte todavía.

`ExecutorObservation::validate_for` comprueba comando, target, acción, orden temporal y frescura antes de usar una respuesta. `ExecutorError::retry_failure` solo permite reintentar indisponibilidad confirmada anterior al envío; respuesta inválida o incierta exige reconciliación. `RetrySchedule` reutiliza `PolicyLimits`, aplica máximo de tres reintentos y techo exponencial saturado con jitter suministrado por el llamador. No genera azar ni ejecuta esperas en el dominio.

`recovery_verification.rs` requiere señales de salud y negocio posteriores al inicio, del target correcto, frescas y ordenadas, sostenidas durante el periodo configurado. Fallos, ausencias y huecos reinician la continuidad. El plazo limita la verificación; el dominio no llama Docker, HTTP ni SQL. Pendiente conectar al caso de uso y persistir evidencia.

`RecoveryVerification::check_at` caduca la evidencia aunque no lleguen más observaciones, rechaza retrocesos del reloj y expone timeout. El caso de uso debe sondearlo; un estado Verified pasado no garantiza recuperación vigente.

## Reserva y envío — código sin ejecutar

`RecoveryCommandDispatcher` reutiliza validación criptográfica y journal duradero. Duplicados no se reenvían. Reserva/auditoría PostgreSQL deben completar antes de pasar a RUNNING y llamar al executor; el TTL se vuelve a comprobar tras las esperas de persistencia. Hay timeout de ejecución configurable; una respuesta incierta permanece pendiente de reconciliación. Rechazos definitivos cierran la aceptación local como FAILED para no ocupar la cola indefinidamente. Un reinicio reconocido queda RUNNING, sujeto a verificación independiente.

`PostgresRecoveryDispatchStore` y `V7__recovery_dispatch_audit.sql` añaden exclusión durable por target, conteos/cooldown obtenidos del historial, aprobación ADMIN persistida y de un solo uso, y auditoría transaccional separada de la administración de usuarios. La política se evalúa dentro de la transacción. La hora de PostgreSQL vuelve a validar expiración después de adquirir locks y persistir auditoría. Los resultados desconocidos mantienen la reserva. La respuesta normalizada por la persistencia es la que devuelve el dispatcher.

`VerifiedRecovery` tiene campos privados y no admite deserialización: solo el verificador produce esta evidencia tras validar las señales sostenidas y su frescura. `complete_verified_recovery` exige reinicio reconocido y comienzo de verificación igual al timestamp de ese acuse; guarda evidencia y auditoría y libera la reserva en una transacción. Revalida frescura antes del commit. UNKNOWN no se libera por salud aparente. `record_verified_recovery` actualiza después el journal local; si falla, exige reconciliación. El monitor conserva la responsabilidad de cerrar el incidente. La lectura de señales reales autenticadas y el manejo operativo de timeout/reconciliación siguen pendientes.

`reconcile_verified_recovery` consulta únicamente una verificación terminal ya confirmada para el mismo permiso y repara el journal RUNNING/UNKNOWN a SUCCEEDED; si ya estaba SUCCEEDED, termina sin repetir acciones. El registro de verificación también intenta esa reconciliación primero. No libera reservas UNKNOWN ni llama al executor. Esto permite continuar tras un commit PostgreSQL seguido de fallo del journal, sin exigir nuevas señales para reconstruir un resultado histórico que ya quedó auditado.

`RecoveryApprovalService` obtiene actor/rol de la identidad autenticada y comprueba la allowlist de target/acción. `PostgresRecoveryApprovalStore` revalida ADMIN activo en DB, incidente/correlación, plazo limitado por configuración del constructor y auditoría atómica al conceder o revocar. Revocación y consumo se serializan con la misma fila bloqueada. Repetir una revocación es idempotente; aprobación consumida devuelve conflicto de reconciliación. No hay endpoints nuevos ni aprobación que ejecute acciones por sí sola. V7 extiende la auditoría para distinguir aprobaciones de comandos.

Contrato `apps/aiops/contracts/agent/v1/agent.proto`: resultados tipados aditivos de inspección, salud y acuse de reinicio, con timestamp de observación. No cambian campos existentes; falta implementar codec y transporte mTLS ya acordado. Un estado SUCCEEDED sin el resultado tipado correspondiente no basta para aceptar evidencia.

V7 está registrada en el catálogo y la validación de esquema al arranque; **no se aplicó a ninguna base en este tramo**. Solo se revisaron fuente/formato/diff. No hay adapter de transporte ni ruta runtime que construya el dispatcher. Pendientes: contratos/rutas y configuración runtime de aprobaciones, auditoría de decisiones rechazadas sin reserva, referencias completas de modelo/evidencia, reconciliación de envíos inciertos, retención de auditoría de recuperación y pruebas reales. Los flags de evidencia/elegibilidad del puerto son entradas internas confiables; no deben mapearse directamente de peticiones HTTP.

La aceptación sigue siendo la definida en `docs/etapas_aiops/004_recuperacion_y_resiliencia.md`. Escribir código no demuestra conexión protegida, cumplimiento temporal, restauración de backups ni éxito operativo.
