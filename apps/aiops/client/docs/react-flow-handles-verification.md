# React Flow edge handles verification

## Change

The topology nodes now render explicit `dependency-target` and `dependency-source` handles. Contract edges select those IDs through `toFlowEdges`, so CALLS, PERSISTS_TO and SCRAPES use handles that exist on every custom node. Handles are styled with existing semantic theme tokens.

## Evidence

Executed from `aiops/client` on 2026-11-22:

| Command | Result |
| --- | --- |
| `npm test -- --reporter=dot` | PASS — 6 test files, 14 tests, 0 failures; includes all three relation kinds and rendered node handle IDs |
| `npm run build` | PASS — TypeScript and Vite production bundle |
| `npm run lint` | PASS — oxlint, no diagnostics |
| `git diff --check` | PASS |

Build emits the existing Rollup/Rolldown warning that `react-compiler-runtime`'s `use no memo` module directive may not be preserved. No backend runtime/E2E was run in this frontend change.
