# 004 — Recuperación controlada, resiliencia y auditoría

**Prioridad:** P0. **Dependencias:** 001–003. **Estado:** pendiente. **Sin fechas.**

## Motor de decisiones
Políticas de autonomía controlada, denegación por defecto, acciones en allowlist, evidencia operativa, confianza calibrada, permisos RBAC, controles antibucles y auditabilidad. Acción segura: automática solo si supera todas las verificaciones. Acción crítica: requiere solicitud y aprobación explícita de ADMIN; separar tiempo de espera de aprobación de tiempos autónomos. Aprobación no equivale a ejecución ni éxito.

## Recovery Executor
Proceso aislado que conversa con Docker Engine **rootless dentro de WSL2**. AIOps y frontend corren en Windows; el backend no recibe el socket Docker ni comandos de shell arbitrarios. El ejecutor expone exclusivamente operaciones tipadas y autorizadas (estado, reiniciar contenedor aprobado, verificar salud). Autenticación mutua o canal local protegido, aislamiento de transporte, identidad de servicio y lista de contenedores autorizados; prohibidas imágenes/comandos/destinos arbitrarios. La salida aportada prueba que daemon rootless arrancó, pero **falta demostrar** conexión protegida desde Windows y límites efectivos de contenedores. No exponer Docker TCP al exterior ni usar socket sin protección.

## Mecanismos
- Reinicio limitado: máximo 2 reinicios automáticos por incidente, enfriamiento 60 s tras agotamiento, exclusión mutua por servicio, cancelar si excede política.
- Reintentos Resilience4j: 3 máximos, backoff con jitter, no reintentar escrituras no idempotentes sin garantía.
- Circuit breaker: protege consumidores, **no representa reparación** de la dependencia.
- Verificar por healthchecks y señales de negocio durante un periodo razonable; cerrar solo tras recuperación demostrada. En incidente sin recuperación segura, fallar/escalar, no fingir éxito.

## Modo degradado
Si PostgreSQL AIOps cae: continuar lectura de observabilidad disponible y quizá inferencia sin persistencia, pero bloquear nuevas recuperaciones, cambios de configuración y operaciones críticas que requieren política/auditoría; acceso existente sujeto a revocación validable. Mostrar antigüedad de métricas y estado degradado. Timeouts de PostgreSQL (`statement_timeout`, `lock_timeout`, `idle_in_transaction_session_timeout`), Hikari (pool y connectionTimeout), HTTP (connect/read), todos configurables.

## Auditoría
Eventos append-only lógicos con `correlationId`, actor, rol, servicio, tipo, estado, acción, decisión, causa, modelo y versión, tiempos, resultado y cambios de configuración; secretos y datos personales minimizados. Retención 365 días separada de eventos operativos 90 días; no afirmar inmutabilidad física absoluta. Si no se puede persistir auditoría requerida, no ejecutar nuevas acciones correctivas.

## Backup
Diario `pg_dump` para cuatro BDD; cifrado y ubicación protegida, retención 7 días configurable, verificación de restauración semanal en entorno aislado, nunca sobrescribir datos operativos en pruebas. Registrar resultado y errores. No equivale a PITR.

## Evidencia de etapa
Reiniciar un servicio permitido, registrar decisión/ejecución/verificación, rechazarse intentos no autorizados, gestionar DB caída y auditoría fallida de manera segura, backup restaurable de prueba.
