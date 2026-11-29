# AGENTS.md — Project Guide

## 1. Mission

Build and maintain a platform for observing distributed systems, detecting incidents, and supporting diagnosis and recovery. The repository also contains a distributed-services laboratory for validating authentication, products, and orders in a controlled environment.

## 2. Workstation

Values collected on Windows on November 28, 2026. Available disk space refers to drive `C:`, where the repository is located, and changes with usage.

| Resource | Specification |
|---|---|
| Operating system | Windows 11 Pro, build 26300 |
| CPU | Intel Core i7-10610U @ 1.80 GHz; 4 cores, 8 logical processors |
| RAM | 32 GB installed (31.7 GiB visible to Windows) |
| Available disk space | 76.93 GB on `C:` |

## 3. Technologies

Versions declared by the project or observed in the local environment. Requirements expressed as ranges are marked as such; consult each area's lockfiles for resolved versions.

| Technology | Exact version / requirement | Usage |
|---|---|---|
| Rust | Stable toolchain; MSRV 1.88; local 1.100.0 | HealOps backend and agents (`apps/healops/server`) |
| Axum | 0.8.9 | Rust backend HTTP API |
| Java | Maven requires 25; local 21.0.13 | Laboratory services; install Java 25 to build the full reactor |
| Spring Boot | 4.1.2 | Laboratory Products and Orders services |
| Quarkus | 3.40.1.2 | Laboratory Auth service |
| PostgreSQL | `18.7-bookworm` image | Separate persistence for HealOps and the laboratory |
| React / React DOM | 19.3.1 | Web clients |
| TypeScript | 7.0.2 | Web client typing |
| Vite | 8.3.8 | Web development and bundling |
| Node.js / pnpm | Local 24.20.0 / 12.18.0 | Web tooling and commit validation |
| Python | Local 3.12.10; ML requires `>=3.11,<3.14` | Tools and models in `apps/workloads/model` |
| Docker CLI | Local 29.8.0 | Database and workload containers |
| Commitlint | 21.3.0 | Conventional Commit message validation |

## 4. Software architecture

- **HealOps:** React client and Rust backend for observability, diagnosis, and distributed-service operations.
- **Laboratory:** independent Auth (Quarkus), Products, and Orders (Spring Boot) services, with their clients and databases.
- **Model:** ML code and dependencies live in `apps/workloads/model`; run them only when explicitly requested.
- **Infrastructure:** Compose, database initialization, and observability configuration live in `infrastructure/`.
- Keep each workload within its area and respect contracts between components. Consult `README.md` and nearby manifests before changing boundaries or technologies.

## 5. System flow

```mermaid
flowchart LR
    Telemetry[Services and telemetry] --> HealOps[HealOps: observe and diagnose]
    Model[ML model, when applicable] --> HealOps
    HealOps --> Operator[Operator reviews evidence]
    Operator --> Action[Authorized recovery]
    Lab[Laboratory: Auth, Products, and Orders] --> Databases[(PostgreSQL)]
    Infra[Compose and observability] -. runs and monitors .-> HealOps
    Infra -. runs and monitors .-> Lab
```

## 6. Python Git tool and Commitlint

- Create commits only with `python scripts/git/commit.py`, run from the repository root without arguments. The startup screen is a compact colored menu and does not print `git status` automatically. Manual mode shows a summary of staged and unstaged changes. Agent mode prints the full `git status`, `git diff`, and `git diff --cached`; analyze that evidence to identify one logical change and propose its semantic message. The tool validates the message with Commitlint and asks for confirmation before committing only the staged changes.
- Stage only files belonging to the commit being prepared. Do not bypass this flow with direct `git commit`, skip hooks, or include unrelated changes.
- Messages must follow Conventional Commits, for example `docs: update the project guide`. The `.github/workflows/commitlint.yml` workflow validates commits in pull requests targeting `main` or `development`, and on pushes to either branch.
- Do not push or merge without an applicable instruction. Do not create commits while editing documentation unless asked.
- Never publish a local working branch from this workspace unless the user explicitly requests that `development` be published to run its GitHub workflows. Do not push `codex/*` or other local branches to the remote.
- Keep requested work in this checkout and preserve it locally. If remote integration is explicitly requested, push only `main`, except for the specific user-authorized `development` workflow branch. If GitHub protection rejects a push to `main` because it requires a pull request or checks, stop and report the blocker; never disable protection or publish a different branch as a workaround.

## 7. `rg`, `Get-Content`, and `apply_patch`

- Use `rg` and `rg --files` to search text and locate files quickly.
- For short reads or specific sections, prefer `rg -n` or a bounded `Get-Content` selection.
- Use `Get-Content -Raw` when the full contents are needed; avoid dumping large, unrelated files.
- Use `apply_patch` for small, localized changes. Review the diff after editing and preserve pre-existing user changes.

## 8. Documentation and conversation language

- Keep project documentation in English to reduce token usage when sharing it with AI tools.
- Respond to the user in Spanish by default, even when the project documentation is in English. Use another language only when the user explicitly requests it.
