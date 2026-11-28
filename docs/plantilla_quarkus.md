# Plantilla para migrar un microservicio a Quarkus

Guía reutilizable para migrar un servicio del laboratorio desde Spring Boot a Quarkus. Completar los valores entre corchetes antes de iniciar. Trabajar únicamente en el servicio indicado y conservar el módulo Spring como referencia hasta que la migración tenga evidencia suficiente.

## Tabla de contenido

1. Objetivo y alcance
2. Datos del servicio
3. Inventario previo
4. Arquitectura objetivo
5. Contratos y compatibilidad
6. Seguridad y configuración
7. Persistencia
8. Observabilidad y operación
9. Plan incremental
10. Validación y evidencia
11. Errores que debemos evitar
12. Criterios de cierre

## 1. Objetivo y alcance

Migrar **[nombre del servicio]** de Spring Boot a Quarkus, conservando su comportamiento y contratos existentes.

Incluye:

- [Funciones incluidas]
- [Persistencia y migraciones]
- [Seguridad propia del servicio]
- [Configuración, observabilidad y despliegue]

Fuera de alcance:

- Cambios en otros microservicios
- Cambios en AIOps
- Cambios de contrato no aprobados
- Eliminación del módulo Spring original

## 2. Datos del servicio

| Dato | Valor confirmado |
| --- | --- |
| Módulo Spring | `apps/laboratorio/[servicio]` |
| Módulo Quarkus | `apps/laboratorio/[servicio]_quarkus` |
| Paquete raíz | `lab` |
| Feature principal | `[feature]` |
| Puerto local | `[puerto]` |
| Puerto de contenedor | `[puerto]` |
| Base y esquema | `[base y esquema]` |
| Contrato OpenAPI | `[ruta del contrato]` |

Confirmar las rutas, puertos y nombres con los archivos existentes. No completar esta tabla con supuestos.

## 3. Inventario previo

Antes de editar, registrar los elementos existentes del servicio Spring:

- Controladores y rutas HTTP
- DTO, validaciones y formato de errores
- Casos de uso, reglas de negocio y roles
- Entidades, repositorios y límites transaccionales
- Migraciones SQL y esquema de base de datos
- Configuración local, de pruebas y de despliegue
- Contratos OpenAPI y consumidores conocidos
- Health, métricas, logs y correlación de solicitudes
- Dockerfile y scripts que construyen, inician o verifican el servicio
- Pruebas existentes y comandos que las ejecutan

Guardar una tabla de correspondencia entre cada pieza Spring y su destino Quarkus. Distinguir código existente de cambios nuevos.

## 4. Arquitectura objetivo

Usar un módulo Quarkus independiente del padre Maven Spring cuando así lo requiera la estructura actual del repositorio.

Mantener el paquete raíz corto `lab` y organizar el código del servicio así:

```text
lab
├── features
│   └── [feature]
│       ├── domain
│       ├── application
│       │   ├── ports
│       │   └── services
│       ├── infrastructure
│       │   ├── adapters
│       │   └── persistence
│       └── presentation
└── shared
    ├── configuration
    ├── error
    ├── health
    └── observability
```

Crear solo las carpetas que necesite el servicio. No añadir niveles de paquetes por país, organización, laboratorio o nombre del servicio antes de `lab`.

El dominio no debe depender de Quarkus, HTTP, SQL ni persistencia. Los casos de uso dependen de puertos. La infraestructura implementa esos puertos y la presentación traduce el protocolo HTTP.

## 5. Contratos y compatibilidad

- Usar el OpenAPI existente como fuente de verdad.
- Conservar rutas, métodos, códigos HTTP, nombres de campos, validaciones y errores.
- Copiar el contrato versionado sin cambios si la migración no modifica el contrato.
- Si un cambio es necesario, documentar la diferencia y su motivo antes de implementarlo.
- Revisar consumidores del servicio para identificar headers, claims, formatos y tiempos esperados.
- No considerar que el servicio es compatible solo porque inicia o compila.

## 6. Seguridad y configuración

- Mantener la autenticación y autorización que corresponden al servicio.
- Verificar algoritmo, emisor, audiencia, roles, claims y expiración de tokens con consumidores reales o configuración existente.
- No crear usuarios, claves, contraseñas ni valores secretos predeterminados.
- Leer secretos desde los mecanismos locales ya establecidos.
- Mantener CORS, límites de solicitudes, validación y cabeceras conforme a la configuración existente.
- Definir y comprobar el nombre de cada variable de entorno en Quarkus y en cada script que inicia o despliega el servicio.
- Documentar por separado bind local, puerto de desarrollo y puerto del contenedor.

## 7. Persistencia

- Confirmar motor, base, esquema, usuario y permisos existentes.
- Preservar el contenido y el orden de las migraciones SQL.
- Verificar transacciones, restricciones, índices y bloqueos con la implementación real.
- No cambiar el esquema ni los datos para acomodar una diferencia del framework sin justificarla.
- Usar PostgreSQL y Flyway si son las herramientas existentes del servicio.
- Comprobar readiness contra la base real del entorno de verificación.

## 8. Observabilidad y operación

Conservar los contratos operativos que usa el laboratorio:

- Ruta de readiness y estado de dependencias
- OpenAPI publicado
- Métricas Prometheus y nombres consultados por los paneles
- Logs JSON sin secretos
- Correlation ID de entrada y salida
- Tags de aplicación y límites de heap observados
- Imagen, usuario, puertos, montajes y secretos del contenedor

Actualizar solo los scripts que realmente usan el servicio migrado. Mantener los servicios vecinos sin cambios y evitar reconstruir o reiniciar toda la plataforma para validar un único microservicio.

## 9. Plan incremental

Completar y revisar cada paso antes del siguiente:

1. Inventario y tabla de correspondencia
2. Esqueleto Quarkus y configuración mínima
3. Dominio y puertos de aplicación
4. Casos de uso
5. Persistencia y migraciones
6. Adaptadores de seguridad e integraciones
7. Controladores y errores HTTP
8. Health, métricas, logs y correlación
9. OpenAPI, Dockerfile y scripts del servicio
10. Validación de compatibilidad y documentación

Mantener cada cambio pequeño y revisable. Registrar comandos y resultados reales. No mezclar una refactorización general con la migración.

## 10. Validación y evidencia

Definir los comandos antes de ejecutarlos y usar únicamente las verificaciones autorizadas para la tarea.

| Verificación | Resultado | Evidencia |
| --- | --- | --- |
| Compilación del módulo Quarkus | [Pendiente] | [Comando y salida] |
| Migraciones en base vacía | [Pendiente] | [Versión aplicada] |
| Rutas y respuestas HTTP | [Pendiente] | [Resultados observados] |
| OpenAPI | [Pendiente] | [Comparación] |
| Autenticación y autorización | [Pendiente] | [Casos observados] |
| Readiness y dependencias | [Pendiente] | [Respuesta observada] |
| Métricas y logs | [Pendiente] | [Muestras observadas] |
| Imagen y scripts operativos | [Pendiente] | [Comandos y salida] |

Separar compilación, pruebas automatizadas, recorridos HTTP y compatibilidad con consumidores. No declarar una verificación como aprobada sin salida o evidencia comprobable. Si una validación no se ejecutó, dejarla explícitamente pendiente.

## 11. Errores que debemos evitar

- **Paquete demasiado profundo:** iniciar directamente en `lab` y mantener dentro `features` y `shared`.
- **Implementar antes de inventariar:** primero mapear rutas, datos, reglas y consumidores para no descubrir incompatibilidades al final.
- **Confiar solo en compilación:** verificar contratos, persistencia y respuestas HTTP por separado.
- **Cambiar OpenAPI sin querer:** comparar el archivo de contrato antes y después.
- **Mover demasiadas piezas a la vez:** avanzar en pasos pequeños para localizar rápido una regresión.
- **Olvidar la configuración de ejecución:** revisar en conjunto `application.properties`, Dockerfile, Compose y scripts de inicio y despliegue.
- **Confundir puertos:** dejar explícitos los puertos local y de contenedor en la configuración y documentación.
- **Asumir interoperabilidad JWT:** validar claims, algoritmo, emisor y roles que esperan los consumidores.
- **Repetir lógica transversal:** revisar primero `shared` y las convenciones existentes del laboratorio.
- **Crear capas o puertos sin necesidad:** cada abstracción debe responder a una regla del dominio o a un punto real de sustitución.
- **Ampliar el alcance:** no editar Productos, Pedidos, AIOps ni herramientas compartidas salvo que sean imprescindibles y estén dentro de la solicitud.
- **Borrar el respaldo Spring demasiado pronto:** conservarlo hasta completar la paridad requerida y recibir una solicitud explícita para retirarlo.
- **Afirmar resultados no observados:** registrar solamente comandos ejecutados y salidas disponibles.

## 12. Criterios de cierre

- [ ] La estructura comienza en `lab` y refleja solo las capas necesarias.
- [ ] Las funciones incluidas tienen correspondencia con el servicio Spring.
- [ ] Los contratos publicados conservan compatibilidad o documentan cambios aprobados.
- [ ] La persistencia y sus migraciones se verificaron.
- [ ] La seguridad y configuración se verificaron con evidencia.
- [ ] Los mecanismos de health y observabilidad funcionan en el entorno objetivo.
- [ ] Los scripts modificados apuntan al módulo Quarkus correcto.
- [ ] El código Spring permanece disponible como respaldo.
- [ ] Las validaciones no ejecutadas están identificadas como pendientes.
- [ ] La documentación describe el estado confirmado sin atribuir evidencia inexistente.

## Notas de esta migración

- Base de referencia: `apps/laboratorio/auth_quarkus`.
- Registro específico de Auth: `quarkus_auth.md`.
- Decisión general del laboratorio: `quarkus.md`.
- Completar aquí los aprendizajes nuevos de cada migración para mejorar esta plantilla.
