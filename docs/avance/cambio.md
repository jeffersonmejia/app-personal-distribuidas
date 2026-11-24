# Cambio de arquitectura: plataforma AIOps Rust

## Decisión

El backend de la plataforma AIOps se implementará en Rust, incluidas gestión de agentes, observabilidad, inteligencia, políticas y control de incidentes. Auth, Productos y Pedidos del laboratorio permanecen en Spring Boot. Los frontends React siguen separados por producto.

```text
React AIOps → backend AIOps Rust → PostgreSQL AIOps
                         ↕ contratos versionados
                   agentes Rust en hosts

React laboratorio → Auth / Productos / Pedidos en Spring Boot
```

La decisión reemplaza las instrucciones anteriores que asignaban Spring Boot al backend AIOps o Java a su inferencia. Los requisitos funcionales, de seguridad, contratos y aceptación se conservan y deben implementarse por etapas. El cambio no rebaja criterios P0 ni habilita recuperación.

## Condiciones y estado

- La etapa 003 permanece incompleta; no se habilitan acciones de recuperación hasta verificar sus P0 y las dependencias de etapa.
- Mantener dominio independiente de HTTP, SQL, gRPC, Docker y frameworks; los casos de uso dependen de puertos.
- Usar contratos versionados antes de conectar clientes. Ningún frontend accede a Docker ni envía comandos a agentes.
- El backend no recibe sockets Docker. Las acciones remotas tipadas, autenticadas y auditadas requieren los controles de seguridad definidos por requisitos.
- La base Rust y el contrato protobuf que aparecen en este cambio son un esqueleto inicial. Migraciones, API completa, inferencia, pruebas integrales y operación siguen pendientes de evidencia en `docs/avance/CRITERIOS.md`.
- El entrenamiento/evaluación de modelos queda reservado para la fase final indicada por el usuario; los modelos actuales siguen inelegibles.

La distribución de carpetas se documenta en `docs/arquitectura/estructura.md`. La compilación de Rust está BLOQUEADA en esta sesión porque `cargo` no está disponible en PATH de Windows; no se declara compilación ni pruebas exitosas.
