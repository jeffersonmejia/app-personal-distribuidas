# Container monitoring

HealOps defaults to `AIOPS_MODE=containers`. This mode reads container state, displays availability alerts, and identifies unavailable dependencies. It does not run model inference or recovery commands. The existing advanced APIs remain available for compatibility; enable `AIOPS_MODE=advanced` explicitly to use the previous inference configuration.

## Local startup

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

## Inventory configuration

Set `AIOPS_CONTAINER_TARGETS_FILE` to a local JSON file with exact container names. This is useful for deployment suffixes or different Compose project names. For example:

```json
[
  {"name":"microservices-products","label":"Products","kind":"service","engine":"wsl","dependsOn":["app-personal-distribuidas-microservices-postgres-1"]},
  {"name":"app-personal-distribuidas-microservices-postgres-1","label":"Microservices PostgreSQL","kind":"database","engine":"docker","dependsOn":[]}
]
```

Supported engines are `docker` (the backend host) and `wsl` (`AIOPS_OBSERVER_WSL_DISTRIBUTION`, default `Ubuntu`). Inventory names must be unique and dependencies must refer to inventory entries. No shell commands are accepted from HTTP requests.

## Interpreting the dashboard

The observer schedules a read every three seconds, queries both engines concurrently, and bounds each engine query to fifteen seconds. Slow engine queries delay the next observation; the browser refreshes every three seconds and shows the observation time. A failed engine query produces `UNKNOWN`, never a healthy or stopped result. An engine response without an expected container produces `MISSING`. Non-running containers produce `STOPPED`. The dashboard displays alerts until availability returns, along with the latest observation and state change time.

The deployment CLI verifies the containers' readiness health checks inside WSL. RootlessKit exposes public loopback ports `18081` through `18083`, forwarding to internal ports `18181` through `18183` to avoid loopback listener collisions. Access to those WSL ports from Windows depends on the local WSL networking configuration; container monitoring uses the Docker CLI directly.

If the microservices database stops, the database is shown as unavailable and each dependent service is identified as affected. A running container does not establish application health, and dependency impact is not a model diagnosis. There are no restart controls or autonomous actions in this dashboard.
