# Autonomous Distributed Systems Diagnosis and Recovery Platform

This monorepo contains **HealOps**, a platform for observing and diagnosing distributed systems, and a **laboratory** of authentication, product, and order services. It also includes an ML workload and the local infrastructure used to run and observe the services.

## Contents

1. [Project overview](#1-project-overview)
2. [Architecture](#2-architecture)
3. [Technology stack](#3-technology-stack)
4. [Local requirements](#4-local-requirements)
5. [Set up and run the platform](#5-set-up-and-run-the-platform)
6. [ML workload](#6-ml-workload)
7. [Documentation](#7-documentation)
8. [Quality](#8-quality)

## 1. Project overview

The repository contains two independent functional areas:

- **HealOps:** Rust backend and React client for observing services, reviewing incidents, and supporting diagnosis.
- **Laboratory:** Auth (Quarkus), Products, and Orders (Spring Boot), plus a React client. It provides a controlled environment for validating authentication, the product catalog, and order flows.

The ML workload is separate and runs only when requested. HealOps and laboratory databases are also kept separate.

## 2. Architecture

HealOps uses a Rust backend, React clients, and optional ML inference. The laboratory uses Quarkus for Auth and Spring Boot for Products and Orders. PostgreSQL stores their data separately.

```mermaid
flowchart LR
    Operator[Operator] --> Client[React clients]
    Client --> HealOps[HealOps API, Rust]
    Model[ML model, optional] -. optional inference .-> HealOps
    HealOps --> Lab[Laboratory, Quarkus and Spring Boot]
    Lab --> DB[(PostgreSQL, separate databases)]

    classDef user fill:#E0F2FE,stroke:#0284C7,color:#0C4A6E,stroke-width:2px
    classDef core fill:#DCFCE7,stroke:#16A34A,color:#14532D,stroke-width:2px
    classDef model fill:#FEF3C7,stroke:#D97706,color:#78350F,stroke-width:2px
    classDef data fill:#F3E8FF,stroke:#9333EA,color:#581C87,stroke-width:2px
    class Operator,Client user
    class HealOps,Lab core
    class Model model
    class DB data
```

| Path | Responsibility |
|---|---|
| `apps/healops/server/` | HealOps API and services in Rust. |
| `apps/healops/client/` | HealOps web interface in React. |
| `apps/healops/contracts/` | Shared HealOps contracts, including OpenAPI and events. |
| `apps/healops/legacy/` | Previous Spring backend retained as a reference. |
| `apps/workloads/laboratory/auth/` | Laboratory identity service in Quarkus. |
| `apps/workloads/laboratory/products/` | Products service in Spring Boot. |
| `apps/workloads/laboratory/orders/` | Orders service in Spring Boot. |
| `apps/workloads/laboratory/client/` | Laboratory web client. |
| `apps/workloads/model/` | ML model training and evaluation. |
| `infrastructure/` | PostgreSQL, Prometheus, Grafana, and infrastructure configuration. |
| `scripts/` | Bootstrap, startup, quality, and model support scripts. |
| `quality/` | Integration and performance checks, plus SonarQube resources. |

## 3. Technology stack

| Component | Main technologies |
|---|---|
| HealOps | Stable Rust (MSRV 1.88), Axum 0.8.9, React 19, TypeScript 7, Vite 8. |
| Laboratory | Java 25, Quarkus 3.40.1.2 for Auth, Spring Boot 4.1.2 for Products and Orders. |
| Persistence | PostgreSQL 18.7; separate databases for HealOps and the laboratory. |
| Local infrastructure | Docker Compose, Prometheus, and Grafana. |
| ML workload | Python `>=3.11,<3.14`; environment and dependencies in `apps/workloads/model/`. |

Exact dependency versions are recorded in each component's lockfiles and build manifests.

### Languages by area

| Language | Area | Usage |
|---|---|---|
| TypeScript | Frontend — HealOps and laboratory | React web clients. |
| Rust | Backend — HealOps | Platform API and backend services. |
| Java | Backend — laboratory | Auth (Quarkus), Products, and Orders (Spring Boot). |
| SQL | Databases — HealOps and laboratory | PostgreSQL schemas, migrations, and database scripts. |
| Python | ML — HealOps | Model training, evaluation, artifact validation, and ML orchestration. |
| PowerShell | Tooling — local operations | Windows startup, bootstrap, and operational scripts. |

## 4. Local requirements

- Windows 11 with PowerShell and Docker Desktop running.
- Java 25 to build the Java services.
- Stable Rust for HealOps.
- Node.js and pnpm for the web clients.
- A compatible Python version only when working with the ML workload.

## 5. Set up and run the platform

From the repository root, initialize `.env` and local secrets once on a new installation:

```powershell
.\scripts\bootstrap\Initialize-LocalSecrets.ps1
```

Run the initializer when configuration files and secrets are absent. Keep them to retain access to local databases. Start the laboratory services and HealOps with:

```powershell
.\scripts\platform\Start-Platform.ps1
```

Start an individual component with scripts in `scripts/healops/`, `scripts/laboratory/`, and `scripts/observability/`. Develop each web client from its own directory:

```powershell
Set-Location apps\healops\client
pnpm install
pnpm dev
```

```powershell
Set-Location apps\workloads\laboratory\client
pnpm install
pnpm dev
```

Build the Java services with the Maven Wrapper from `apps/`:

```powershell
Set-Location apps
.\mvnw.cmd -B -DskipTests package
```

## 6. ML workload

Model training, evaluation, and validation code is in `apps/workloads/model/`. Its project guide describes the OpenRCA and Colab workflow. Running the ML workload is optional and is not part of the normal platform startup.

Read [`apps/workloads/model/README.md`](apps/workloads/model/README.md) before running it.

## 7. Documentation

- [ML workload guide](apps/workloads/model/README.md)

## 8. Quality

GitHub Actions and SonarQube serve different, complementary purposes:

| Tool | Purpose | Current status |
|---|---|---|
| GitHub Actions | Runs change-oriented checks: Rust formatting, Clippy and tests; Java tests; frontend lint, tests and builds; and ML model tests. | Defined in `.github/workflows/quality.yml` for pull requests and pushes to `main` and `development`. GitHub branch protection must require these job checks before they block a merge. |
| SonarQube | Provides centralized static analysis and tracks code health indicators such as bugs, vulnerabilities, code smells, duplication and imported coverage. | `quality/sonarqube/` is currently a placeholder; scanner configuration and an analysis workflow are not set up yet. |

GitHub Actions runs automated build and test checks for each change. SonarQube tracks project-level maintainability and code risks over time. It can consume coverage reports produced by tests. It does not replace tests and does not generate coverage.
