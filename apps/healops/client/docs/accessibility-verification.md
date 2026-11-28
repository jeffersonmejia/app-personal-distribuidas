# AIOps client accessibility verification

## Changes

- The live event connection indicator in the application shell is a polite, atomic `role="status"` region, so connecting, connected, reconnecting and offline changes are announced.
- The authenticated shell uses one product-level `h1` (`AIOps`); route page titles remain `h2`, with nested panel headings below them. The brand heading is styled to preserve the existing header layout.
- Services includes a textual topology alternative: service buttons expose name and state, are keyboard-focusable, select the service metrics, and mark the selected service with `aria-pressed`. A separate list describes source, relationship and target for each edge.

## Verification evidence

Executed from `aiops/client` on 2026-11-22:

| Command | Result |
| --- | --- |
| `npm test -- --reporter=dot` | PASS — 7 test files, 16 tests, 0 failures |
| `npm run build` | PASS — TypeScript and Vite production bundle |
| `npm run lint` | PASS — oxlint, no diagnostics |
| `git diff --check` | PASS |

Build emits the existing dependency warning that the `react-compiler-runtime` module directive `use no memo` may not be preserved by the bundler. These are component-level frontend tests; no live backend or assistive-technology session was run.
