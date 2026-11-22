# AIOps authenticated client E2E

This isolated Playwright package verifies the React app against a real AIOps Spring runtime through the Vite same-origin proxy. It does not mock API or WebSocket requests and stores no credentials.

The runner expects a clean local test database, Spring Boot at `127.0.0.1:8080`, and Vite at `127.0.0.1:5173`. Bootstrap a temporary ADMIN using the local bootstrap secret, set `AIOPS_E2E_USERNAME` and `AIOPS_E2E_PASSWORD` only in the current process, then run `npm ci`, `npx playwright install chromium`, and `npm test`. Use an ephemeral high-entropy password; never pass a real account password or commit environment values.

The test signs in through the visible login form, verifies session restoration after reload, checks that the authenticated WebSocket connection reaches its live state, visits Inicio, Servicios, Incidentes, IA and Ajustes, and loads the real notification history. Its verdict is limited to this runtime and user; a passing run does not establish model eligibility, incident-event delivery, performance thresholds or final stage acceptance.
