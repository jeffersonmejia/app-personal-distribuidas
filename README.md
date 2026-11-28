# Autonomous Distributed Systems Diagnosis and Recovery Platform

This monorepo contains **HealOps**, a platform for observing and diagnosing distributed systems, and a **laboratory** of authentication, product, and order services. It also includes an ML workload and the local infrastructure used to run and observe the services.

## Contents

1. [Project overview](#1-project-overview)
2. [Architecture and components](#2-architecture-and-components)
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

## 2. Architecture and components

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
| `docs/` | Architecture and project documentation. |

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
- Node.js and npm for the web clients.
- A compatible Python version only when working with the ML workload.

## 5. Set up and run the platform

From the repository root, initialize `.env` and local secrets once on a new installation:

```powershell
.\scripts\bootstrap\Initialize-LocalSecrets.ps1
```

The initializer stops if the configuration or secrets already exist. Keep them to retain access to local databases. Start the laboratory services and HealOps with:

```powershell
.\scripts\platform\Start-Platform.ps1
```

You can also start an individual component with scripts under `scripts/healops/`, `scripts/laboratory/`, or `scripts/observability/`. Develop each web client from its own directory:

```powershell
Set-Location apps\healops\client
npm install
npm run dev
```

```powershell
Set-Location apps\workloads\laboratory\client
npm install
npm run dev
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

- [General architecture](docs/arquitectura/plataforma.md)
- [ML workload guide](apps/workloads/model/README.md)

## 8. Quality

GitHub Actions and SonarQube serve different, complementary purposes:

| Tool | Purpose | Current status |
|---|---|---|
| GitHub Actions | Runs change-oriented checks: Rust formatting, Clippy and tests; Java tests; frontend lint, tests and builds; and ML model tests. | Defined in `.github/workflows/quality.yml` for pull requests and pushes to `main` and `development`. GitHub branch protection must require these job checks before they block a merge. |
| SonarQube | Provides centralized static analysis and tracks code health indicators such as bugs, vulnerabilities, code smells, duplication and imported coverage. | `quality/sonarqube/` is currently a placeholder; scanner configuration and an analysis workflow are not set up yet. |

In short, GitHub Actions checks whether a change passes its automated build and test steps. SonarQube adds a project-level view of maintainability and code risks over time. SonarQube can consume coverage reports produced by tests, but it does not replace those tests or create coverage by itself.
