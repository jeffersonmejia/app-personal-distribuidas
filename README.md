<div align="center">

<img src="https://api.iconify.design/lucide/activity.svg?color=%230078D4" width="72" height="72" alt="HealOps logo">

# HealOps

**Autonomous Distributed Systems Diagnosis and Recovery Platform**

Observe distributed systems, diagnose anomalies with deterministic rules and ONNX models, run controlled load and chaos tests, and coordinate authorized recovery alongside a microservices suite for authentication, products, and orders.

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

[Overview](#overview) | [Architecture](#architecture) | [Quick start](#quick-start) | [Workspace CLI](#workspace-cli) | [ML workload](#ml-workload) | [Delivery pipeline](#delivery-pipeline)

</div>

---

> [!TIP]
> Start the full local stack in one command, including databases, NATS, microservices, the HealOps backend, and the web client at `http://127.0.0.1:5173/`.
> ```powershell
> .\tool         # Interactive workspace menu
> .\tool up      # Start the full local stack
> .\tool down    # Stop local Docker containers and preserve volumes
> ```
> Run `.\tool` on Windows or `./tool` on Git Bash, WSL, and Linux from the repository root. The launcher compiles `tools/target/release/tool` automatically on first run.

---

<a id="overview"></a>
## 1. <img src="https://api.iconify.design/lucide/compass.svg?color=%230078D4" width="26" height="26" align="center" alt=""> Overview

This monorepo groups the HealOps platform, a controlled microservices workload, local observability infrastructure, and an optional machine learning pipeline.

| | Area | Description |
|:-:|---|---|
| <img src="https://api.iconify.design/lucide/activity.svg?color=%230078D4" width="20" height="20" alt=""> | **HealOps** | Rust backend and React web client for live observability, incident diagnosis, load testing, audit logs, and role-based access. |
| <img src="https://api.iconify.design/lucide/flask-conical.svg?color=%230078D4" width="20" height="20" alt=""> | **Microservices** | Auth built with Quarkus, plus Products and Orders built with Spring Boot for realistic service traffic and fault scenarios. |
| <img src="https://api.iconify.design/lucide/brain.svg?color=%230078D4" width="20" height="20" alt=""> | **ML workload** | Offline and Colab training for diagnosis and 60-second incident prediction ONNX models using RCAEval real telemetry and live HealOps samples. |

---

<a id="architecture"></a>
## 2. <img src="https://api.iconify.design/lucide/network.svg?color=%230078D4" width="26" height="26" align="center" alt=""> Architecture

```mermaid
flowchart LR
    subgraph HealOps
        HC[HealOps Client<br/>React] --> HS[HealOps Server<br/>Rust and Axum]
        HS --> HDB[(HealOps DB<br/>PostgreSQL)]
    end

    subgraph Microservices
        AUTH[Auth<br/>Quarkus] --> LDB[(Microservices DB<br/>PostgreSQL)]
        PROD[Products<br/>Spring Boot] --> LDB
        ORD[Orders<br/>Spring Boot] --> LDB
    end

    subgraph Observability
        PROM[Prometheus] --> GRAF[Grafana]
    end

    PROM -.->|observes| Microservices
    PROM -.->|observes| HS
```

### 2.1. Repository layout

| | Path | Responsibility |
|:-:|---|---|
| <img src="https://api.iconify.design/simple-icons/rust.svg?color=%23CE412B" width="20" height="20" alt=""> | `apps/healops/server/` | HealOps Rust API, rule engine, ONNX inference, and training scheduler. |
| <img src="https://api.iconify.design/simple-icons/react.svg?color=%2361DAFB" width="20" height="20" alt=""> | `apps/healops/client/` | HealOps React web interface. |
| <img src="https://api.iconify.design/lucide/file-text.svg?color=%230078D4" width="20" height="20" alt=""> | `apps/healops/contracts/` | Shared OpenAPI and event contracts. |
| <img src="https://api.iconify.design/lucide/lock.svg?color=%230078D4" width="20" height="20" alt=""> | `apps/workloads/microservices/auth/` | Authentication service in Quarkus. |
| <img src="https://api.iconify.design/lucide/package.svg?color=%230078D4" width="20" height="20" alt=""> | `apps/workloads/microservices/products/` | Products service in Spring Boot. |
| <img src="https://api.iconify.design/lucide/receipt.svg?color=%230078D4" width="20" height="20" alt=""> | `apps/workloads/microservices/orders/` | Orders service in Spring Boot. |
| <img src="https://api.iconify.design/lucide/brain.svg?color=%230078D4" width="20" height="20" alt=""> | `apps/workloads/ml/` | Model training, evaluation, and ONNX export scripts. |
| <img src="https://api.iconify.design/simple-icons/docker.svg?color=%232496ED" width="20" height="20" alt=""> | `infrastructure/` | PostgreSQL, Prometheus, Grafana, Traefik, CrowdSec, and Terraform configuration. |
| <img src="https://api.iconify.design/lucide/terminal.svg?color=%230078D4" width="20" height="20" alt=""> | `tools/` | Rust `tool` CLI for local setup, startup, Git workflows, quality checks, and ML runs. |
| <img src="https://api.iconify.design/lucide/clipboard-check.svg?color=%230078D4" width="20" height="20" alt=""> | `quality/` | Integration and performance verification assets. |

### 2.2. Technology stack

| | Component | Technologies |
|:-:|---|---|
| <img src="https://api.iconify.design/simple-icons/rust.svg?color=%23CE412B" width="20" height="20" alt=""> | **HealOps** | Stable Rust 1.88+, Axum 0.8.9, React 19, TypeScript 7, Vite 8 |
| <img src="https://api.iconify.design/simple-icons/openjdk.svg?color=%23ED8B00" width="20" height="20" alt=""> | **Microservices** | Java 21, Quarkus 3.40.1.2, Spring Boot 4.1.2 |
| <img src="https://api.iconify.design/simple-icons/postgresql.svg?color=%234169E1" width="20" height="20" alt=""> | **Persistence** | PostgreSQL 18.7 with separate HealOps and microservices instances |
| <img src="https://api.iconify.design/simple-icons/docker.svg?color=%232496ED" width="20" height="20" alt=""> | **Infrastructure** | Docker Compose, NATS, Prometheus, Loki, Grafana, Traefik, CrowdSec |
| <img src="https://api.iconify.design/simple-icons/python.svg?color=%233776AB" width="20" height="20" alt=""> | **ML workload** | Python `>=3.11,<3.14`, scikit-learn, ONNX Runtime, uv |

---

<a id="quick-start"></a>
## 3. <img src="https://api.iconify.design/lucide/rocket.svg?color=%230078D4" width="26" height="26" align="center" alt=""> Quick start

### 3.1. Prerequisites

Install Stable Rust and Cargo, Docker Desktop, Java 21, and Node.js with pnpm. Python 3.11 through 3.13 is only needed if you run the ML workload locally.

### 3.2. Initialize local secrets once

```powershell
.\tool bootstrap init
```

> [!IMPORTANT]
> The initializer refuses to overwrite existing configuration or secrets so local database credentials stay intact.

### 3.3. Start the full stack

```powershell
.\tool up
```

To stop Docker containers without removing named volumes and local state:

```powershell
.\tool down
```

> [!NOTE]
> Trained ONNX models, manifests, and datasets persist under `.local/training-artifacts`. On startup, the backend reloads existing `.onnx` artifacts automatically.

---

<a id="workspace-cli"></a>
## 4. <img src="https://api.iconify.design/lucide/terminal-square.svg?color=%230078D4" width="26" height="26" align="center" alt=""> Workspace CLI

All local repository operations are consolidated in the Rust CLI at [`tools/`](tools/). Run `.\tool --help` on Windows or `./tool --help` on Unix shells from the repository root.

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
## 5. <img src="https://api.iconify.design/lucide/brain.svg?color=%230078D4" width="26" height="26" align="center" alt=""> ML workload

Model training, evaluation, and artifact validation live in `apps/workloads/ml/`. Automated retraining runs through Google Colab CLI using real RCAEval benchmark telemetry combined with weighted live HealOps samples and Laboratory ground truth.

Read [`apps/workloads/ml/README.md`](apps/workloads/ml/README.md) for local Python setup and evaluation details.

---

<a id="delivery-pipeline"></a>
## 6. <img src="https://api.iconify.design/lucide/git-branch.svg?color=%230078D4" width="26" height="26" align="center" alt=""> Delivery pipeline

Changes start on short-lived `feature/<name>` branches or `dev`, then promote automatically through `staging` to `main` after required CI checks pass.

```mermaid
flowchart LR
    Feature["feature/*"] -->|Pull request| DevChecks["commitlint.yml<br/>quality.yml<br/>security.yml"]
    DevChecks --> Dev["dev"]
    Dev -->|promote.yml| StagingChecks["quality.yml<br/>security.yml<br/>staging.yml"]
    StagingChecks --> Staging["staging"]
    Staging -->|promote.yml| MainChecks["quality.yml<br/>security.yml<br/>production.yml"]
    MainChecks --> Main["main"]
    Main -->|Release v1.0.0| Release[Versioned release]
```

| | Workflow | Scope |
|:-:|---|---|
| <img src="https://api.iconify.design/simple-icons/githubactions.svg?color=%232088FF" width="20" height="20" alt=""> | `quality.yml` | Rust formatting, Clippy and tests, Java verification, frontend lint, tests and build, and ML unit tests. |
| <img src="https://api.iconify.design/lucide/shield.svg?color=%230078D4" width="20" height="20" alt=""> | `security.yml` | Secret scanning and dependency vulnerability scanning. |
| <img src="https://api.iconify.design/lucide/package-check.svg?color=%230078D4" width="20" height="20" alt=""> | `staging.yml` and `production.yml` | Checksummed release artifact build in staging, verification in production, and release generation on `main`. |

---

<div align="center">

Built with Rust, Java, React, and Python.

</div>
