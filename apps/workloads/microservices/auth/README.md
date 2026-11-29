# Auth Quarkus

## Tabla de contenido

1. Resumen
2. Scope
3. Tecnologías usadas
4. Diagrama de flujo
5. Arquitectura de software
6. Instalación
7. Observaciones

## 1. Resumen

Microservicio de identidad del laboratorio. Permite crear el primer administrador mediante bootstrap de un solo uso, iniciar sesión, crear usuarios y consultar la identidad autenticada.

## 2. Scope

- Administra usuarios con roles `ADMIN` y `USER`.
- Emite JWT firmados con RS256 y vigencia de 15 minutos.
- Mantiene los datos y auditoría de Auth en el esquema `auth` de PostgreSQL.
- Publica las rutas de Auth, health y OpenAPI.
- No requiere Productos ni Pedidos para ejecutarse.

## 3. Tecnologías usadas

- Java 25
- Quarkus 3.40.1.2
- Maven Wrapper
- PostgreSQL con Hibernate ORM y Flyway
- REST con Jackson
- SmallRye JWT y jBCrypt
- SmallRye Health
- SmallRye OpenAPI
- Micrometer con Prometheus
- Logs JSON

## 4. Diagrama de flujo

```mermaid
flowchart LR
    Admin[Administrador] -->|Bootstrap| Auth[Auth Quarkus]
    User[Usuario] -->|Login| Auth
    Auth -->|JWT RS256| Client[Cliente]
    Client -->|Bearer token| Me[Consulta de identidad]
    Me --> Auth
```

## 5. Arquitectura de software

```mermaid
flowchart TD
    Controller[Presentación LabAuthController] --> Service[Aplicación LabAuthService]
    Service --> UserPort[Puerto LabUserRepository]
    Service --> BootstrapPort[Puerto LabBootstrapRepository]
    Service --> AuditPort[Puerto LabAuditRepository]
    Service --> HashPort[Puerto PasswordHasher]
    Service --> TokenPort[Puerto LabTokenIssuer]
    Service --> SecretPort[Puerto BootstrapSecretVerifier]
    UserPort --> UserAdapter[Adaptador JpaLabUserRepository]
    BootstrapPort --> BootstrapAdapter[Adaptador JpaLabBootstrapRepository]
    AuditPort --> AuditAdapter[Adaptador JpaLabAuditRepository]
    HashPort --> HashAdapter[Adaptador BCryptLabPasswordHasher]
    TokenPort --> TokenAdapter[Adaptador RsaLabTokenIssuer]
    SecretPort --> SecretAdapter[Adaptador FileBootstrapSecretVerifier]
    UserAdapter --> Database[PostgreSQL esquema auth]
    BootstrapAdapter --> Database
    AuditAdapter --> Database
    Shared[Módulos compartidos de errores salud y observabilidad] -.-> Controller
    Shared -.-> Service
```

## 6. Instalación

Requisitos: Windows, Java 25, Docker Desktop y los archivos locales de configuración y secretos.

Ejecuta los comandos desde la raíz del repositorio. En una instalación nueva, si `.env` todavía no existe, inicializa la configuración local una sola vez:

```powershell
.\tooling\scripts\Initialize-LocalSecrets.ps1
```

No vuelvas a ejecutar el inicializador si `.env` o los secretos ya existen. Después inicia Auth:

```powershell
.\tooling\scripts\Start-MicroservicesAuthQuarkus.ps1
```

El script inicia PostgreSQL del laboratorio mediante Compose y ejecuta Quarkus en modo desarrollo. Auth queda disponible en `http://127.0.0.1:18084`.

- Readiness: `http://127.0.0.1:18084/actuator/health/readiness`
- OpenAPI: `http://127.0.0.1:18084/actuator/openapi`
- Métricas: `http://127.0.0.1:18084/actuator/prometheus`

## 7. Observaciones

- El bootstrap requiere la clave local montada desde `.secrets/microservices-auth-bootstrap-key` y solo se puede consumir una vez.
- No existen cuentas ni contraseñas predeterminadas.
- El entorno de desarrollo usa el puerto `18084`. La imagen del servicio usa el puerto `18081`.
- La integración del JWT con Productos, Pedidos y el cliente React se valida en una etapa aparte.
- El código Spring original se conserva en `apps/laboratorio/auth` como referencia.
