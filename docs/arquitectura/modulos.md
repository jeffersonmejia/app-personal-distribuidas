# Límites de módulos

## Backend

Cada aplicación organiza código por `features/<feature>` y, dentro de cada feature, usa `domain`, `application/{ports,services}`, `infrastructure/{adapters,persistence}` y `presentation`. `shared` se reserva para capacidades transversales. Dominio no depende de Spring, JPA ni HTTP; los servicios de aplicación dependen de puertos y los adaptadores implementan esos puertos.

`apps/aiops/server` es el backend Rust prioritario; `apps/aiops/legacy` conserva el backend Spring anterior como referencia de migración. `laboratorio/auth`, `laboratorio/productos` y `laboratorio/pedidos` son aplicaciones Java separadas y usan una base propia con credenciales exclusivas. La instancia AIOps es independiente.

## Contratos

- OpenAPI: [`apps/aiops/contracts/v1/openapi.yaml`](../../apps/aiops/contracts/v1/openapi.yaml). Solo publica salud de Actuator hasta que las rutas de negocio estén implementadas y revisadas.
- Errores REST: `application/problem+json`, compatible con RFC 9457, con `code` estable y `correlationId`; sin excepciones ni stack traces serializados.
- Correlación: `X-Correlation-Id` es UUID. Se genera si falta; un valor mal formado produce 400 y se devuelve el identificador del error.
- Paginación: `page` base cero, `size` entre 1 y 100, ordenamiento explícito por campos permitidos y envoltorio `items/page/size/totalElements/totalPages`.
- Autorización prevista: `ADMIN` y `OPERADOR`; el esquema JWT está reservado en OpenAPI. Autenticación y RBAC se completan en etapa 002. Por ahora se deniegan todas las rutas salvo salud.
- WebSocket: [`incident-status.schema.json`](../../apps/aiops/contracts/events/v1/incident-status.schema.json) define `incident.status.v1`, `incidentId`, `correlationId` y los seis estados normativos. La ruta del handshake se decidirá con su autenticación antes de conectar clientes.

## Seguridad inicial

Spring Boot enlaza a `127.0.0.1` por defecto. No se crea usuario o contraseña predeterminados. CSP y cabeceras de seguridad se aplican en servidor; CORS solo admite orígenes configurados explícitamente y rechaza comodines con cookies. Hibernate usa `validate` y Flyway es la única autoridad para cambios de esquema.
