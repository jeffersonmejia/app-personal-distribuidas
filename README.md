<div align="center">

<img src="https://api.iconify.design/lucide/activity.svg?color=%230078D4" width="72" height="72" alt="HealOps logo">

# HealOps

### Autonomous Distributed Systems Diagnosis and Recovery Platform

Observe distributed systems, review incidents, and support diagnosis, backed by a controlled group of microservices for authentication, products, and orders.

[![Rust](https://img.shields.io/badge/Rust-1.88%2B-000000?logo=rust&logoColor=white)](https://www.rust-lang.org/)
[![Axum](https://img.shields.io/badge/Axum-0.8.9-CE412B?logo=rust&logoColor=white)](https://github.com/tokio-rs/axum)
[![React](https://img.shields.io/badge/React-19-61DAFB?logo=react&logoColor=black)](https://react.dev/)
[![TypeScript](https://img.shields.io/badge/TypeScript-7-3178C6?logo=typescript&logoColor=white)](https://www.typescriptlang.org/)
[![Vite](https://img.shields.io/badge/Vite-8-646CFF?logo=vite&logoColor=white)](https://vite.dev/)
[![Java](https://img.shields.io/badge/Java-25-ED8B00?logo=openjdk&logoColor=white)](https://openjdk.org/)
[![Quarkus](https://img.shields.io/badge/Quarkus-3.40.1.2-4695EB?logo=quarkus&logoColor=white)](https://quarkus.io/)
[![Spring Boot](https://img.shields.io/badge/Spring_Boot-4.1.2-6DB33F?logo=springboot&logoColor=white)](https://spring.io/projects/spring-boot)
[![PostgreSQL](https://img.shields.io/badge/PostgreSQL-18.7-4169E1?logo=postgresql&logoColor=white)](https://www.postgresql.org/)
[![Docker](https://img.shields.io/badge/Docker-Compose-2496ED?logo=docker&logoColor=white)](https://www.docker.com/)
[![Python](https://img.shields.io/badge/Python-3.11%E2%80%933.13-3776AB?logo=python&logoColor=white)](https://www.python.org/)

[Overview](#overview) &nbsp;|&nbsp;
[Architecture](#architecture) &nbsp;|&nbsp;
[Quick start](#quick-start) &nbsp;|&nbsp;
[ML workload](#ml-workload) &nbsp;|&nbsp;
[Documentation](#documentation) &nbsp;|&nbsp;
[Quality](#quality)

</div>

---

<a id="table-of-contents"></a>
## <img src="https://api.iconify.design/lucide/list.svg?color=%230078D4" width="26" height="26" align="center" alt=""> Table of contents

1. [Overview](#overview)
2. [Architecture](#architecture)
3. [Technology stack](#technology-stack)
4. [Prerequisites](#prerequisites)
5. [Quick start](#quick-start)
6. [Utilities CLI](#utilities-cli)
7. [ML workload](#ml-workload)
8. [Documentation](#documentation)
9. [Quality](#quality)

---

<a id="overview"></a>
## <img src="https://api.iconify.design/lucide/compass.svg?color=%230078D4" width="26" height="26" align="center" alt=""> Overview

This monorepo contains two independent functional areas, plus an optional ML workload and the local infrastructure used to run and observe everything.

| | Area | Description |
|:-:|---|---|
| <img src="https://api.iconify.design/lucide/activity.svg?color=%230078D4" width="20" height="20" alt=""> | **HealOps** | Rust backend and React client for observing services, reviewing incidents, and supporting diagnosis. |
| <img src="https://api.iconify.design/lucide/flask-conical.svg?color=%230078D4" width="20" height="20" alt=""> | **Microservices** | Auth (Quarkus), Products and Orders (Spring Boot), and a React client. A controlled environment for validating authentication, the product catalog, and order flows. |
| <img src="https://api.iconify.design/lucide/brain.svg?color=%230078D4" width="20" height="20" alt=""> | **ML workload** | Model training and evaluation. Runs **only when requested** and is not part of the normal startup. |

> [!NOTE]
> HealOps and Microservices use **separate databases**, and the ML workload is fully independent of platform startup.

---

<a id="architecture"></a>
## <img src="https://api.iconify.design/lucide/network.svg?color=%230078D4" width="26" height="26" align="center" alt=""> Architecture

```mermaid
flowchart LR
    subgraph HealOps
        HC[HealOps Client<br/>React] --> HS[HealOps Server<br/>Rust, Axum]
        HS --> HDB[(HealOps DB<br/>PostgreSQL)]
    end

    subgraph Microservices
        LC[Microservices Client<br/>React] --> AUTH[Auth<br/>Quarkus]
        LC --> PROD[Products<br/>Spring Boot]
        LC --> ORD[Orders<br/>Spring Boot]
        AUTH --> LDB[(Microservices DB<br/>PostgreSQL)]
        PROD --> LDB
        ORD --> LDB
    end

    subgraph Observability
        PROM[Prometheus] --> GRAF[Grafana]
    end

    PROM -.->|observes| Microservices
    PROM -.->|observes| HS
```

### Repository layout

| | Path | Responsibility |
|:-:|---|---|
| <img src="https://api.iconify.design/simple-icons/rust.svg?color=%23CE412B" width="20" height="20" alt=""> | `apps/healops/server/` | HealOps API and services in Rust. |
| <img src="https://api.iconify.design/simple-icons/react.svg?color=%2361DAFB" width="20" height="20" alt=""> | `apps/healops/client/` | HealOps web interface in React. |
| <img src="https://api.iconify.design/lucide/file-text.svg?color=%230078D4" width="20" height="20" alt=""> | `apps/healops/contracts/` | Shared HealOps contracts, including OpenAPI and events. |
| <img src="https://api.iconify.design/lucide/archive.svg?color=%230078D4" width="20" height="20" alt=""> | `apps/healops/legacy/` | Previous Spring backend retained as a reference. |
| <img src="https://api.iconify.design/lucide/lock.svg?color=%230078D4" width="20" height="20" alt=""> | `apps/workloads/microservices/auth/` | Microservices identity service (Quarkus). |
| <img src="https://api.iconify.design/lucide/package.svg?color=%230078D4" width="20" height="20" alt=""> | `apps/workloads/microservices/products/` | Products service (Spring Boot). |
| <img src="https://api.iconify.design/lucide/receipt.svg?color=%230078D4" width="20" height="20" alt=""> | `apps/workloads/microservices/orders/` | Orders service (Spring Boot). |
| <img src="https://api.iconify.design/lucide/monitor.svg?color=%230078D4" width="20" height="20" alt=""> | `apps/workloads/microservices/client/` | Microservices web client. |
| <img src="https://api.iconify.design/lucide/brain.svg?color=%230078D4" width="20" height="20" alt=""> | `apps/workloads/ml/` | ML model training and evaluation. |
| <img src="https://api.iconify.design/simple-icons/docker.svg?color=%232496ED" width="20" height="20" alt=""> | `infrastructure/` | PostgreSQL, Prometheus, Grafana, and infrastructure configuration. |
| <img src="https://api.iconify.design/lucide/terminal.svg?color=%230078D4" width="20" height="20" alt=""> | `tools/` | Rust `dev-tools` CLI for bootstrap, startup, quality, Git, observability, and ML operations. |
| <img src="https://api.iconify.design/lucide/clipboard-check.svg?color=%230078D4" width="20" height="20" alt=""> | `quality/` | Integration and performance checks, plus SonarQube resources. |

---

<a id="technology-stack"></a>
## <img src="https://api.iconify.design/lucide/layers.svg?color=%230078D4" width="26" height="26" align="center" alt=""> Technology stack

| | Component | Main technologies |
|:-:|---|---|
| <img src="https://api.iconify.design/simple-icons/rust.svg?color=%23CE412B" width="20" height="20" alt=""> | **HealOps** | Stable Rust (MSRV 1.88), Axum 0.8.9, React 19, TypeScript 7, Vite 8 |
| <img src="https://api.iconify.design/simple-icons/openjdk.svg?color=%23ED8B00" width="20" height="20" alt=""> | **Microservices** | Java 25, Quarkus 3.40.1.2 (Auth), Spring Boot 4.1.2 (Products and Orders) |
| <img src="https://api.iconify.design/simple-icons/postgresql.svg?color=%234169E1" width="20" height="20" alt=""> | **Persistence** | PostgreSQL 18.7, with separate databases for HealOps and the microservices |
| <img src="https://api.iconify.design/simple-icons/docker.svg?color=%232496ED" width="20" height="20" alt=""> | **Local infrastructure** | Docker Compose, Prometheus, Grafana |
| <img src="https://api.iconify.design/simple-icons/python.svg?color=%233776AB" width="20" height="20" alt=""> | **ML workload** | Python `>=3.11,<3.14`; environment and dependencies in `apps/workloads/ml/` |

> [!TIP]
> Exact dependency versions are recorded in each component's lockfiles and build manifests.

### Languages by area

| | Language | Area | Usage |
|:-:|---|---|---|
| <img src="https://api.iconify.design/simple-icons/typescript.svg?color=%233178C6" width="20" height="20" alt=""> | TypeScript | Frontend (HealOps and microservices) | React web clients. |
| <img src="https://api.iconify.design/simple-icons/rust.svg?color=%23CE412B" width="20" height="20" alt=""> | Rust | Backend (HealOps) | Platform API and backend services. |
| <img src="https://api.iconify.design/simple-icons/openjdk.svg?color=%23ED8B00" width="20" height="20" alt=""> | Java | Backend (microservices) | Auth (Quarkus), Products and Orders (Spring Boot). |
| <img src="https://api.iconify.design/lucide/database.svg?color=%230078D4" width="20" height="20" alt=""> | SQL | Databases (HealOps and microservices) | PostgreSQL schemas, migrations, and database scripts. |
| <img src="https://api.iconify.design/simple-icons/python.svg?color=%233776AB" width="20" height="20" alt=""> | Python | ML (HealOps) | Model training, evaluation, and artifact validation. |
| <img src="https://api.iconify.design/simple-icons/rust.svg?color=%23CE412B" width="20" height="20" alt=""> | Rust | Tooling | The `dev-tools` local operations CLI. |

---

<a id="prerequisites"></a>
## <img src="https://api.iconify.design/lucide/list-checks.svg?color=%230078D4" width="26" height="26" align="center" alt=""> Prerequisites

| | Requirement | Needed for |
|:-:|---|---|
| <img src="https://api.iconify.design/lucide/app-window.svg?color=%230078D4" width="20" height="20" alt=""> | Windows 11 | Local operations CLI |
| <img src="https://api.iconify.design/simple-icons/rust.svg?color=%23CE412B" width="20" height="20" alt=""> | Stable Rust and Cargo | Build the `dev-tools` CLI |
| <img src="https://api.iconify.design/simple-icons/docker.svg?color=%232496ED" width="20" height="20" alt=""> | Docker Desktop (running) | Local infrastructure |
| <img src="https://api.iconify.design/simple-icons/openjdk.svg?color=%23ED8B00" width="20" height="20" alt=""> | Java 25 | Building the Java services |
| <img src="https://api.iconify.design/simple-icons/rust.svg?color=%23CE412B" width="20" height="20" alt=""> | Stable Rust | HealOps backend |
| <img src="https://api.iconify.design/simple-icons/nodedotjs.svg?color=%235FA04E" width="20" height="20" alt=""> | Node.js and pnpm | Web clients |
| <img src="https://api.iconify.design/simple-icons/python.svg?color=%233776AB" width="20" height="20" alt=""> | A compatible Python version | ML workload only (optional) |

---

<a id="quick-start"></a>
## <img src="https://api.iconify.design/lucide/rocket.svg?color=%230078D4" width="26" height="26" align="center" alt=""> Quick start

### <img src="https://api.iconify.design/lucide/key-round.svg?color=%230078D4" width="22" height="22" align="center" alt=""> Step 1: Initialize local configuration

Build the Rust CLI once from the repository root:

```powershell
cargo build --manifest-path tools/Cargo.toml --release
```

The executable is `tools/target/release/dev-tools.exe`. To add its directory to your user `PATH` in PowerShell:

```powershell
$bin = (Resolve-Path .\tools\target\release).Path
$path = [Environment]::GetEnvironmentVariable('Path', 'User')
if (($path -split ';') -notcontains $bin) {
    [Environment]::SetEnvironmentVariable('Path', (@($path, $bin) -join ';'), 'User')
}
```

From the repository root, create `.env` and local secrets. Do this **once** on a new installation:

```powershell
dev-tools bootstrap init
```

> [!IMPORTANT]
> The initializer stops if the configuration or secrets already exist. Keep them to retain access to your local databases.

### <img src="https://api.iconify.design/lucide/play.svg?color=%230078D4" width="22" height="22" align="center" alt=""> Step 2: Start the platform

Start the microservices and HealOps together:

```powershell
dev-tools platform start
```

Run `dev-tools --help` for all commands. Examples: `dev-tools microservices start products`, `dev-tools observability prometheus --executable <path>`, and `dev-tools quality contracts`.

### <img src="https://api.iconify.design/lucide/code.svg?color=%230078D4" width="22" height="22" align="center" alt=""> Step 3: Develop the web clients

Each client is developed from its own directory.

<details open>
<summary><img src="https://api.iconify.design/simple-icons/react.svg?color=%2361DAFB" width="18" height="18" align="center" alt=""> <strong>HealOps client</strong></summary>

```powershell
Set-Location apps\healops\client
pnpm install
pnpm dev
```

</details>

<details open>
<summary><img src="https://api.iconify.design/simple-icons/react.svg?color=%2361DAFB" width="18" height="18" align="center" alt=""> <strong>Microservices client</strong></summary>

```powershell
Set-Location apps\workloads\microservices\client
pnpm install
pnpm dev
```

</details>

### <img src="https://api.iconify.design/lucide/hammer.svg?color=%230078D4" width="22" height="22" align="center" alt=""> Step 4: Build the Java services

Use the Maven Wrapper from `apps/`:

```powershell
Set-Location apps
.\mvnw.cmd -B -DskipTests package
```

---

<a id="utilities-cli"></a>
## <img src="https://api.iconify.design/lucide/terminal-square.svg?color=%230078D4" width="26" height="26" align="center" alt=""> Utilities CLI

The repository's local utility commands are consolidated in the Rust project at [`tools/`](tools/). Build it with `cargo build --manifest-path tools/Cargo.toml --release`, then run `dev-tools --help` for command syntax. Add `tools/target/release` to your Windows user `PATH` to use `dev-tools` from the repository root or elsewhere.

```powershell
dev-tools bootstrap init
dev-tools platform start
dev-tools microservices start auth
dev-tools observability prometheus --executable <path>
dev-tools quality contracts
```

The complete command reference and the rule for repository utility tasks are in [`AGENTS.md`](AGENTS.md).

---

<a id="ml-workload"></a>
## <img src="https://api.iconify.design/lucide/brain.svg?color=%230078D4" width="26" height="26" align="center" alt=""> ML workload

Model training, evaluation, and validation code lives in `apps/workloads/ml/`. Its project guide describes the OpenRCA and Colab workflow.

> [!NOTE]
> Running the ML workload is **optional** and is not part of the normal platform startup.

Read [`apps/workloads/ml/README.md`](apps/workloads/ml/README.md) before running it.

---

<a id="documentation"></a>
## <img src="https://api.iconify.design/lucide/book-open.svg?color=%230078D4" width="26" height="26" align="center" alt=""> Documentation

| | Document | Description |
|:-:|---|---|
| <img src="https://api.iconify.design/lucide/brain.svg?color=%230078D4" width="20" height="20" alt=""> | [ML workload guide](apps/workloads/ml/README.md) | Training, evaluation, and the OpenRCA/Colab workflow. |

---

<a id="quality"></a>
## <img src="https://api.iconify.design/lucide/shield-check.svg?color=%230078D4" width="26" height="26" align="center" alt=""> Quality

### Dev-to-main lead time

Time from creation to merge for the 10 most recent merged `dev` → `main` pull requests. The p50 is the median: half took this long or less. The p90 is the time within which 9 out of 10 promotions finished, showing the slower end of the usual experience:

The p90 uses the nearest-rank method. Both figures include checks and review in the promotion cycle; they are not commit-to-production lead time.

<!-- LEAD_TIME_START -->

[![Dev-to-main promotion time p50](https://img.shields.io/badge/dev%20to%20main-p50%205m-brightgreen)](https://github.com/jeffersonmejia/app-personal-distribuidas/pulls?q=is%3Apr+is%3Amerged+base%3Amain+head%3Adev) [![Dev-to-main promotion time p90](https://img.shields.io/badge/dev%20to%20main-p90%2012m-brightgreen)](https://github.com/jeffersonmejia/app-personal-distribuidas/pulls?q=is%3Apr+is%3Amerged+base%3Amain+head%3Adev)

<!-- LEAD_TIME_END -->

GitHub Actions and SonarQube serve different, complementary purposes.

| | Tool | Purpose | Current status |
|:-:|---|---|---|
| <img src="https://api.iconify.design/simple-icons/githubactions.svg?color=%232088FF" width="20" height="20" alt=""> | **GitHub Actions** | Runs change-oriented checks: Rust formatting, Clippy and tests; Java tests; frontend lint, tests and builds; and ML model tests. | ![Defined](https://img.shields.io/badge/status-defined-2EA043) Defined in `.github/workflows/quality.yml` for pull requests targeting `main` and `dev`. |
| <img src="https://api.iconify.design/lucide/bug.svg?color=%230078D4" width="20" height="20" alt=""> | **SonarQube** | Centralized static analysis that tracks bugs, vulnerabilities, code smells, duplication, and imported coverage. | ![Pending](https://img.shields.io/badge/status-not_set_up-DBAB09) `quality/sonarqube/` is a placeholder; scanner configuration and an analysis workflow are not set up yet. |

> [!WARNING]
> GitHub branch protection must require the job checks from `quality.yml` before they can block a merge.

**In short:** GitHub Actions verifies that a change passes its automated build and test steps. SonarQube adds a project-level view of maintainability and code risk over time. It can consume coverage reports produced by tests, but it does not replace those tests or create coverage by itself.

---

<div align="center">

Built with Rust, Java, React, and Python.

</div>
