# Plataforma de desarrollo

## Versiones observadas

| Componente | Versión | Fuente reproducible |
|---|---|---|
| Windows | Windows 11 x64, host de desarrollo | Entorno de trabajo y salida de Maven |
| Java | Microsoft OpenJDK 25.0.5 LTS | `java -version` |
| Maven instalado | 3.10.0 | `mvn -version` |
| Maven Wrapper | 3.9.12; wrapper 3.3.4 | `.mvn/wrapper/maven-wrapper.properties` |
| Spring Boot | 4.1.2 | `pom.xml` y salida de Maven |
| Node.js / npm | 24.20.0 / 11.19.0 | `node --version`, `npm --version` |
| React / Vite / TypeScript | 19.3.1 / 8.3.8 / 7.0.2 | `aiops/client/package-lock.json` |
| PostgreSQL | 18.7 en ambas instancias de Docker Desktop | `SHOW server_version` en cada instancia |
| Docker Desktop Engine / Compose | 29.8.0 / 5.5.1 | `docker --version`, `docker compose version` |
| Docker Engine rootless en WSL | 29.9.3, Ubuntu 26.04.1, cgroup v2 | `docker info`; `SecurityOptions` incluye `rootless` |

Spring Boot 4.1.2 es compatible con Java 25 según [sus requisitos oficiales](https://docs.spring.io/spring-boot/system-requirements.html). PostgreSQL 18.7 es una versión soportada; el [proyecto PostgreSQL](https://www.postgresql.org/support/versioning/) publica su ventana de soporte. Estas versiones se revisan al actualizar dependencias.

## Servicios de datos locales

`compose.yaml` declara solo las dos instancias PostgreSQL requeridas. Docker Desktop publica `aiops_db` y el servidor del laboratorio en `127.0.0.1:55432` y `127.0.0.1:55433`. Cada contenedor tiene límite de 1 CPU, 1 GiB y 100 procesos; PostgreSQL limita a 80 conexiones, `statement_timeout` 5 s, `lock_timeout` 2 s e inactividad en transacción 60 s. Los valores tienen defaults editables en `.env`.

Las credenciales locales viven en `.env` y `.secrets/`, ambas rutas ignoradas por Git. `scripts/Initialize-LocalSecrets.ps1` genera valores criptográficos una sola vez y se detiene si ya existen archivos, para no reemplazar credenciales o perder acceso a volúmenes. La instancia de laboratorio crea `auth_db`, `products_db`, `orders_db` con roles de propietario exclusivos; la instancia AIOps contiene `aiops_db` y `aiops_app`.

## Límites y validaciones de WSL

Docker Desktop ejecuta PostgreSQL. WSL rootless se reserva para el laboratorio; el repositorio y los builds permanecen en Windows. La lectura de cgroups del servicio Docker mostró límites parentales ilimitados; se comprobó un contenedor rootless con `--cpus=0.5 --memory=128m --pids-limit=64`, que observó `cpu.max=50000 100000`, `memory.max=134217728` y `pids.max=64`. No había listeners en los puertos Docker TCP 2375/2376.

No hay Recovery Executor todavía. Por eso su canal autenticado entre Windows y WSL **sigue sin verificarse**, y WSL no se considera un executor operativo desde el backend. Esa prueba queda antes de habilitar recuperación, cuando la etapa 004 implemente el proceso aislado.
