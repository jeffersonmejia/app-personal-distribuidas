# Optional HealOps incident list cache

Redis caches only authenticated `GET /api/v1/incidents` list reads in HealOps. It
reduces repeated PostgreSQL count and page queries across readers and backend
instances using the same database connection configuration. The source database
is always PostgreSQL. HTTP routes, authentication, and response shapes are unchanged.

The first five pages (page indices 0–4, sizes 1–100) are eligible. Cache keys include
page, size, status filter, schema version, and an opaque database scope. Every page
expires within two seconds of its original read start; slow database reads cannot
extend that freshness window. Successful incident creation, severity changes, and
resolution through the observation store switch the cache generation before the
WebSocket status event is published. In-flight reads can only fill the old generation.
Ordinary observation timestamp updates and writes from other paths rely on the TTL.

Incident detail, per-user notifications, authentication, metrics collection, policies,
recovery approval, execution, and verification bypass this cache. In containers mode,
the manual recovery dashboard uses its existing state; this cache applies to the
separate incident list, not the manual recovery state document.

## Start locally

From the repository root:

```powershell
docker compose --file infrastructure/cache/compose.yaml up -d --wait
```

Set the following line in the ignored root `.env`, then start/restart HealOps using
the existing local CLI:

```dotenv
AIOPS_REDIS_URL=redis://127.0.0.1:56379/0
```

```powershell
dev-tools healops start-rust
```

The cache is an independent Compose project and is not started by `platform start`.
Leave `AIOPS_REDIS_URL` unset or empty to retain direct PostgreSQL reads. The backend
validates the configured URL but connects lazily: Redis being stopped does not
prevent HealOps startup. This local adapter accepts only numeric IPv4 loopback URLs.

## Failure and resource bounds

Redis I/O has a 40 ms budget per cache operation. Failed operations bypass the cache
for at least five seconds in that backend instance and fall back to PostgreSQL.
Database failures are returned normally; failed reads are never cached. Pages are
limited to 256 KiB of JSON. Redis has a 64 MiB eviction budget and a 128 MiB container
limit. It has no persistence volume, RDB snapshots, or append-only log: losing cache
contents is expected. Its port is published only on loopback for local development.

Debug logs record cache hit/miss outcomes without logging records or connection URLs.
Measure hit rate, PostgreSQL query load, and endpoint p95 latency before claiming a
performance improvement. With low request volume, Redis may add latency.

To inspect the cache service without exposing record values:

```powershell
docker compose --file infrastructure/cache/compose.yaml exec redis redis-cli INFO stats
```

To stop the optional cache:

```powershell
docker compose --file infrastructure/cache/compose.yaml stop
```
