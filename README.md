<div align="center">

<img src="https://api.iconify.design/lucide/activity.svg?color=%230078D4" width="72" height="72" alt="HealOps logo">

# HealOps

**Autonomous Distributed Systems Diagnosis and Recovery Platform**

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
[Quality](#quality) &nbsp;|&nbsp;
[Delivery pipeline](#delivery-pipeline)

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
10. [Delivery pipeline](#delivery-pipeline)
11. [AWS Academy Learner Lab infrastructure](#aws-learner-lab)
12. [Container monitoring](#container-monitoring)

---

<a id="overview"></a>
## 1. <img src="https://api.iconify.design/lucide/compass.svg?color=%230078D4" width="26" height="26" align="center" alt=""> Overview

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
## 2. <img src="https://api.iconify.design/lucide/network.svg?color=%230078D4" width="26" height="26" align="center" alt=""> Architecture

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

### Part 1. Repository layout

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
| <img src="https://api.iconify.design/simple-icons/docker.svg?color=%232496ED" width="20" height="20" alt=""> | [`infrastructure/`](infrastructure/README.md) | PostgreSQL persistence, Prometheus/Grafana metrics, Traefik networking, and CrowdSec security detection, organized by responsibility. |
| <img src="https://api.iconify.design/lucide/terminal.svg?color=%230078D4" width="20" height="20" alt=""> | `tools/` | Rust `dev-tools` CLI for bootstrap, startup, quality, Git, observability, and ML operations. |
| <img src="https://api.iconify.design/lucide/clipboard-check.svg?color=%230078D4" width="20" height="20" alt=""> | `quality/` | Integration and performance checks, plus SonarQube resources. |

---

<a id="technology-stack"></a>
## 3. <img src="https://api.iconify.design/lucide/layers.svg?color=%230078D4" width="26" height="26" align="center" alt=""> Technology stack

| | Component | Main technologies |
|:-:|---|---|
| <img src="https://api.iconify.design/simple-icons/rust.svg?color=%23CE412B" width="20" height="20" alt=""> | **HealOps** | Stable Rust (MSRV 1.88), Axum 0.8.9, React 19, TypeScript 7, Vite 8 |
| <img src="https://api.iconify.design/simple-icons/openjdk.svg?color=%23ED8B00" width="20" height="20" alt=""> | **Microservices** | Java 25, Quarkus 3.40.1.2 (Auth), Spring Boot 4.1.2 (Products and Orders) |
| <img src="https://api.iconify.design/simple-icons/postgresql.svg?color=%234169E1" width="20" height="20" alt=""> | **Persistence** | PostgreSQL 18.7, with separate databases for HealOps and the microservices |
| <img src="https://api.iconify.design/simple-icons/docker.svg?color=%232496ED" width="20" height="20" alt=""> | **Local infrastructure** | Docker Compose, PostgreSQL, Prometheus, Grafana, Traefik, CrowdSec |
| <img src="https://api.iconify.design/simple-icons/python.svg?color=%233776AB" width="20" height="20" alt=""> | **ML workload** | Python `>=3.11,<3.14`; environment and dependencies in `apps/workloads/ml/` |

> [!TIP]
> Exact dependency versions are recorded in each component's lockfiles and build manifests.

### Part 1. Languages by area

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
## 4. <img src="https://api.iconify.design/lucide/list-checks.svg?color=%230078D4" width="26" height="26" align="center" alt=""> Prerequisites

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
## 5. <img src="https://api.iconify.design/lucide/rocket.svg?color=%230078D4" width="26" height="26" align="center" alt=""> Quick start

### Part 1. <img src="https://api.iconify.design/lucide/key-round.svg?color=%230078D4" width="22" height="22" align="center" alt=""> Step 1: Initialize local configuration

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

### Part 2. <img src="https://api.iconify.design/lucide/play.svg?color=%230078D4" width="22" height="22" align="center" alt=""> Step 2: Start the platform

Start the microservices and HealOps together:

```powershell
dev-tools platform start
```

Run `dev-tools --help` for all commands. Examples: `dev-tools microservices start products`, `dev-tools observability prometheus --executable <path>`, and `dev-tools quality contracts`.

For the isolated HTTP gateway, CrowdSec detection, bouncer, and HealOps traffic view,
follow the [local network protection guide](infrastructure/network/README.md).

The [manual container recovery guide](apps/healops/server/src/features/container_recovery/README.md)
covers per-service policies, administrator approval, verification and durable audit.

The [optional Redis cache guide](infrastructure/cache/README.md) covers the shared
two-second cache for HealOps incident list reads. Recovery decisions and telemetry
collection retain their existing sources.

### Part 3. <img src="https://api.iconify.design/lucide/code.svg?color=%230078D4" width="22" height="22" align="center" alt=""> Step 3: Develop the web clients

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

### Part 4. <img src="https://api.iconify.design/lucide/hammer.svg?color=%230078D4" width="22" height="22" align="center" alt=""> Step 4: Build the Java services

Use the Maven Wrapper from `apps/`:

```powershell
Set-Location apps
.\mvnw.cmd -B -DskipTests package
```

---

<a id="utilities-cli"></a>
## 6. <img src="https://api.iconify.design/lucide/terminal-square.svg?color=%230078D4" width="26" height="26" align="center" alt=""> Utilities CLI

The repository's local utility commands are consolidated in the Rust project at [`tools/`](tools/). Build it with `cargo build --manifest-path tools/Cargo.toml --release`, then run `dev-tools --help` for command syntax. Add `tools/target/release` to your Windows user `PATH` to use `dev-tools` from the repository root or elsewhere.

```powershell
dev-tools bootstrap init
dev-tools platform start
dev-tools microservices start auth
dev-tools observability prometheus --executable <path>
dev-tools quality contracts
dev-tools repo context --file apps/healops/server/src/main.rs
dev-tools repo status
dev-tools quality changed --dry-run
dev-tools quality doctor
dev-tools quality docs-check
```

`repo context` prints the selected file, applicable agent instructions, and nearby component guides/manifests for a compact Codex context. `quality changed` detects tracked and untracked changes and selects component checks, matching CI where applicable; run it without `--dry-run` to execute the plan. The optional ML workload is never selected automatically.
`repo status` summarizes the branch and working tree. `quality doctor` checks local tool availability without installing or starting anything, and `quality docs-check` verifies local Markdown links.

The complete command reference and the rule for repository utility tasks are in [`AGENTS.md`](AGENTS.md).

---

<a id="ml-workload"></a>
## 7. <img src="https://api.iconify.design/lucide/brain.svg?color=%230078D4" width="26" height="26" align="center" alt=""> ML workload

Model training, evaluation, and validation code lives in `apps/workloads/ml/`. Its project guide describes the OpenRCA and Colab workflow.

> [!NOTE]
> Running the ML workload is **optional** and is not part of the normal platform startup.

Read [`apps/workloads/ml/README.md`](apps/workloads/ml/README.md) before running it.

The [HealOps telemetry anomaly detection notebook](https://colab.research.google.com/drive/1IJVooYUnA3NF6wwopuNDoBJzjH7TiJ6z) is available in Google Colab and organized around the six CRISP-DM phases.

### Future work: learn from HealOps telemetry

Use HealOps telemetry to build and validate models for anomaly detection, incident prediction, and service diagnosis. The work requires assembling time-aligned feature windows with verified labels from reviewed incidents and controlled fault scenarios, then evaluating candidates on service- and time-separated data. Keep models advisory until they meet documented acceptance criteria on representative operational data.

---

<a id="documentation"></a>
## 8. <img src="https://api.iconify.design/lucide/book-open.svg?color=%230078D4" width="26" height="26" align="center" alt=""> Documentation

| | Document | Description |
|:-:|---|---|
| <img src="https://api.iconify.design/lucide/brain.svg?color=%230078D4" width="20" height="20" alt=""> | [ML workload guide](apps/workloads/ml/README.md) | Training, evaluation, and the OpenRCA/Colab workflow. |

---

<a id="quality"></a>
## 9. <img src="https://api.iconify.design/lucide/shield-check.svg?color=%230078D4" width="26" height="26" align="center" alt=""> Quality

### Part 1. Staging-to-main lead time

Time from creation to merge for the 10 most recent merged `staging` → `main` pull requests. The p50 is the median: half took this long or less. The p90 is the time within which 9 out of 10 promotions finished, showing the slower end of the usual experience:

The p90 uses the nearest-rank method. Both figures include checks and review in the promotion cycle; they are not commit-to-production lead time.

<!-- LEAD_TIME_START -->

[![Staging-to-main promotion time p50](https://img.shields.io/badge/staging%20to%20main-p50%20no%20data-lightgrey)](https://github.com/jeffersonmejia/app-personal-distribuidas/pulls?q=is%3Apr+is%3Amerged+base%3Amain+head%3Astaging) [![Staging-to-main promotion time p90](https://img.shields.io/badge/staging%20to%20main-p90%20no%20data-lightgrey)](https://github.com/jeffersonmejia/app-personal-distribuidas/pulls?q=is%3Apr+is%3Amerged+base%3Amain+head%3Astaging)

<!-- LEAD_TIME_END -->

GitHub Actions and SonarQube serve different, complementary purposes.

| | Tool | Purpose | Current status |
|:-:|---|---|---|
| <img src="https://api.iconify.design/simple-icons/githubactions.svg?color=%232088FF" width="20" height="20" alt=""> | **GitHub Actions** | Runs Rust formatting, Clippy and tests; Maven verification; frontend lint, tests and builds; ML model tests; and staging artifact builds. | ![Defined](https://img.shields.io/badge/status-defined-2EA043) Workflows under `.github/workflows/` validate pull requests to `dev`, `staging`, and `main`. |
| <img src="https://api.iconify.design/lucide/shield.svg?color=%230078D4" width="20" height="20" alt=""> | **Security scans** | Scans repository history for exposed secrets and project dependencies for known high and critical vulnerabilities. | ![Defined](https://img.shields.io/badge/status-defined-2EA043) Defined in `.github/workflows/security.yml`. |
| <img src="https://api.iconify.design/lucide/bug.svg?color=%230078D4" width="20" height="20" alt=""> | **SonarQube** | Centralized static analysis that tracks bugs, vulnerabilities, code smells, duplication, and imported coverage. | ![Pending](https://img.shields.io/badge/status-pending-DBAB09) Requires a reachable SonarQube endpoint and configured GitHub Actions token. |

> [!WARNING]
> GitHub branch protection must require the job checks from `quality.yml` before they can block a merge.

> [!NOTE]
> Workflows currently use standard `ubuntu-latest` runners (16 GB RAM). An 8-core/32-GB GitHub-hosted larger runner requires a GitHub Team or Enterprise organization and is billed per minute, including for public repositories. Making this personal repository public would not unlock that runner. See [larger runner availability](https://docs.github.com/en/actions/concepts/runners/larger-runners) and [runner pricing](https://docs.github.com/en/billing/reference/actions-runner-pricing).

**In short:** GitHub Actions verifies that a change passes its automated build and test steps. SonarQube adds a project-level view of maintainability and code risk over time. It can consume coverage reports produced by tests, but it does not replace those tests or create coverage by itself.

---

<a id="delivery-pipeline"></a>
## 10. <img src="https://api.iconify.design/lucide/git-branch.svg?color=%230078D4" width="26" height="26" align="center" alt=""> Delivery pipeline

Start work locally, push a short-lived `feature/<name>` branch, and promote changes through the persistent `dev`, `staging`, and `main` branches. The project version remains `1.0.0` until it is explicitly changed.

```mermaid
flowchart LR
    Local[Local work] --> Feature[feature/<name>]
    Feature -->|Pull request and CI| Dev[dev]
    Dev -->|Promotion PR and CI; auto-merge| Staging[staging]
    Staging -->|Production PR, CI, artifact verification; auto-merge| Main[main]
    Main -->|Create versioned release| Release[Release v1.0.0]
    Main -.->|Deployment pending AWS and Terraform| Deploy[Production]
```

Applicable CI checks run on each pull request. `staging` and `main` require their configured status checks before GitHub merges their promotion pull requests automatically. `dev` has no branch protection configured. Merging to `main` creates the versioned release; deployment remains pending until AWS and Terraform are configured.

The following matrix shows the current state of the delivery policy. A clock icon means the control is planned but not configured; it does not block a promotion yet.

| Workflow / Control | Feature → Dev | Dev → Staging | Staging → Main |
|---|:---:|:---:|:---:|
| Semantic commit validation | <img src="https://api.iconify.design/lucide/circle-check.svg?color=%230078D4" width="18" height="18" alt="Required"> | <img src="https://api.iconify.design/lucide/minus.svg?color=%230078D4" width="18" height="18" alt="Not required"> | <img src="https://api.iconify.design/lucide/minus.svg?color=%230078D4" width="18" height="18" alt="Not required"> |
| Lint and formatting | <img src="https://api.iconify.design/lucide/circle-check.svg?color=%230078D4" width="18" height="18" alt="Required"> | <img src="https://api.iconify.design/lucide/minus.svg?color=%230078D4" width="18" height="18" alt="Not required"> | <img src="https://api.iconify.design/lucide/minus.svg?color=%230078D4" width="18" height="18" alt="Not required"> |
| Build | <img src="https://api.iconify.design/lucide/circle-check.svg?color=%230078D4" width="18" height="18" alt="Required"> | <img src="https://api.iconify.design/lucide/circle-check.svg?color=%230078D4" width="18" height="18" alt="Required"> | <img src="https://api.iconify.design/lucide/minus.svg?color=%230078D4" width="18" height="18" alt="Not required"> |
| Unit tests | <img src="https://api.iconify.design/lucide/circle-check.svg?color=%230078D4" width="18" height="18" alt="Required"> | <img src="https://api.iconify.design/lucide/circle-check.svg?color=%230078D4" width="18" height="18" alt="Required"> | <img src="https://api.iconify.design/lucide/minus.svg?color=%230078D4" width="18" height="18" alt="Not required"> |
| Integration tests | <img src="https://api.iconify.design/lucide/clock-3.svg?color=%23DBAB09" width="18" height="18" alt="Pending"> | <img src="https://api.iconify.design/lucide/clock-3.svg?color=%23DBAB09" width="18" height="18" alt="Pending"> | <img src="https://api.iconify.design/lucide/minus.svg?color=%230078D4" width="18" height="18" alt="Not required"> |
| SonarQube Quality Gate | <img src="https://api.iconify.design/lucide/clock-3.svg?color=%23DBAB09" width="18" height="18" alt="Pending"> | <img src="https://api.iconify.design/lucide/clock-3.svg?color=%23DBAB09" width="18" height="18" alt="Pending"> | <img src="https://api.iconify.design/lucide/minus.svg?color=%230078D4" width="18" height="18" alt="Not required"> |
| Vulnerability scanning | <img src="https://api.iconify.design/lucide/circle-check.svg?color=%230078D4" width="18" height="18" alt="Required"> | <img src="https://api.iconify.design/lucide/circle-check.svg?color=%230078D4" width="18" height="18" alt="Required"> | <img src="https://api.iconify.design/lucide/circle-check.svg?color=%230078D4" width="18" height="18" alt="Required"> |
| Secret scanning | <img src="https://api.iconify.design/lucide/circle-check.svg?color=%230078D4" width="18" height="18" alt="Required"> | <img src="https://api.iconify.design/lucide/circle-check.svg?color=%230078D4" width="18" height="18" alt="Required"> | <img src="https://api.iconify.design/lucide/circle-check.svg?color=%230078D4" width="18" height="18" alt="Required"> |
| E2E tests | <img src="https://api.iconify.design/lucide/minus.svg?color=%230078D4" width="18" height="18" alt="Not required"> | <img src="https://api.iconify.design/lucide/clock-3.svg?color=%23DBAB09" width="18" height="18" alt="Pending"> | <img src="https://api.iconify.design/lucide/minus.svg?color=%230078D4" width="18" height="18" alt="Not required"> |
| Performance tests | <img src="https://api.iconify.design/lucide/minus.svg?color=%230078D4" width="18" height="18" alt="Not required"> | <img src="https://api.iconify.design/lucide/clock-3.svg?color=%23DBAB09" width="18" height="18" alt="Pending"> | <img src="https://api.iconify.design/lucide/minus.svg?color=%230078D4" width="18" height="18" alt="Not required"> |
| Load tests | <img src="https://api.iconify.design/lucide/minus.svg?color=%230078D4" width="18" height="18" alt="Not required"> | <img src="https://api.iconify.design/lucide/clock-3.svg?color=%23DBAB09" width="18" height="18" alt="Pending"> | <img src="https://api.iconify.design/lucide/minus.svg?color=%230078D4" width="18" height="18" alt="Not required"> |
| Database migration validation | <img src="https://api.iconify.design/lucide/minus.svg?color=%230078D4" width="18" height="18" alt="Not required"> | <img src="https://api.iconify.design/lucide/clock-3.svg?color=%23DBAB09" width="18" height="18" alt="Pending"> | <img src="https://api.iconify.design/lucide/minus.svg?color=%230078D4" width="18" height="18" alt="Not required"> |
| Artifact generation | <img src="https://api.iconify.design/lucide/minus.svg?color=%230078D4" width="18" height="18" alt="Not required"> | <img src="https://api.iconify.design/lucide/circle-check.svg?color=%230078D4" width="18" height="18" alt="Required"> | <img src="https://api.iconify.design/lucide/minus.svg?color=%230078D4" width="18" height="18" alt="Not required"> |
| Artifact verification | <img src="https://api.iconify.design/lucide/minus.svg?color=%230078D4" width="18" height="18" alt="Not required"> | <img src="https://api.iconify.design/lucide/circle-check.svg?color=%230078D4" width="18" height="18" alt="Required"> | <img src="https://api.iconify.design/lucide/circle-check.svg?color=%230078D4" width="18" height="18" alt="Required"> |
| Manual approval | <img src="https://api.iconify.design/lucide/circle-x.svg?color=%230078D4" width="18" height="18" alt="Not required"> | <img src="https://api.iconify.design/lucide/circle-x.svg?color=%230078D4" width="18" height="18" alt="Not required"> | <img src="https://api.iconify.design/lucide/circle-x.svg?color=%230078D4" width="18" height="18" alt="Not required"> |
| Automatic deployment | <img src="https://api.iconify.design/lucide/clock-3.svg?color=%23DBAB09" width="18" height="18" alt="Pending"> | <img src="https://api.iconify.design/lucide/clock-3.svg?color=%23DBAB09" width="18" height="18" alt="Pending"> | <img src="https://api.iconify.design/lucide/clock-3.svg?color=%23DBAB09" width="18" height="18" alt="Pending"> |
| Smoke tests | <img src="https://api.iconify.design/lucide/clock-3.svg?color=%23DBAB09" width="18" height="18" alt="Pending"> | <img src="https://api.iconify.design/lucide/clock-3.svg?color=%23DBAB09" width="18" height="18" alt="Pending"> | <img src="https://api.iconify.design/lucide/clock-3.svg?color=%23DBAB09" width="18" height="18" alt="Pending"> |
| Health checks | <img src="https://api.iconify.design/lucide/clock-3.svg?color=%23DBAB09" width="18" height="18" alt="Pending"> | <img src="https://api.iconify.design/lucide/clock-3.svg?color=%23DBAB09" width="18" height="18" alt="Pending"> | <img src="https://api.iconify.design/lucide/clock-3.svg?color=%23DBAB09" width="18" height="18" alt="Pending"> |
| Automatic rollback | <img src="https://api.iconify.design/lucide/clock-3.svg?color=%23DBAB09" width="18" height="18" alt="Pending"> | <img src="https://api.iconify.design/lucide/clock-3.svg?color=%23DBAB09" width="18" height="18" alt="Pending"> | <img src="https://api.iconify.design/lucide/clock-3.svg?color=%23DBAB09" width="18" height="18" alt="Pending"> |
| Semantic versioning | <img src="https://api.iconify.design/lucide/minus.svg?color=%230078D4" width="18" height="18" alt="Not required"> | <img src="https://api.iconify.design/lucide/minus.svg?color=%230078D4" width="18" height="18" alt="Not required"> | <img src="https://api.iconify.design/lucide/circle-check.svg?color=%230078D4" width="18" height="18" alt="Required"> |
| Release generation | <img src="https://api.iconify.design/lucide/minus.svg?color=%230078D4" width="18" height="18" alt="Not required"> | <img src="https://api.iconify.design/lucide/minus.svg?color=%230078D4" width="18" height="18" alt="Not required"> | <img src="https://api.iconify.design/lucide/circle-check.svg?color=%230078D4" width="18" height="18" alt="Required"> |
| Changelog generation | <img src="https://api.iconify.design/lucide/minus.svg?color=%230078D4" width="18" height="18" alt="Not required"> | <img src="https://api.iconify.design/lucide/minus.svg?color=%230078D4" width="18" height="18" alt="Not required"> | <img src="https://api.iconify.design/lucide/circle-check.svg?color=%230078D4" width="18" height="18" alt="Required"> |
| Result notifications | <img src="https://api.iconify.design/lucide/clock-3.svg?color=%23DBAB09" width="18" height="18" alt="Pending"> | <img src="https://api.iconify.design/lucide/clock-3.svg?color=%23DBAB09" width="18" height="18" alt="Pending"> | <img src="https://api.iconify.design/lucide/clock-3.svg?color=%23DBAB09" width="18" height="18" alt="Pending"> |

The matrix is the target policy. SonarQube and AWS application deployment remain pending. Terraform provides a Learner Lab host foundation; service delivery, credentials and runtime verification still require configuration. Integration, database-migration, E2E, performance, load, smoke, health, and rollback checks also remain pending until their harnesses or a deployment environment exist. `.github/workflows/deploy.yml` records this status and performs no deployment. The staging workflow builds, tests, and uploads checksummed artifacts; the production workflow retrieves and verifies the artifact built from the exact staging commit. Pending environment checks are not reported as passed.

### Part 1. Workflow files

```mermaid
flowchart LR
    Feature["feature/*"] -->|Pull request| DevChecks["commitlint.yml<br/>quality.yml<br/>security.yml"]
    DevChecks --> Dev["dev"]
    Dev -->|promote.yml| StagingChecks["quality.yml<br/>security.yml<br/>staging.yml"]
    StagingChecks --> Staging["staging"]
    Staging -->|promote.yml| MainChecks["quality.yml<br/>security.yml<br/>production.yml"]
    MainChecks --> Main["main"]
    Main -.->|Merged staging-to-main PRs| Metrics["update-metrics.yml<br/>update_lead_time.py<br/>p50 and p90"]
    Metrics -.->|Updates| Badges["README p50 and p90 badges"]
    Main -.->|AWS pending| Deploy["deploy.yml"]
```

`feature/*` branches are short-lived; create pull requests into `dev`. The persistent branches are `dev`, `staging`, and `main`. The current p50 and p90 badges measure the open time of `staging` → `main` pull requests, not the full `feature` → `main` journey.

---

<a id="aws-learner-lab"></a>
## 11. AWS Academy Learner Lab infrastructure

The [Terraform configuration](infrastructure/terraform/README.md) prepares a dedicated network and one EC2 Docker host using the existing `LabInstanceProfile`, temporary lab credentials and an explicit account guard. It creates no IAM roles. Region, instance and disk settings are constrained for the lab; check your course's current service restrictions and budget before applying.

Application delivery to Linux, cloud runtime verification and automatic AWS deployment remain pending. The host bootstrap does not start the platform. Follow the Terraform guide for planning, access and data-preserving cleanup.

### Future work: complete platform deployment

Prepare one coordinated Docker Compose deployment on the EC2 host for the HealOps Rust API and React client, Auth, Products, Orders, the Microservices React client, and two separate PostgreSQL instances. Keep the Terraform `network`, `security` and `compute` modules focused on AWS infrastructure; application services do not each require a Terraform module.

Add optional Compose profiles for Prometheus/Grafana observability and Traefik/CrowdSec/bouncer protection. Build deployable images for HealOps and both clients, adapt the container inventory from WSL to Linux Docker, and coordinate secrets, networks, startup readiness, artifact delivery and updates. Keep Kibana and its log backend, along with ML, outside the default deployment until their resource needs and lab suitability have been evaluated.

### Current limitations

- Terraform currently provisions only the host and network. Docker Compose installation, application deployment, cloud health checks and rollback remain pending; the lab environment has not validated this configuration.
- With default database settings, the existing Compose memory ceilings total approximately 5 GiB for PostgreSQL, the three Java services, network protection and metrics observability. This excludes HealOps, client hosting, Docker and the operating system. These are configured ceilings, not measured simultaneous usage; the default 4 GiB `t3.medium` cannot accommodate all services reaching those limits together.
- Evaluate an 8 GiB `t3.large` as an initial candidate for the full current stack only if the active lab permits it and the remaining budget supports it. Measure memory, CPU, disk and sustained workload behavior before treating that size as sufficient. Build artifacts before delivery to reduce compilation load on the lab host.
- The active Learner Lab instructions determine allowed regions, instance types, IAM access and quotas. Temporary credentials expire, public addresses can change across sessions, and stopping a session does not remove persistent storage costs.
- One EC2 host shares CPU, memory and a failure domain across all containers. It is a teaching deployment without high availability. Host replacement or termination deletes its Terraform-managed root disk, including local database volumes; preserve required data before either operation.

<a id="container-monitoring"></a>
## 12. Container monitoring

HealOps defaults to `AIOPS_MODE=containers`. This mode reads container state, displays availability alerts, and identifies unavailable dependencies. It does not run model inference or recovery commands. The existing advanced APIs remain available for compatibility; enable `AIOPS_MODE=advanced` explicitly to use the previous inference configuration.

### Local startup

From the repository root, with the existing local secrets initialized:

```powershell
dev-tools healops start-rust
```

In another terminal, start the client:

```powershell
cd apps/healops/client
pnpm dev
```

Open the address printed by Vite. The backend provisions `healops-local` on startup and writes its generated password to the root `users.md`, which Git ignores. Existing credentials are reused; the file is never overwritten. Credentials stay on the backend and are entered through the normal login form. `AIOPS_USERS_FILE` can select another local credential file using the same `username:` and `password:` lines.

The default inventory observes Auth, Products and Orders in the Ubuntu WSL Docker engine, and their shared PostgreSQL container in the local Docker engine. The HealOps database is separate and supports authentication and platform storage; it is not a monitored workload database.

### Inventory configuration

Set `AIOPS_CONTAINER_TARGETS_FILE` to a local JSON file with exact container names. This is useful for deployment suffixes or different Compose project names. For example:

```json
[
  {"name":"microservices-products","label":"Products","kind":"service","engine":"wsl","dependsOn":["app-personal-distribuidas-microservices-postgres-1"]},
  {"name":"app-personal-distribuidas-microservices-postgres-1","label":"Microservices PostgreSQL","kind":"database","engine":"docker","dependsOn":[]}
]
```

Supported engines are `docker` (the backend host) and `wsl` (`AIOPS_OBSERVER_WSL_DISTRIBUTION`, default `Ubuntu`). Inventory names must be unique and dependencies must refer to inventory entries. No shell commands are accepted from HTTP requests.

### Interpreting the dashboard

The observer schedules a read every three seconds, queries both engines concurrently, and bounds each engine query to fifteen seconds. Slow engine queries delay the next observation; the browser refreshes every three seconds and shows the observation time. A failed engine query produces `UNKNOWN`, never a healthy or stopped result. An engine response without an expected container produces `MISSING`. Non-running containers produce `STOPPED`. The dashboard displays alerts until availability returns, along with the latest observation and state change time.

The deployment CLI verifies the containers' readiness health checks inside WSL. RootlessKit exposes public loopback ports `18081` through `18083`, forwarding to internal ports `18181` through `18183` to avoid loopback listener collisions. Access to those WSL ports from Windows depends on the local WSL networking configuration; container monitoring uses the Docker CLI directly.

If the microservices database stops, the database is shown as unavailable and each dependent service is identified as affected. A running container does not establish application health, and dependency impact is not a model diagnosis. There are no restart controls or autonomous actions in this dashboard.

---

<div align="center">

Built with Rust, Java, React, and Python.

</div>
