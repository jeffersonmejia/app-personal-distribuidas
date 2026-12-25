<div align="center">

<img src="https://api.iconify.design/lucide/compass.svg?color=%230078D4" width="64" height="64" alt="">

# Agent guide

### Working map, engineering rules, and repository workflows

</div>

---

## <img src="https://api.iconify.design/lucide/target.svg?color=%230078D4" width="26" height="26" align="center" alt=""> Mission and boundaries

This repository is a monorepo for HealOps, a platform for observing and diagnosing distributed systems, and a controlled group of microservices for authentication, products, and orders. It also contains local infrastructure and an optional ML workload.

Keep changes within the component that owns them. Before changing a boundary, API, database contract, or technology, read the relevant README, manifest, and nearby implementation. Preserve compatibility between services and clients unless the task explicitly calls for a contract change.

| | Area | Location | Responsibility |
|:-:| --- | --- | --- |
| <img src="https://api.iconify.design/lucide/activity.svg?color=%230078D4" width="20" height="20" alt=""> | HealOps backend | `apps/healops/server/` | Rust API, agents, and backend services |
| <img src="https://api.iconify.design/lucide/panels-top-left.svg?color=%230078D4" width="20" height="20" alt=""> | HealOps client | `apps/healops/client/` | React web client |
| <img src="https://api.iconify.design/lucide/file-code-2.svg?color=%230078D4" width="20" height="20" alt=""> | HealOps contracts | `apps/healops/contracts/` | Shared API and event contracts |
| <img src="https://api.iconify.design/lucide/key-round.svg?color=%230078D4" width="20" height="20" alt=""> | Microservices Auth | `apps/workloads/microservices/auth/` | Quarkus authentication service |
| <img src="https://api.iconify.design/lucide/package.svg?color=%230078D4" width="20" height="20" alt=""> | Microservices Products and Orders | `apps/workloads/microservices/products/`, `apps/workloads/microservices/orders/` | Spring Boot services |
| <img src="https://api.iconify.design/lucide/brain.svg?color=%230078D4" width="20" height="20" alt=""> | ML workload | `apps/workloads/ml/` | Model training and evaluation |
| <img src="https://api.iconify.design/lucide/database.svg?color=%230078D4" width="20" height="20" alt=""> | Databases | `compose.yaml`, `infrastructure/database/` | Separate PostgreSQL instances and initialization scripts for HealOps and Microservices |
| <img src="https://api.iconify.design/lucide-chart-no-axes-combined.svg?color=%230078D4" width="20" height="20" alt=""> | Metrics observability | `infrastructure/observability/` | Its Compose project runs Prometheus and Grafana; local executable commands remain available. This is separate from the database Compose project. |
| <img src="https://api.iconify.design/lucide-network.svg?color=%230078D4" width="20" height="20" alt=""> | Network gateway | `infrastructure/network/` | Traefik routes local API traffic; the directory contains the Compose project that integrates the protected workload. |
| <img src="https://api.iconify.design/lucide-shield.svg?color=%230078D4" width="20" height="20" alt=""> | Security detection | `infrastructure/security/` | CrowdSec acquisition configuration for IOC/security-signal detection from gateway logs; its bouncer applies local decisions. |
| <img src="https://api.iconify.design/lucide/cloud.svg?color=%230078D4" width="20" height="20" alt=""> | AWS lab infrastructure | `infrastructure/terraform/` | EC2 and network foundation for AWS Academy Learner Lab; reuses `LabInstanceProfile` without managing IAM. Application deployment remains pending. |
| <img src="https://api.iconify.design/lucide-wrench.svg?color=%230078D4" width="20" height="20" alt=""> | Local CLI and quality checks | `tools/`, `quality/`, `.github/workflows/` | Local operations, integration checks, and CI |

```mermaid
flowchart LR
    Telemetry[Services and telemetry] --> HealOps[HealOps: observe and diagnose]
    HealOps --> Operator[Operator reviews evidence]
    Operator --> Action[Authorized recovery]
    Lab[Microservices: Auth, Products, Orders] --> Databases[(Separate PostgreSQL databases)]
    DB[Database infrastructure<br/>PostgreSQL] -. persists .-> HealOps
    DB -. persists .-> Lab
    Metrics[Metrics observability<br/>Prometheus and Grafana] -. observes .-> HealOps
    Metrics -. observes .-> Lab
    Gateway[Network gateway<br/>Traefik] -. routes .-> Lab
    Security[Security detection<br/>CrowdSec] -. analyzes gateway logs .-> Gateway
    Model[Optional ML workload] -. when requested .-> HealOps
```

Infrastructure is split by responsibility under `infrastructure/`; see its [map](infrastructure/README.md). The root Compose file provisions the two PostgreSQL databases; Prometheus and Grafana provide metrics observability; Traefik handles network routing; and CrowdSec configuration lives under security detection, integrated by the network Compose project. These areas use different technologies and startup workflows. Do not assume one Compose command starts the whole platform. Keep IOC/security detection distinct from metrics dashboards and network routing when changing these components.

### Future work: log observability with Kibana

Evaluate the separate Kibana log pipeline documented in [`infrastructure/observability/kibana/README.md`](infrastructure/observability/kibana/README.md). Prometheus remains in its own metrics directory. Kibana would require a compatible log store such as Elasticsearch or OpenSearch, log collection and retention policies, and resource measurements. Assess storage, memory, and CPU costs before enabling it locally or in CI. Kibana and its log backend are not currently part of the repository infrastructure.

## <img src="https://api.iconify.design/lucide/layers-3.svg?color=%230078D4" width="26" height="26" align="center" alt=""> Technology map

Use the repository manifests and lockfiles as the source of truth. The following versions are declared by the project; local tool versions may differ.

| | Component | Project requirement |
|:-:| --- | --- |
| <img src="https://api.iconify.design/simple-icons/rust.svg?color=%23CE412B" width="20" height="20" alt=""> | Rust backend | Stable Rust, MSRV 1.88; Axum 0.8.9 |
| <img src="https://api.iconify.design/simple-icons/quarkus.svg?color=%234695EB" width="20" height="20" alt=""> | Microservices Auth | Java 21; Quarkus 3.40.1.2 |
| <img src="https://api.iconify.design/simple-icons/springboot.svg?color=%236DB33F" width="20" height="20" alt=""> | Microservices Products and Orders | Java 21; Spring Boot 4.1.2 |
| <img src="https://api.iconify.design/simple-icons/react.svg?color=%2361DAFB" width="20" height="20" alt=""> | Web client | React 19.3.1, TypeScript 7.0.2, Vite 8.3.8, pnpm 12.18.0 |
| <img src="https://api.iconify.design/simple-icons/postgresql.svg?color=%234169E1" width="20" height="20" alt=""> | Persistence | PostgreSQL `18.7-bookworm`; separate HealOps and microservices instances |
| <img src="https://api.iconify.design/simple-icons/python.svg?color=%233776AB" width="20" height="20" alt=""> | ML workload | Python `>=3.11,<3.14`; dependencies are managed in `apps/workloads/ml/` |

Check the component's manifest and lockfile before relying on or changing a version. Do not upgrade dependencies or introduce a new runtime without a task need.

## <img src="https://api.iconify.design/lucide/clipboard-check.svg?color=%230078D4" width="26" height="26" align="center" alt=""> Change and verification practices

- Read `README.md`, the relevant component README, and local instructions before making a change. Follow any more specific `AGENTS.md` located nearer to the files being changed.
- Keep each change focused and preserve unrelated work in the checkout and other worktrees.
- Use short-lived `feature/<name>` branches for pull requests into `dev`; promote through the persistent `dev`, `staging`, and `main` branches. Do not create other persistent branches.
- Do not run the ML workload, external integrations, destructive data operations, or production recovery actions unless the user requests them.
- Do not add or run tests unless requested. When verification is requested, prefer the same checks used by CI and report what ran and what did not.
- CI checks are defined in `.github/workflows/quality.yml` and `.github/workflows/security.yml`. Staging artifact validation is in `.github/workflows/staging.yml`; production release controls are in `.github/workflows/production.yml`. SonarQube, AWS deployment, and environment-dependent E2E/performance/load checks remain pending until configured; never report a pending check as passed. Run only the relevant checks for the requested change.
- Useful component commands, from the indicated directory:

  | Component | Commands |
  | --- | --- |
  | Rust (`apps/healops/server/`) | `cargo fmt --all -- --check`; `cargo clippy --all-targets -- -D warnings`; `cargo test` |
  | Java (`apps/`) | `./mvnw --batch-mode --no-transfer-progress test` (PowerShell: `./mvnw.cmd -B -DskipTests package` for a package build) |
  | HealOps web client (`apps/healops/client/`) | `pnpm lint`; `pnpm test`; `pnpm build` |
  | ML (`apps/workloads/ml/`) | `uv sync --locked`; in PowerShell set `$env:PYTHONPATH = "src"`, then run `uv run --locked python -m unittest discover -s tests -v` |

- Use `rg` and `rg --files` for repository searches. For short reads, use `rg -n` or bounded `Get-Content`; use `Get-Content -Raw` only when the full file is needed. Use `apply_patch` for localized edits, then inspect the diff.

## <img src="https://api.iconify.design/lucide/git-branch.svg?color=%230078D4" width="26" height="26" align="center" alt=""> Git and GitHub workflow

- Create commits only through `dev-tools git commit` from the repository root. Stage only files belonging to the intended commit. The CLI displays the change context, validates the Conventional Commit message with Commitlint, and asks before committing staged files.
- Do not bypass this flow with direct `git commit` or skipped hooks. Do not create a commit for documentation changes unless the user asks.
- Use Conventional Commit messages, such as `docs: clarify local startup steps` or `fix(auth): validate token expiry`.
- Push feature commits to their matching `origin/feature/<name>` branch to open a pull request into `dev`. For direct commits made on `dev`, always push to `origin/dev`. Promote `dev` to `staging` and `staging` to `main` through pull requests that merge automatically after required checks pass. Commitlint and quality workflows target pull requests to `dev`, `staging`, and `main`.
- Keep task branches unpublished unless they use the requested `feature/<name>` flow. Do not bypass branch protections; if GitHub blocks an authorized update, report the blocker.

## <img src="https://api.iconify.design/lucide/book-open-check.svg?color=%230078D4" width="26" height="26" align="center" alt=""> Documentation and skills

- Keep repository documentation in English. Respond to the user in Spanish by default unless they request another language.
- Use concise, verifiable prose. Do not include credentials, local secrets, or machine-specific values that are likely to become stale.
- Use installed skills as focused guidance alongside repository instructions, code, manifests, and lockfiles; repository sources remain authoritative. Confirm each skill is available in the active session, read its `SKILL.md` and any referenced resources before applying it, and do not install skills unless the user asks. Use only the skills relevant to the current task.
- For Rust work in `apps/healops/server/`, start with `rust-router`; follow its routing guidance to any more specific Rust skill needed for ownership, async, errors, performance, or domain design.
- For Java services, use `quarkus-update` for `apps/workloads/microservices/auth/` and `java-springboot` for `apps/workloads/microservices/products/` and `apps/workloads/microservices/orders/`.
- For web client work, use `vercel-react-best-practices` for React performance and component patterns, `typescript-advanced-types` for complex type design, and `vite` for Vite configuration or behavior.
- HealOps web client UI design rules (`apps/healops/client/`):
  - Primary accent color: Apple iOS System Blue (`#007AFF` in light mode, `#0A84FF` in dark mode) with vivid cyan/sky accents — avoid muted/dull blues or flat gray inputs.
  - Visual language: iOS 26/27 **Liquid Glass** (translucent blurred glass surfaces with `backdrop-filter: blur() saturate()`, specular top highlights, hairline `0.5px` rims, and soft focus halos — no harsh/thick borders).
  - Concentric iOS 27 rounding: large rounded cards (`2.35rem` / `1.75rem`), full pill/capsule inputs and buttons (`9999px`), and circular iOS-style checkboxes (`9999px`).
  - Typography, icons, and copy: `SF Pro Display` / `SF Pro Text` / `SF Mono` stack (with `Inter` fallback on Windows), filled SF Symbols-style SVG icons (`src/shared/ui/SfIcon.tsx`), no stacked eyebrow titles above headings, no middle-dot (`·`) separators, and no icon inside the `Entrar` login button.
  - Loading states: visible per-section Liquid Glass shimmer skeletons (`src/shared/ui/Skeleton.tsx`) with smooth in-place opacity fades — never bouncy vertical entrance animations.
- For infrastructure and delivery work, use `docker-compose-patterns` for Compose changes, `prometheus-configuration` or `grafana-dashboards` for observability, and `github-actions-templates` for workflow changes.
- For the optional model workload, use `ml-pipeline-workflow` for end-to-end ML pipelines and `python-testing-patterns` for Python tests. Do not run the workload unless the user requests it.
- For edits to `README.md`, `docs/`, or agent guides including this file, use `professional-documentation`: inspect authoritative repository sources first, write concise and verifiable GitHub Markdown, and check changed links, headings, commands, and diagrams where applicable. Do not add unsupported claims or duplicate existing guidance.

## Herramientas CLI Locales (dev-tools)

Build from the repository root with `cargo build --manifest-path tools/Cargo.toml --release`. The binary is `tools/target/release/dev-tools.exe` on Windows (or `tools/target/release/dev-tools` on Unix). Add `tools/target/release` to `PATH` to invoke `dev-tools` from any directory. Run `dev-tools --help` or `dev-tools <command> --help` for current help.

**Strict rule:** Use `dev-tools <subcommand>` as the first option for every repository task covered below. Do not run the corresponding standalone Python/PowerShell scripts or replace them with long manual command sequences.

| Command | Arguments | Example |
| --- | --- | --- |
| `bootstrap init` | None; creates `.env`, local credentials, and the RSA key pair; refuses to overwrite existing setup. | `dev-tools bootstrap init` |
| `bootstrap init-microservices` | None; creates only missing Microservices credentials. | `dev-tools bootstrap init-microservices` |
| `bootstrap jwt-keygen` | Optional `--private-key PATH`, `--public-key PATH`. | `dev-tools bootstrap jwt-keygen` |
| `git commit` | Interactive; validates and confirms staged files, then pushes the current `dev` or `feature/<name>` branch to its matching remote branch. | `dev-tools git commit` |
| `git commit-metrics` | Automation-only; requires `--message`, stages only `README.md`, commits, and pushes to `origin/dev`. | `dev-tools git commit-metrics --message "docs: update staging-to-main lead-time badges"` |
| `git sync` | Requires a clean working tree on `dev`; fetches, rebases onto `origin/dev`, and pushes. | `dev-tools git sync` |
| `platform start` | Optional `--readiness-timeout SECONDS` (default 300). | `dev-tools platform start --readiness-timeout 300` |
| `healops start-rust` | None; starts the Rust backend (`apps/healops/server/`). | `dev-tools healops start-rust` |
| `microservices start SERVICE` | `SERVICE`: `auth`, `products`, or `orders`; optional `--postgres-port PORT`. | `dev-tools microservices start products` |
| `microservices build` | Optional `--wsl-distribution NAME` (default `Ubuntu`). | `dev-tools microservices build` |
| `microservices deploy` | Optional `--wsl-distribution NAME`, `--postgres-port PORT`, `--container-suffix SUFFIX`, `--port-forward-state PATH`, `--enable-evaluation-faults`. | `dev-tools microservices deploy --postgres-port 55436` |
| `microservices ports ACTION` | `ACTION`: `ensure` or `remove`; `--state-path PATH` required; optional `--wsl-distribution NAME`, `--container-suffix SUFFIX`. | `dev-tools microservices ports ensure --state-path apps/workloads/ml/runs/temp/ports.json` |
| `observability prometheus` | Required `--executable PATH`; optional `--aiops-port PORT` (8080). | `dev-tools observability prometheus --executable C:\tools\prometheus.exe` |
| `observability grafana` | Required `--executable PATH`; optional `--port PORT` (3000), `--prometheus-url URL`. | `dev-tools observability grafana --executable C:\tools\grafana\bin\grafana.exe` |
| `quality contracts` | None. | `dev-tools quality contracts` |
| `quality changed` | Optional `--dry-run`; selects checks from tracked and untracked changes. | `dev-tools quality changed --dry-run` |
| `quality doctor` | None; read-only local prerequisite lookup. | `dev-tools quality doctor` |
| `quality docs-check` | None; checks local links in Markdown files. | `dev-tools quality docs-check` |
| `quality stage003` | Optional `--viewport desktop|mobile|both`, `--scenario events|signals|network`, `--include-accessibility`, `--prometheus-executable PATH`. | `dev-tools quality stage003 --viewport desktop` |
| `quality fault-checks` | Optional `--wsl-distribution NAME` (Ubuntu), `--scenario all|container-stop|latency|http-5xx|dependency|cpu-pressure`. | `dev-tools quality fault-checks --scenario all` |
| `repo context` | Optional `--file PATH`, `--max-bytes N`; prints a compact file context or repository map. | `dev-tools repo context --file apps/healops/server/src/main.rs` |
| `repo status` | None; summarizes branch and working tree. | `dev-tools repo status` |
| `ml colab auth` | Optional `--login` (interactive Google ADC login). | `dev-tools ml colab auth` |
| `ml colab run` | Optional `--session NAME` (`ml`), `--run-id ID`, `--create-session`, `--gpu T4|L4|G4|H100|A100`, `--high-mem`. | `dev-tools ml colab run --session ml --run-id openrca2-run1` |
| `ml colab status` | Required `--run-id ID`. | `dev-tools ml colab status --run-id openrca2-run1` |
| `ml colab resume` | Required `--run-id ID`; optional `--no-log-export`; never starts training again. | `dev-tools ml colab resume --run-id openrca2-run1` |

Global option: `--repo PATH` selects this repository checkout when running outside it.
