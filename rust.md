# Plataforma AIOps en Rust y agentes

## 1. Objetivo y alcance

La plataforma AIOps completa migra a Rust. La administración de agentes y la coordinación de runtimes remotos son features de AIOps; los agentes no reemplazan ni representan por sí solos a la plataforma. El laboratorio de Auth, Productos y Pedidos permanece en Java/Spring Boot. El dashboard permanece en React/TypeScript y los contratos publicados son la frontera entre ambos.

La ruta objetivo del backend es `apps/aiops/server/`, con arquitectura por features (`features/<feature>/{domain,application/{ports,services},infrastructure/{adapters,persistence},presentation}`) y `shared` transversal. Agentes viven dentro de `features/agents`; un runtime desplegable por host, si se requiere, será un binario/target interno de la misma workspace Rust de AIOps, no una aplicación hermana que sustituya el backend. El cliente sigue en `apps/aiops/client/`. Los contratos compartidos y versionados permanecen bajo `contracts/`.

**Conflicto documental pendiente:** las etapas normativas existentes aún describen backend AIOps Spring y ONNX Runtime Java. Por la instrucción vigente de no modificar `docs/`, esas etapas no se alteran aquí. Esta especificación fija el destino Rust solicitado, pero antes de declarar la migración implementada o P0 conforme, se debe armonizar y aprobar el conflicto en la documentación normativa sin omitir sus criterios funcionales ni de seguridad.

Migrar el backend Spring AIOps existente con paridad funcional y contratos compatibles, por etapas y sin dos planos de control autoritativos. No borrar ni desactivar el backend actual hasta que las rutas Rust sustitutas pasen criterios de aceptación, migración de datos y rollback. El sistema AIOps tiene prioridad sobre el laboratorio.

## 2. Orden y límites de trabajo

- Cumplir primero los P0 de etapa 003. La recuperación de etapa 004 y cualquier actuador permanecen deshabilitados hasta que 003 esté verificada y exista aprobación explícita de activación.
- No iniciar, reanudar ni modificar entrenamiento o evaluación de modelos en este trabajo; esa actividad corresponde al otro chat y queda para el final. No cambiar umbrales, datasets, artefactos, inferencias ni criterios de elegibilidad. La futura plataforma consumirá únicamente modelos y esquemas validados; los modelos actualmente no elegibles no autorizan acciones.
- Se permite desarrollar cimientos Rust en paralelo si son inocuos: contratos, configuración, persistencia de comandos y features sin acceso a actuadores. La base inicial debe iniciar con transporte administrativo y ejecución de recuperación apagados por defecto.
- Leer `requerimientos.md` y todas las etapas `docs/etapas_aiops/001_...` a `006_...`; seguir sus P0 estrictos y P1 condicionados. Registrar y resolver incompatibilidades antes de implementarlas.

## 3. Arquitectura objetivo

```text
React AIOps (apps/aiops/client)
        | REST/OpenAPI y WebSocket versionados
        v
Plataforma AIOps Rust (apps/aiops/server)
  identidad y RBAC | observabilidad | incidentes y diagnóstico
  políticas | auditoría | agentes | recuperación controlada
        | gRPC bidireccional con mTLS y órdenes autorizadas
        +--- runtimes de agente AIOps en hosts aprobados
        +--- PostgreSQL AIOps / modelos ONNX validados en CPU

Laboratorio independiente: servicios Java/Spring Boot y cliente React
```

Rust es responsable del plano de control AIOps, API, autenticación/autorización, procesamiento de observabilidad, gestión de incidentes, integración de inferencia aprobada, políticas, auditoría y coordinación de agentes. Los agentes ejecutan solo operaciones tipadas que el plano Rust autoriza y que sus políticas locales permiten. Ningún componente convierte una salida de IA en comando ejecutable.

Mantener los contratos REST/OpenAPI y WebSocket consumidos por `apps/aiops/client` o versionar y aprobar sus cambios antes de alterar el frontend. Usar REST para operaciones y WebSocket para eventos; gRPC con mTLS para comunicación AIOps-agente. No inventar rutas, esquemas, secretos ni endpoints.

## 4. Organización Rust

- Workspace de la plataforma en `apps/aiops/server/`; organizar los bounded contexts como features: `identity`, `telemetry`, `incidents`, `diagnosis`, `policies`, `audit`, `agents` y `recovery`.
- En `features/agents`, separar dominio, casos de uso y puertos de registro, estado, capacidades, identidad y política de agentes. Adaptadores gRPC/Protobuf, persistencia y runtimes permanecen fuera del dominio.
- Un proceso remoto por host puede ser un binario de la workspace AIOps si la topología lo necesita. Compartir contratos versionados en `contracts/agent/v1/`; no duplicar modelos de mensajes ni acoplar el dominio a Tonic, Prost o Bollard.
- Rust estable, Cargo y Tokio para concurrencia asíncrona acotada; Tonic/Prost y TLS validado para gRPC; adaptador de PostgreSQL con SQL parametrizado, migraciones versionadas y transacciones ACID locales. Seleccionar librerías con mantenimiento, licencia y auditoría de dependencias comprobables.
- Documentar límites entre features y dependencias dirigidas hacia el dominio. Evitar abstracciones genéricas, crates separados o patrones que no reduzcan acoplamiento real.

## 5. Contratos, datos y compatibilidad

- Publicar y mantener OpenAPI, DTOs, errores normalizados, paginación y eventos WebSocket antes de que los consuma React. Versionar Protobuf junto a los contratos compartidos.
- Mantener `correlationId` e `incidentId` en REST, WebSocket, gRPC, logs y auditoría. Validar tamaño, versión, identidad y contenido de cada mensaje.
- Migrar el esquema PostgreSQL sin destruir datos. Migraciones SQL secuenciales y reversibles cuando sea viable; probarlas sobre bases desechables y documentar incompatibilidades. No permitir que dos backends escriban simultáneamente acciones de recuperación.
- Mantener incompatibilidades explícitas de esquemas de ONNX/features: si runtime, etiquetas, checksum o esquema no coinciden, el modelo queda desactivado y las acciones que dependan de él se bloquean.

## 6. Seguridad e identidad

- Roles AIOps `ADMIN` y `OPERADOR`, autorización server-side y bootstrap seguro de un solo uso, sin usuarios predeterminados. Access JWT de 15 minutos; refresh de 7 días con rotación y revocación familiar. Auth del laboratorio es independiente.
- OWASP Top 10:2025, consultas parametrizadas, validación de entrada, límites de tamaño y frecuencia, CSP/CORS/CSRF según aplique, validación de origen WebSocket, protección SSRF por allowlist, encabezados seguros, secretos fuera de Git y logs JSON correlacionados sin secretos.
- mTLS para agentes desplegados: verificar CA, identidad de servidor y vínculo certificado-agent; diseñar alta, rotación y revocación. No desactivar validación TLS ni exponer un puerto administrativo no autenticado.
- Firmar las políticas y órdenes autorizadas. Verificar firma, emisor, destino, versión, vigencia, permisos y evidencia en el agente. Rechazar replay, expiración, alteraciones, identidad desconocida y políticas obsoletas; deduplicación durable y tolerancia de reloj acotada.
- Denegar por defecto. Allowlist por identificador estable de destino, capacidad y acción; jamás aceptar shell arbitrario, imagen, argumento, ruta, URL o comando derivado de IA.
- Documentar amenazas de compromiso del agente/controlador, replay, escalada, pérdida de conectividad, abuso de recuperación y alteración de auditoría. Rust reduce riesgos de memoria, pero no elimina fallos lógicos o de dependencias.

## 7. Decisiones, recuperación y operación segura

Hasta superar los P0 de etapa 003 y recibir aprobación para activar etapa 004, la plataforma puede registrar y visualizar agentes, validar contratos y probar políticas sin conexión a actuadores. No ejecutar reinicios reales ni habilitar recuperación automática durante esta fase.

Cuando la activación esté autorizada, el MVP podrá inspeccionar salud/estado y reiniciar únicamente contenedores aprobados en allowlist; sin eliminar recursos, cambiar redes/volúmenes/imágenes ni admitir operaciones destructivas. Excluir componentes críticos de AIOps salvo política explícita y aprobación humana adecuada. Límite de dos reinicios por incidente, tres reintentos con backoff y cooldown de 60 segundos como máximo/configuración definida. El circuit breaker no cuenta como recuperación.

Agentes fuera de línea pueden conservar observaciones en una cola durable acotada. No ejecutar acciones locales offline salvo que una etapa aprobada defina política firmada, vigente y explícita; por ahora abstenerse. Al reconectar, reconciliar órdenes/resultados sin duplicar ejecución. Si no se puede verificar permisos, política o auditoría, bloquear nuevas acciones correctivas.

Docker rootless permanece en Ubuntu WSL2 y PostgreSQL AIOps y laboratorio son bases separadas. El backend no recibe un socket Docker ni lo expone por TCP público. Antes de activar un runtime deben validarse con evidencia límites cgroup y transporte autenticado desde Windows al servicio permitido. Si PostgreSQL AIOps falla, monitoreo/inferencia pueden continuar degradados, pero acciones que requieren permiso/auditoría se suspenden. Auditoría append-only lógica con retención de 365 días; historial operativo 90 días; respaldos diarios, retención de siete días y restauración semanal conforme a la etapa correspondiente.

## 8. Modelos e inferencia

El entrenamiento y evaluación quedan fuera de esta tarea y se ejecutan al final en el flujo ML definido por las etapas. No reentrenar, no sustituir modelos ni afirmar resultados inexistentes. Respetar separación independiente de evaluación, reporte por clase, checksum y CPU ONNX. La inferencia diagnóstica y predictiva solo puede integrarse después de que artefactos, esquema y compatibilidad sean validados. La decisión causal combina señales ML, mapa de dependencias y cronología; reportar causa probable, no causalidad demostrada.

Conservar exactamente los objetivos establecidos: diagnóstico macro-F1 ≥85%, recall de fallos ≥90% y predicción F1 ≥80%; ventana 30 s, horizonte 60 s, scrape 1 s, revisión humana desde confianza 70% y automatización solo considerada desde 90% más evidencia, permisos, política y auditoría válidos. No bajar umbrales ni usar salida ML como autorización suficiente.

## 9. Verificación e integración

- Unitarias de dominio y casos de uso: autorización, políticas, firmas, expiración, replay, identidad, deduplicación, límites y estados.
- Integración: API Rust y OpenAPI, WebSocket, PostgreSQL/migraciones, contrato gRPC/mTLS y, únicamente tras aprobación de etapa 004, Docker de laboratorio con contenedores desechables.
- Resiliencia: controlador/agent reiniciado, red intermitente, cola llena, disco o base no disponible, órdenes concurrentes y policy vencida. Verificar ausencia de doble ejecución y acciones no autorizadas.
- CI: `cargo fmt --all -- --check`, `cargo clippy --all-targets --all-features -- -D warnings`, `cargo test --all-features`, build release y auditoría de dependencias. Mantener build/tests React, laboratorio Spring, contratos, k6 y calidad vigentes; no atribuir resultados sin salida reproducible.
- Medir objetivos existentes: 100 VUs, HTTP p95 ≤500 ms, errores estrictamente <1%, detección ≤5 s y recuperación verificada ≤30 s en escenarios aplicables. Medir RPS, p50/p95/p99, latencia gRPC, CPU/RSS, arranque y recuperación con metodología y hardware registrados; separar tráfico nominal, caos inducido y tiempo humano. No inventar mejoras.
- Herramienta, secreto o entorno ausente se registra como BLOQUEADO con la causa exacta y la acción requerida. No ajustar umbrales para simular aprobación.

## 10. Integración multiagente y entrega

El agente principal coordina hasta siete subagentes concurrentes cuando existan tareas independientes, sujeto al límite real de la sesión. Asignar dominios/archivos sin solapamiento; acordar contratos antes de paralelizar; el integrador revisa todos los cambios. Frontend conserva propiedad de ambos clientes y backend de Rust AIOps, laboratorio Spring, ML, contratos, datos y CI. No editar archivos compartidos simultáneamente.

Una entrega de feature requiere código integrado, contratos aprobados, migraciones, configuración de ejemplo sin secretos, pruebas pertinentes, evidencias reproducibles, documentación de avance y commit semántico. Presentar comandos realmente ejecutados, resultados PASS/FAIL/NO EJECUTADO, bloqueos y riesgos. No declarar terminada la migración completa hasta que todos los P0 estén integrados y los umbrales realmente cumplidos.
