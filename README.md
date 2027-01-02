<div align="center">

<img src="https://api.iconify.design/lucide/activity.svg?color=%230078D4" width="72" height="72" alt="Logo de HealOps">

# HealOps

**Plataforma autónoma de observabilidad, diagnóstico y recuperación para sistemas distribuidos**

Observa sistemas distribuidos en vivo, diagnostica anomalías mediante reglas deterministas y modelos ONNX, ejecuta pruebas controladas de carga y caos, y coordina recuperaciones autorizadas junto a un entorno de microservicios de autenticación, productos y pedidos.

[![Rust](https://img.shields.io/badge/Rust-1.88%2B-000000?logo=rust&logoColor=white)](https://www.rust-lang.org/)
[![Axum](https://img.shields.io/badge/Axum-0.8.9-CE412B?logo=rust&logoColor=white)](https://github.com/tokio-rs/axum)
[![React](https://img.shields.io/badge/React-19-61DAFB?logo=react&logoColor=black)](https://react.dev/)
[![TypeScript](https://img.shields.io/badge/TypeScript-7-3178C6?logo=typescript&logoColor=white)](https://www.typescriptlang.org/)
[![Vite](https://img.shields.io/badge/Vite-8-646CFF?logo=vite&logoColor=white)](https://vite.dev/)
[![Java](https://img.shields.io/badge/Java-21-ED8B00?logo=openjdk&logoColor=white)](https://openjdk.org/)
[![Quarkus](https://img.shields.io/badge/Quarkus-3.40.1.2-4695EB?logo=quarkus&logoColor=white)](https://quarkus.io/)
[![Spring Boot](https://img.shields.io/badge/Spring_Boot-4.1.2-6DB33F?logo=springboot&logoColor=white)](https://spring.io/projects/spring-boot)
[![PostgreSQL](https://img.shields.io/badge/PostgreSQL-18.7-4169E1?logo=postgresql&logoColor=white)](https://www.postgresql.org/)
[![Docker](https://img.shields.io/badge/Docker-Compose-2496ED?logo=docker&logoColor=white)](https://www.docker.com/)
[![Python](https://img.shields.io/badge/Python-3.11%E2%80%933.13-3776AB?logo=python&logoColor=white)](https://www.python.org/)

[Descripción general](#overview) | [Arquitectura](#architecture) | [Inicio rápido](#quick-start) | [CLI del proyecto](#workspace-cli) | [Carga ML](#ml-workload) | [Flujo de entrega](#delivery-pipeline)

</div>

---

> [!TIP]
> Levanta todo el entorno local con un solo comando, incluyendo bases de datos, NATS, microservicios, el backend de HealOps y la interfaz web en `http://127.0.0.1:5173/`.
> ```powershell
> .\tool         # Menú interactivo del proyecto
> .\tool up      # Inicia toda la plataforma local
> .\tool down    # Detiene los contenedores de Docker y conserva los volúmenes
> ```
> Ejecuta `.\tool` en Windows o `./tool` en Git Bash, WSL y Linux desde la raíz del repositorio. El lanzador compila `tools/target/release/tool` automáticamente en la primera ejecución.

---

<a id="overview"></a>
## 1. <img src="https://api.iconify.design/lucide/compass.svg?color=%230078D4" width="26" height="26" align="center" alt=""> Descripción general

Este monorepo reúne la plataforma HealOps, un conjunto controlado de microservicios, la infraestructura local de observabilidad y un pipeline opcional de machine learning.

| | Área | Descripción |
|:-:|---|---|
| <img src="https://api.iconify.design/lucide/activity.svg?color=%230078D4" width="20" height="20" alt=""> | **HealOps** | Backend en Rust y cliente web en React para observabilidad en vivo, diagnóstico de incidentes, pruebas de carga, auditoría y control de acceso por roles. |
| <img src="https://api.iconify.design/lucide/flask-conical.svg?color=%230078D4" width="20" height="20" alt=""> | **Microservicios** | Auth desarrollado con Quarkus, junto a Products y Orders en Spring Boot para validar tráfico real y escenarios de fallo controlados. |
| <img src="https://api.iconify.design/lucide/brain.svg?color=%230078D4" width="20" height="20" alt=""> | **Carga ML** | Entrenamiento local o en Google Colab de modelos ONNX para diagnóstico y predicción de incidentes a 60 segundos usando telemetría real de RCAEval y muestras en vivo de HealOps. |

---

<a id="architecture"></a>
## 2. <img src="https://api.iconify.design/lucide/network.svg?color=%230078D4" width="26" height="26" align="center" alt=""> Arquitectura

```mermaid
flowchart LR
    subgraph HealOps
        HC[HealOps Client<br/>React] --> HS[HealOps Server<br/>Rust y Axum]
        HS --> HDB[(HealOps DB<br/>PostgreSQL)]
    end

    subgraph Microservicios
        AUTH[Auth<br/>Quarkus] --> LDB[(Microservices DB<br/>PostgreSQL)]
        PROD[Products<br/>Spring Boot] --> LDB
        ORD[Orders<br/>Spring Boot] --> LDB
    end

    subgraph Observabilidad
        PROM[Prometheus] --> GRAF[Grafana]
    end

    PROM -.->|observa| Microservicios
    PROM -.->|observa| HS
```

### 2.1. Estructura del repositorio

| | Ruta | Responsabilidad |
|:-:|---|---|
| <img src="https://api.iconify.design/simple-icons/rust.svg?color=%23CE412B" width="20" height="20" alt=""> | `apps/healops/server/` | API de HealOps en Rust, motor de reglas, inferencia ONNX y planificador de entrenamiento. |
| <img src="https://api.iconify.design/simple-icons/react.svg?color=%2361DAFB" width="20" height="20" alt=""> | `apps/healops/client/` | Interfaz web de HealOps en React. |
| <img src="https://api.iconify.design/lucide/file-text.svg?color=%230078D4" width="20" height="20" alt=""> | `apps/healops/contracts/` | Contratos compartidos de OpenAPI y eventos. |
| <img src="https://api.iconify.design/lucide/lock.svg?color=%230078D4" width="20" height="20" alt=""> | `apps/workloads/microservices/auth/` | Servicio de autenticación en Quarkus. |
| <img src="https://api.iconify.design/lucide/package.svg?color=%230078D4" width="20" height="20" alt=""> | `apps/workloads/microservices/products/` | Servicio de productos en Spring Boot. |
| <img src="https://api.iconify.design/lucide/receipt.svg?color=%230078D4" width="20" height="20" alt=""> | `apps/workloads/microservices/orders/` | Servicio de pedidos en Spring Boot. |
| <img src="https://api.iconify.design/lucide/brain.svg?color=%230078D4" width="20" height="20" alt=""> | `apps/workloads/ml/` | Scripts de entrenamiento, evaluación y exportación ONNX. |
| <img src="https://api.iconify.design/simple-icons/docker.svg?color=%232496ED" width="20" height="20" alt=""> | `infrastructure/` | Configuración de PostgreSQL, Prometheus, Grafana, Traefik, CrowdSec y Terraform. |
| <img src="https://api.iconify.design/lucide/terminal.svg?color=%230078D4" width="20" height="20" alt=""> | `tools/` | CLI `tool` en Rust para inicialización, arranque, flujos Git, calidad y ML. |
| <img src="https://api.iconify.design/lucide/clipboard-check.svg?color=%230078D4" width="20" height="20" alt=""> | `quality/` | Recursos de verificación de integración y rendimiento. |

### 2.2. Stack tecnológico

| | Componente | Tecnologías |
|:-:|---|---|
| <img src="https://api.iconify.design/simple-icons/rust.svg?color=%23CE412B" width="20" height="20" alt=""> | **HealOps** | Rust estable 1.88+, Axum 0.8.9, React 19, TypeScript 7, Vite 8 |
| <img src="https://api.iconify.design/simple-icons/openjdk.svg?color=%23ED8B00" width="20" height="20" alt=""> | **Microservicios** | Java 21, Quarkus 3.40.1.2, Spring Boot 4.1.2 |
| <img src="https://api.iconify.design/simple-icons/postgresql.svg?color=%234169E1" width="20" height="20" alt=""> | **Persistencia** | PostgreSQL 18.7 con instancias separadas para HealOps y microservicios |
| <img src="https://api.iconify.design/simple-icons/docker.svg?color=%232496ED" width="20" height="20" alt=""> | **Infraestructura** | Docker Compose, NATS, Prometheus, Loki, Grafana, Traefik, CrowdSec |
| <img src="https://api.iconify.design/simple-icons/python.svg?color=%233776AB" width="20" height="20" alt=""> | **Carga ML** | Python `>=3.11,<3.14`, scikit-learn, ONNX Runtime, uv |

---

<a id="quick-start"></a>
## 3. <img src="https://api.iconify.design/lucide/rocket.svg?color=%230078D4" width="26" height="26" align="center" alt=""> Inicio rápido

### 3.1. Prerrequisitos

Instala Rust estable y Cargo, Docker Desktop, Java 21 y Node.js con pnpm. Python 3.11 a 3.13 solo es necesario si ejecutas el entorno ML en local.

### 3.2. Inicializar secretos locales una sola vez

```powershell
.\tool bootstrap init
```

> [!IMPORTANT]
> El inicializador evita sobrescribir configuraciones o secretos existentes para proteger el acceso a las bases de datos locales.

### 3.3. Iniciar todo el entorno

```powershell
.\tool up
```

Para detener los contenedores de Docker sin eliminar los volúmenes ni el estado local:

```powershell
.\tool down
```

> [!NOTE]
> Los modelos ONNX entrenados, sus manifiestos y los datasets se conservan en `.local/training-artifacts`. Al arrancar, el backend recarga automáticamente los artefactos `.onnx` existentes.

---

<a id="workspace-cli"></a>
## 4. <img src="https://api.iconify.design/lucide/terminal-square.svg?color=%230078D4" width="26" height="26" align="center" alt=""> CLI del proyecto

Todas las operaciones locales del repositorio están unificadas en el CLI de Rust ubicado en [`tools/`](tools/). Ejecuta `.\tool --help` en Windows o `./tool --help` en terminales Unix desde la raíz del repositorio.

```powershell
.\tool --help
.\tool up
.\tool down
.\tool bootstrap init
.\tool platform start
.\tool microservices start products
.\tool quality changed --dry-run
.\tool quality doctor
.\tool quality docs-check
.\tool repo status
.\tool git commit
```

---

<a id="ml-workload"></a>
## 5. <img src="https://api.iconify.design/lucide/brain.svg?color=%230078D4" width="26" height="26" align="center" alt=""> Carga ML

El código de entrenamiento, evaluación y validación de modelos vive en `apps/workloads/ml/`. El reentrenamiento automático se ejecuta mediante Google Colab CLI combinando telemetría real de RCAEval con muestras ponderadas en vivo de HealOps y etiquetas verificadas del Laboratorio.

Consulta [`apps/workloads/ml/README.md`](apps/workloads/ml/README.md) para ver la configuración local en Python y los detalles de evaluación.

---

<a id="delivery-pipeline"></a>
## 6. <img src="https://api.iconify.design/lucide/git-branch.svg?color=%230078D4" width="26" height="26" align="center" alt=""> Flujo de entrega

Los cambios comienzan en ramas cortas `feature/<name>` o en `dev`, y se promueven automáticamente por `staging` hasta `main` una vez superadas las validaciones de CI requeridas.

```mermaid
flowchart LR
    Feature["feature/*"] -->|Pull request| DevChecks["commitlint.yml<br/>quality.yml<br/>security.yml"]
    DevChecks --> Dev["dev"]
    Dev -->|promote.yml| StagingChecks["quality.yml<br/>security.yml<br/>staging.yml"]
    StagingChecks --> Staging["staging"]
    Staging -->|promote.yml| MainChecks["quality.yml<br/>security.yml<br/>production.yml"]
    MainChecks --> Main["main"]
    Main -->|Release v1.0.0| Release[Release versionado]
```

| | Workflow | Alcance |
|:-:|---|---|
| <img src="https://api.iconify.design/simple-icons/githubactions.svg?color=%232088FF" width="20" height="20" alt=""> | `quality.yml` | Formato, Clippy y pruebas en Rust, verificación en Java, lint, pruebas y build del frontend, y pruebas unitarias de ML. |
| <img src="https://api.iconify.design/lucide/shield.svg?color=%230078D4" width="20" height="20" alt=""> | `security.yml` | Escaneo de secretos y detección de vulnerabilidades en dependencias. |
| <img src="https://api.iconify.design/lucide/package-check.svg?color=%230078D4" width="20" height="20" alt=""> | `staging.yml` y `production.yml` | Generación de artefactos con checksum en staging, verificación en producción y publicación de release en `main`. |

---

<div align="center">

Construido con Rust, Java, React y Python.

</div>
