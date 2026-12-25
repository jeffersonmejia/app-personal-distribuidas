# Local manual container recovery

This adapter belongs to `AIOPS_MODE=containers`. It does not replace the signed agent
dispatch protocol used in advanced mode. The dashboard provides readiness, editable
policies, active incidents, approval and recovery history for the protected Auth,
Products and Orders deployment.

## Activation and scope

Start the [protected workload](../../../../../../infrastructure/network/README.md).
Set `AIOPS_CONTAINER_RECOVERY_MODE=manual` in the ignored root `.env` and restart
HealOps through `dev-tools healops start-rust`. The default is `disabled`; no automatic
mode exists. `AIOPS_RECOVERY_ENABLED` remains disabled in containers mode.

The existing `AIOPS_CONTAINER_TARGETS_FILE` must include the protected service names
and their database dependency. The executor accepts only the configured Docker
Desktop targets named `healops-protection-{auth,products,orders}-1`, with matching
Compose project and service labels. Container IDs are pinned to each incident and
rechecked before dispatch. WSL targets, databases, security containers, missing
containers, unrelated labels and arbitrary commands cannot be restarted by this API.

## Policies and approval

The default policy for each service requires three consecutive failed observer samples,
permits two authorized attempts per incident, and waits 120 seconds between approvals.
The observer samples every five seconds. A failed sample means stopped/dead or Docker
`unhealthy`; `starting` and unavailable observations do not count as confirmed failures.
Docker healthchecks exercise the service readiness endpoint, including its database.

An administrator can pause a policy or change the failure threshold (3–12), maximum
attempts (1–3) and cooldown (60–3600 seconds). Optimistic policy versions reject stale
edits. A policy edit never executes an action. Only an authenticated administrator
pressing **Approve and restart**, through a CSRF-protected POST for an active incident,
can reserve a restart. The UI label is localized.

All declared dependencies must have a fresh, successful readiness observation.
Missing database configuration and unavailable dependencies block approval. PostgreSQL
is observed but never restarted, reset or restored. A service already healthy, starting
or replaced fails revalidation. Only one recovery may be in progress across all three
services. A persisted audit query also limits approvals to three per hour per service,
across incident cycles and backend restarts. Skipped and unknown attempts consume
approval budgets conservatively.

## Persistence and verification

Migration V9 adds a revisioned JSON state document and a separate audit event table in
the HealOps database. The controller holds a dedicated session advisory lock so another
local controller cannot dispatch concurrently. State changes and their audit event
commit atomically before any restart. Request UUIDs are unique idempotency keys; a
replayed request never dispatches a second command. Actor IDs, usernames and policy
changes are recorded. The application appends audit rows; this is not a claim of
immutability against a database administrator.

The bounded dashboard document retains 100 incident cycles and the UI displays the
latest 50 attempts. Audit events are separate and are not deleted by this adapter.
No additional container, agent, ML process or Docker socket mount is introduced.
The backend's Docker CLI access is security-sensitive and must remain local.

After Docker acknowledges a restart, recovery requires three distinct consecutive
successful healthcheck records completed after approval, on the same container ID.
The verification deadline is 240 seconds. A readiness timeout records a failed attempt;
another attempt requires a new administrator approval and all current limits.
Successful verification reports restored availability, not proof of the original cause.

A timeout or transport error during dispatch produces `UNKNOWN` and blocks further
dispatch. An interrupted durable reservation becomes unknown after backend restart
or database reconnection; commands are never replayed automatically. The controller
can verify restored readiness without issuing another restart. A container replacement
closes the old incident without treating the replacement as a verified restart result.
If the database connection drops, mutation fails closed. Readiness observation continues;
the controller reacquires its lease and reconciles durable state when storage returns.

The authenticated [API contract](../../../../contracts/v1/container-recovery.yaml)
defines the read, policy update and approval routes. Ordinary operators can read;
all mutations require administrator authorization and matching CSRF tokens.
