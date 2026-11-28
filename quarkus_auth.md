# Migración de Auth a Quarkus

## Estado

Completada en el alcance del microservicio Auth: Quarkus es el destino de los scripts de inicio y construcción de su imagen; el módulo Spring Boot original se conserva intacto como base y respaldo. Se verificaron compilación, arranque aislado, contrato, persistencia y flujos HTTP propios de Auth. La aceptación del token desde Productos/Pedidos queda fuera de este alcance y requiere una integración posterior.

## Inventario actual

Auth tiene **1 feature**, `identity`, bajo el paquete raíz corto `lab`. Dentro se conserva la arquitectura modular: `lab.features.identity` con `domain`, `application/{ports,services}`, `infrastructure/{adapters,persistence}` y `presentation`; `lab.shared` contiene los módulos transversales. Se elimina únicamente el prefijo largo `ec.com.jeffersonmejia.laboratorio.auth`.

- Dominio: `LabUser`, `LabRole`, `LabIdentity`.
- Aplicación: `LabAuthService` y puertos segregados de usuarios, bootstrap, auditoría, hash de contraseñas, emisión de token y verificación del secreto.
- Infraestructura: persistencia JPA/Flyway, BCrypt, tokens RSA, carga de claves, seguridad y verificación de bootstrap.
- Presentación: `LabAuthController`.
- Contrato OpenAPI v1: bootstrap, login, creación de usuarios, identidad actual y health.

### Extensión SOLID — O

`LabAuthService` consume los puertos `LabUserRepository`, `LabBootstrapRepository`, `LabAuditRepository`, `PasswordHasher`, `LabTokenIssuer` y `BootstrapSecretVerifier`. Sus implementaciones JPA, BCrypt, RSA y de archivo son beans Quarkus `@DefaultBean`: nuevas implementaciones CDI de cada puerto pueden reemplazarlas sin modificar el caso de uso. Los defaults conservan el comportamiento actual.

### Sustituibilidad SOLID — L

Los contratos de esos puertos fijan resultados e invariantes para cualquier implementación: el repositorio conserva bloqueo/consumo atómico y semántica de usuario duplicado; el hasher devuelve `false` ante hash inválido; el emisor mantiene claims y expiración JWT publicados; el verificador rechaza fallos de lectura o secretos incorrectos. Los adaptadores predeterminados cumplen esos contratos, por lo que pueden sustituirse sin cambiar las reglas del servicio.

### Segregación de interfaces SOLID — I

`LabUserRepository` solo expone búsqueda y creación de usuarios; `LabBootstrapRepository` solo serializa y consume el bootstrap inicial; `LabAuditRepository` solo agrega eventos de auditoría. Las contrapartes JPA implementan cada puerto por separado, así un adaptador personalizado depende únicamente de las operaciones que necesita.

## Secuencia incremental

1. **Implementado:** proyecto Quarkus independiente del padre Spring Boot y puerto local temporal.
2. **Implementado en código:** health/readiness, configuración por entorno, secretos montados como archivos y headers transversales.
3. **Implementado:** dominio y casos de uso de identidad.
4. **Implementado en código:** JPA, transacciones, bloqueo de bootstrap y Flyway conservando V1.
5. **Implementado en código:** BCrypt, JWT RS256, bootstrap de un solo uso y roles ADMIN/USER.
6. **Implementado en código:** endpoints, problem+json, correlación, métricas y OpenAPI v1 copiado sin cambios.
7. **Implementado en código:** Dockerfile Quarkus y scripts de inicio/despliegue.

Cada parte se revisa antes de avanzar. Compilar no demuestra paridad funcional. No se migra Productos, Pedidos ni AIOps en este documento.

## Base Quarkus

Creada en `apps/laboratorio/auth_quarkus` como módulo Maven independiente del padre Spring Boot. Usa Quarkus 3.40.1.2 LTS, REST con JSON y SmallRye Health. Configura bind local a `127.0.0.1:18084` para no colisionar con Productos (`18082`) ni Pedidos (`18083`), ajustable con `LAB_AUTH_QUARKUS_SERVER_ADDRESS` y `LAB_AUTH_QUARKUS_SERVER_PORT`; la imagen configura `18081` para conservar el contrato del laboratorio.

## Validación

- Compilación dirigida `mvnw -f apps/laboratorio/auth_quarkus/pom.xml -DskipTests compile`: PASS.
- Empaquetado limpio Quarkus `mvnw -f apps/laboratorio/auth_quarkus/pom.xml clean package -DskipTests` tras organizar los 31 sources bajo `lab.features` y `lab.shared`: PASS; Surefire informó pruebas omitidas.
- Empaquetado limpio después de declarar los cuatro adaptadores como `@DefaultBean`: PASS; Quarkus augmentation completó y las pruebas siguieron omitidas.
- Empaquetado después de formalizar los contratos L en los puertos y hacer que el verificador falle cerrado ante errores de acceso al archivo: PASS; pruebas omitidas.
- Empaquetado tras separar persistencia de usuarios, bootstrap y auditoría en tres puertos/adaptadores: PASS; pruebas omitidas.
- Imagen Quarkus reconstruida con Java 25 y ejecutada en un contenedor rootless temporal aislado: PASS.
- Flyway aplicó V1 en una base PostgreSQL 18.7 temporal vacía; readiness respondió `UP`.
- OpenAPI respondió HTTP 200. Prometheus expuso heap, memoria y métricas activas/máximas del pool JDBC con `application="laboratory-auth"`; los nombres `hikaricp_*` conservan los selectores vigentes aunque Quarkus use Agroal.
- Sintaxis PowerShell de inicio/despliegue y XML del POM: PASS.
- SHA-256 comparado: OpenAPI v1 y Flyway V1 son idénticos a los de Spring Boot.
- Comparación estática de consumidores: issuer `laboratory-auth`, RS256, expiración de 900 s y claims `uid/name/role/roles` coinciden con Productos/Pedidos; el login coincide con `AccessTokenResponse` del cliente.
- Recorrido HTTP manual en Auth con PostgreSQL temporal: bootstrap con clave incorrecta `403`; primer ADMIN `201`; segundo bootstrap `409`; login inválido `401 problem+json`; login ADMIN `200` con JWT de 900 s; `/me` aceptó la firma y devolvió identidad ADMIN; ADMIN creó USER `201`; USER inició sesión `200`; USER no pudo crear cuentas `403 problem+json`; `/me` anónimo `401 problem+json`; `X-Correlation-Id` se conservó.
- Los contenedores e imagen de verificación y la base temporal se eliminaron al terminar. Los contenedores preexistentes no se modificaron.
- `git diff --check`: PASS; también se revisaron sintaxis PowerShell y POM XML.
- Suite automatizada del módulo Quarkus: NO EJECUTADA; no se añadieron pruebas.
- Aceptación del JWT desde Productos/Pedidos y flujo del cliente React: NO EJECUTADOS; requieren otros microservicios y quedan fuera del alcance de Auth.

## Pendiente para cerrar

Trabajo posterior fuera de este alcance: verificar que Productos/Pedidos acepten el JWT de Quarkus y completar el flujo del cliente React. La implementación standalone de Auth quedó verificada. Para Vite local, el proxy Auth puede apuntarse a `http://127.0.0.1:18084` mediante `LAB_AUTH_PROXY_TARGET`; la imagen desplegable conserva `18081`. Los contenedores preexistentes se mantienen intactos y no saludables mientras su PostgreSQL siga detenido. No retirar el código Spring Boot de respaldo sin una autorización específica.
