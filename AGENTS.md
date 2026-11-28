# AGENTS.md — Guía del proyecto

## 1. Misión

Construir y mantener una plataforma para observar sistemas distribuidos, detectar incidentes y apoyar su diagnóstico y recuperación. El repositorio también contiene un laboratorio de servicios distribuidos para validar autenticación, productos y pedidos en un entorno controlado.

## 2. Características del equipo

Valores consultados en Windows el 28 de noviembre de 2026. El espacio disponible corresponde a la unidad `C:` donde está el repositorio y puede cambiar con el uso.

| Recurso | Característica |
|---|---|
| Sistema operativo | Windows 11 Pro, compilación 26300 |
| CPU | Intel Core i7-10610U @ 1.80 GHz; 4 núcleos, 8 procesadores lógicos |
| RAM | 32 GB instalados (31,7 GiB visibles para Windows) |
| Disco disponible | 76,93 GB en `C:` |

## 3. Tecnologías usadas

Versiones declaradas por el proyecto o consultadas en el entorno local. Las dependencias con rangos se identifican como tales; para reproducir versiones resueltas, consultar los archivos lock del área correspondiente.

| Tecnología | Versión exacta / requisito | Uso |
|---|---|---|
| Rust | toolchain estable; MSRV 1.88; local 1.100.0 | Backend y agentes de HealOps (`apps/healops/server`) |
| Axum | 0.8.9 | API HTTP del backend Rust |
| Java | 25 requerido por Maven; local 21.0.13 | Servicios del laboratorio; instalar Java 25 para compilar el reactor completo |
| Spring Boot | 4.1.2 | Productos y pedidos del laboratorio |
| Quarkus | 3.40.1.2 | Servicio Auth del laboratorio |
| PostgreSQL | imagen `18.7-bookworm` | Persistencia local, segregada entre HealOps y laboratorio |
| React / React DOM | 19.3.1 | Clientes web |
| TypeScript | 7.0.2 | Tipado de los clientes web |
| Vite | 8.3.8 | Desarrollo y empaquetado web |
| Node.js / npm | local 24.20.0 / 11.19.0 | Herramientas web y validación de commits |
| Python | local 3.12.10; ML requiere `>=3.11,<3.14` | Herramientas y modelos en `apps/workloads/model` |
| Docker CLI | local 29.8.0 | Administración de contenedores de bases y workloads |
| Commitlint | 21.3.0 | Validación de mensajes Conventional Commits |

## 4. Arquitectura de software

- **HealOps:** cliente React y backend Rust para observabilidad, diagnóstico y operaciones sobre servicios distribuidos.
- **Laboratorio:** servicios independientes de Auth (Quarkus), Productos y Pedidos (Spring Boot), con sus clientes y bases de datos.
- **Modelo:** código y dependencias de ML agrupados en `apps/workloads/model`; su ejecución se realiza solo cuando se solicita expresamente.
- **Infraestructura:** Compose, inicialización de bases y configuración de observabilidad en `infrastructure/`.
- Mantener cada workload dentro de su área y respetar los contratos entre componentes. Consultar `README.md` y los manifiestos cercanos antes de cambiar límites o tecnologías.

## 5. Diagrama de flujo

```mermaid
flowchart LR
    Telemetria[Servicios y telemetría] --> HealOps[HealOps: observar y diagnosticar]
    Modelo[Modelo ML, si aplica] --> HealOps
    HealOps --> Operador[Operador revisa evidencia]
    Operador --> Accion[Recuperación autorizada]
    Lab[Laboratorio: Auth, Productos y Pedidos] --> Bases[(PostgreSQL)]
    Infra[Compose y observabilidad] -. ejecuta y supervisa .-> HealOps
    Infra -. ejecuta y supervisa .-> Lab
```

## 6. Uso del script de Git en Python y Commitlint

- Para crear commits, usar únicamente el flujo automatizado `python scripts/git/commit.py`, desde la raíz del repositorio y sin parámetros. Resume cambios preparados y no preparados, ofrece modo Manual o Agent, valida el mensaje con Commitlint y confirma únicamente los cambios ya preparados después de pedir confirmación dentro del propio script.
- Preparar solo los archivos del cambio que se va a confirmar. No sustituir el flujo por `git commit` directo, no omitir hooks y no incluir cambios ajenos.
- Los mensajes siguen Conventional Commits, por ejemplo `docs: actualizar guía del proyecto`. El workflow `.github/workflows/commitlint.yml` valida commits en PR hacia `main` y en `main`.
- No hacer push ni merge sin instrucción aplicable. No crear commits como parte de una edición documental salvo que se solicite.

## 7. Uso de `rg`, `Get-Content` y `apply_patch`

- Usar `rg` y `rg --files` para buscar texto y localizar archivos con rapidez.
- Para lecturas breves o secciones concretas, preferir `rg -n` o `Get-Content` con selección acotada.
- Para lecturas más extensas, usar `Get-Content -Raw` cuando el archivo completo aporte contexto; evitar volcar archivos grandes que no sean pertinentes.
- Usar `apply_patch` para modificaciones pequeñas y localizadas. Revisar el diff después de editar y conservar cambios previos del usuario.
