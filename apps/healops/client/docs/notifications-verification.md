# AIOps notifications client verification

## Scope

Stage 003 client coverage for WebSocket event-driven notification refresh, reconnect backoff, unread/read display, mark-as-read and history pagination. This is frontend component/unit coverage with mocked API and WebSocket; it is **not** an authenticated end-to-end run against the Spring backend.

## Change

- `src/features/notifications/NotificationCenter.tsx`: use each validated event as the resource refresh key so repeated status updates for one incident reload notification history.
- `src/features/notifications/NotificationCenter.test.tsx`: cover repeated event refresh, unread count, mark-as-read request and reload, read display, and page navigation/boundary.
- `src/features/events/LiveEventsContext.test.tsx`: cover ticket and subprotocol use, validated event delivery, and reconnect delays of 1 s then 2 s.

## Verification evidence

Executed from `aiops/client` on 2026-11-22 (UTC):

| Command | Result |
| --- | --- |
| `npm test -- --reporter=dot` | PASS — 5 test files, 12 tests, 0 failures |
| `npm run build` | PASS — TypeScript and Vite production bundle; Vite reports an existing `use no memo` module-directive warning from `react-compiler-runtime` |
| `npm run lint` | PASS — oxlint, no diagnostics |
| `git diff --check` | PASS — no whitespace errors |

The mocked client tests do not establish backend authentication, persistence, WebSocket handshake, or database behavior. Backend runtime/integration evidence remains a separate criterion.
