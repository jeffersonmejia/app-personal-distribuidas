# AIOps authenticated client E2E

From the repository root on Windows, run `dev-tools quality stage003 --viewport desktop` (or `--viewport mobile`). Add `--include-accessibility` to run the accessibility Playwright spec. The CLI checks that its required ports are free, verifies local secrets, builds the Rust scenario binaries, and runs Playwright from this harness. Existing local services and dependencies must be available as required by the selected scenario.

For real signal producers, use `dev-tools quality stage003 --scenario signals --prometheus-executable <installed-prometheus.exe>`. The run requires WSL rootless Docker and the real services. Neither scenario trains/evaluates ML or approves recovery/ML quality thresholds.

The Rust fixture is compiled only with the explicit `stage003-test-fixture` Cargo feature. Its `__test` control endpoints exist solely in that fixture binary. They are absent from the AIOps server.

This isolated Playwright package verifies the React app against the real AIOps Rust runtime through the Vite same-origin proxy. It does not mock application API or WebSocket requests and stores no credentials.

The authenticated client test expects a clean local test database, the Rust AIOps runtime at `127.0.0.1:8080`, and Vite at `127.0.0.1:5173`. Bootstrap a temporary ADMIN using the local bootstrap secret, set `AIOPS_E2E_USERNAME` and `AIOPS_E2E_PASSWORD` only in the current process, then run the Playwright package. Use an ephemeral high-entropy password; never pass a real account password or commit environment values.

The authenticated client test signs in through the visible login form, verifies session restoration after reload, checks that the authenticated WebSocket connection reaches its live state, visits Inicio, Servicios, Incidentes, IA and Ajustes, and loads the real notification history. Enable the controlled incident/event/reconnect test separately with `AIOPS_E2E_INCIDENT_FLOW=1`; it requires the Rust runtime at `127.0.0.1:8080`, Vite at `127.0.0.1:5173`, a disposable migrated PostgreSQL database, and the test-only Prometheus fixture at `127.0.0.1:9090` with `POST /__test/state` accepting `{ "state": "UP" | "DOWN" }`. The fixture injects synthetic telemetry solely to exercise the real Rust collector, incident persistence, REST, WebSocket and React reconnect path. It does not verify real telemetry, model eligibility, performance thresholds or final stage acceptance.
