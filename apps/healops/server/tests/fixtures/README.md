# Stage 003 recorded telemetry fixture

`stage003-orders-real-matrix.json` contains five actual scrapes, from
2026-11-25T02:40:00.097Z through 02:40:04.097Z, of the disposable local Orders
service during run `stage003-signals-20261125023602-84f9007e`.

The installed `promtool tsdb dump` extracted these observations after that run
stopped. The dump was converted to the Prometheus matrix-response structure;
labels, values and sample timestamps were retained. Its 81 series cover the 11
families selected by the per-second collector. It contains aggregate test-service
metrics and loopback target labels, with no credentials or business records.

SHA-256: `96f20e1b23847e6352cbbe3c4fdd0421217333ee3e490cb363734b33b50ac7fa`.

The regression addresses rejection of Prometheus-added `job` and `instance`
labels, and checks that metrics from different targets remain rejected. The
original integration run failed to complete an inference window; this fixture
does not turn that run into a passing result or establish ML acceptance.
