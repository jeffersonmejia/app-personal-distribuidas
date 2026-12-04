# Local HTTP protection

Traefik is the only published application entry point. CrowdSec reads its access logs;
the separate bouncer streams local blocking decisions every five seconds. No Docker
socket is mounted. Auth, Products, and Orders use an internal network with the existing
microservices PostgreSQL container. HealOps keeps its separate database and authentication.

## Start

Build the repository CLI and workload images using the existing documented commands.
Then run from the repository root:

```powershell
dev-tools network start --database-container <existing-microservices-postgres-container>
dev-tools network status
```

The start command transfers missing local workload images from WSL Ubuntu to Docker
Desktop, creates the private network, attaches the selected running PostgreSQL container,
and starts this Compose project. It does not initialize, reset, or remove databases.
Generated keys and proxy logs stay under the ignored `.secrets/network/` directory.
The bouncer key is provided through ignored environment files; Docker administrators
can inspect container environment variables. CrowdSec's database and configuration use
named volumes. Central API communication and enrollment are disabled; initial Hub collection
installation still requires downloads from CrowdSec's repositories.

The protected API listens on `http://127.0.0.1:18280`. Original `/api/v1/auth`,
`/api/v1/products`, and `/api/v1/orders` paths are preserved, with optional existing
`/lab-api/<service>` prefixes. Internal evaluation, health and metrics endpoints are
not routed publicly. The microservices client development proxy defaults to this gateway.
Production clients must use this same-origin gateway or explicitly configured CORS and TLS.

After confirming readiness, stop the previous workload instances and remove only their
owned port mappings with `dev-tools microservices ports remove`. Keep their containers
and mapping manifest available for rollback. The start command deliberately preserves
previous instances; it cannot infer their ownership.

## Observe in HealOps

Set `AIOPS_NETWORK_LOG_FILE` to the absolute path of `.secrets/network/logs/access.log`
in the local root `.env`, then restart HealOps. Its authenticated
[`GET /api/v1/network`](../../apps/healops/contracts/v1/network.yaml) endpoint supplies
the security page with requests, blocks, server errors, per-IP latency and minute buckets.
The observer reads at most 4 MiB every five seconds and retains no traffic database.
Only the current file is sampled, within a 15-minute window; file rotation or sampling
can omit earlier traffic. The UI labels a truncated sample. IP details are capped at 100.
Health and bouncer read APIs bind only to loopback on ports 18281 and 18283.
Availability flags distinguish unavailable sources from zero observations.

The plot compares requests with the percentage blocked per observed IP. Application
authorization failures are excluded from security blocks. Simultaneous blocks and 5xx
responses indicate temporal overlap, not that one caused the other. Docker Desktop or
upstream NAT can collapse several clients into one observed IP. Do not trust arbitrary
forwarded headers to restore an address; configure trusted upstream proxies explicitly.

The default private-IPv4 whitelist parser is disabled so abusive LAN traffic can be
evaluated. Local monitoring uses an unlogged health entry point. Manage explicit
allowlists deliberately to avoid exempting an entire NAT gateway from detection.

## Limits and recovery

The three protection containers are capped at 576 MiB combined and 0.85 CPU, excluding
Docker overhead and the application services. These are ceilings, not measured usage.
Traefik limits each source IP per service router to 20 requests/second with a burst of 40.
Limits use the direct peer address. Ingress does not trust client-provided forwarded
headers. A lightweight watcher in the proxy container checks logs every ten seconds,
rotates at 10 MiB and retains two backups; bursts may temporarily exceed that size. Request headers
and query parameter values are not logged. Security decisions remain local to CrowdSec.

Infrastructure uses `restart: unless-stopped`. A running unhealthy process is not
automatically restarted. HealOps never changes rules, removes bans, or restarts services
through this integration. Inspect local decisions with
`docker compose -p healops-protection -f infrastructure/network/compose.yaml exec crowdsec cscli decisions list`.
To remove an identified false block, an operator can use the corresponding `cscli decisions
delete --ip <address>` command. Preserve volumes when stopping the project.

This is local HTTP flood mitigation. It does not absorb attacks that saturate the uplink.
LAN or public exposure, certificates, upstream protection, and controlled load exercises
require explicit configuration and approval. No attack generator is included or run.

References: [Traefik rate limits](https://doc.traefik.io/traefik/reference/routing-configuration/http/middlewares/ratelimit/),
[CrowdSec Docker](https://docs.crowdsec.net/u/getting_started/installation/docker/),
[bouncer source](https://github.com/samuelba/traefik_crowdsec_bouncer).
