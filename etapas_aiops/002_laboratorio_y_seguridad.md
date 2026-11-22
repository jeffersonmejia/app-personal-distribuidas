# 002 — Laboratorio distribuido y seguridad

**Prioridad:** P0. **Dependencia:** 001. **Estado:** verificado; evidencia en `docs/avance/CRITERIOS.md`. **Sin fechas.**

## Laboratorio real mínimo
Tres microservicios Java Spring Boot (Auth, Productos, Pedidos) con clientes React separados de AIOps. Flujo real login → consultar productos → crear pedido → consultar pedido. Sin inventario, pagos ni ERP. Roles de laboratorio `ADMIN`/`USER`. Interfaz mínima: login, catálogo, pedido e historial; tema visual consistente con AIOps.

- `auth_db`, `products_db`, `orders_db` con **credenciales y acceso exclusivos por servicio** en una misma instancia PostgreSQL de laboratorio; una segunda instancia `aiops_db` aislada para AIOps. Un fallo de instancia compartida puede afectar a varios servicios: reflejarlo en el diagnóstico.
- REST síncrono Pedidos→Productos, Resilience4j para circuit breaker y backoff; timeout configurable, 3 reintentos máximo como valor inicial, solo para operaciones seguras/idempotentes. Creación de pedidos protegida por clave de idempotencia; no registrar pedido inválido si Productos falla. CorrelationId extremo a extremo.
- Auth del laboratorio aislado del login AIOps. JWT de servicios validables localmente sin consultar Auth en cada petición; revocación y expiración con limitaciones documentadas.
- Docker Engine rootless en WSL2 ejecuta los contenedores de los microservicios bajo allowlist. Scripts invocables desde Windows. Endpoint de inyección de fallos **solo interno**, protegido y desactivado fuera de evaluación.
- Registro de dependencias reales; healthchecks, readiness y métricas Actuator/Micrometer. Datos de producto de prueba explícitamente identificados.

## Autenticación AIOps (P0)
Roles `ADMIN`, `OPERADOR`. Bootstrap del primer ADMIN, una vez, sin credenciales predeterminadas ni registro público. ADMIN crea/desactiva usuarios, configura políticas, aprueba operaciones críticas y modelos; OPERADOR supervisa y ejecuta acciones seguras autorizadas. Nunca desactivar al último ADMIN activo. Access JWT 15 minutos, refresh 7 días, rotación, revocación de familia ante reutilización. Access en memoria del cliente; refresh en cookie HttpOnly/Secure/SameSite, con CSRF según flujo; no guardar access en localStorage. Configurables, auditados.

## Cinco fallos de ensayo (P0)
1. Contenedor detenido → detectar, reiniciar con autorización automatizada limitada y verificar.
2. Latencia elevada → diagnosticar, reintentos acotados/alerta, no reiniciar indiscriminadamente.
3. Respuestas HTTP 5xx → correlacionar y proteger consumidores con circuit breaker.
4. Dependencia caída → identificar causa probable inicial; recuperación únicamente de servicio en allowlist.
5. Saturación CPU/RAM → alerta predictiva con evidencia; no ejecutar escalado (fuera de alcance).

## Evidencia de etapa
Tres servicios reales operativos, datos segregados, auth independiente, casos REST e idempotencia probados, cinco mecanismos de inyección reproducibles; pruebas de integración y registros sin datos sensibles.
