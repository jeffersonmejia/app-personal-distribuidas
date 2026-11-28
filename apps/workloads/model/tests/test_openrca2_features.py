"""Tests OpenRCA telemetry conversion without injecting ground truth into features."""

from __future__ import annotations

import unittest

import pandas as pd

from openrca2_features import OPENRCA_FEATURES, feature_windows


class OpenRCAFeatureWindowsTest(unittest.TestCase):
    def setUp(self) -> None:
        self.times = pd.date_range("2025-01-01T00:00:00Z", periods=8, freq="5s")
        self.traces = pd.DataFrame({
            "time": self.times,
            "service_name": ["svc"] * 8,
            "duration": [100_000_000] * 8,
            "attr.http.response.status_code": [200, 200, 200, 200, 500, 500, 500, 200],
            "attr.span_kind": ["Server"] * 8,
        })
        self.metrics = pd.DataFrame({
            "time": self.times,
            "service_name": ["svc"] * 8,
            "metric": ["k8s.pod.cpu.node.utilization"] * 8,
            "value": [0.1, 0.2, 0.3, 0.4, 0.5, 0.6, 0.7, 0.8],
        })

    def test_aggregates_server_spans_and_thirty_second_trailing_windows(self) -> None:
        traces = pd.concat([self.traces, pd.DataFrame({
            "time": [self.times[5]], "service_name": ["svc"], "duration": [9_000_000_000],
            "attr.http.response.status_code": [500], "attr.span_kind": ["Client"],
        })], ignore_index=True)
        windows = feature_windows(
            traces, self.metrics, case_name="case-a", system="ts", phase="abnormal",
        )

        self.assertEqual(list(windows.columns), [
            "case_name", "system", "phase", "service_name", "relative_second", "window_end_utc", *OPENRCA_FEATURES,
        ])
        self.assertEqual(windows["relative_second"].tolist(), [30, 35, 40])
        self.assertEqual(windows["window_end_utc"].tolist(), list(self.times[5:8] + pd.Timedelta(5, unit="s")))
        self.assertAlmostEqual(windows.iloc[0]["http_5xx_ratio"], 2 / 6)
        self.assertAlmostEqual(windows.iloc[1]["http_5xx_ratio"], 3 / 6)
        self.assertAlmostEqual(windows.iloc[0]["cpu_usage_ratio_mean"], 0.35)
        self.assertAlmostEqual(windows.iloc[0]["span_duration_seconds_mean"], 0.1)
        self.assertAlmostEqual(windows.iloc[0]["span_duration_seconds_max"], 0.1)
        self.assertNotIn("diagnosis", windows.columns)
        self.assertNotIn("fault_type", windows.columns)

    def test_refuses_missing_schema_and_unknown_phase(self) -> None:
        with self.assertRaisesRegex(ValueError, "trace schema missing"):
            feature_windows(pd.DataFrame({"time": self.times}), self.metrics,
                            case_name="case-a", system="ts", phase="normal")
        with self.assertRaisesRegex(ValueError, "phase must be"):
            feature_windows(self.traces, self.metrics,
                            case_name="case-a", system="ts", phase="evaluation")

    def test_does_not_emit_windows_until_complete_trailing_context_exists(self) -> None:
        result = feature_windows(
            self.traces.iloc[:5], self.metrics.iloc[:5],
            case_name="short", system="ts", phase="normal",
        )
        self.assertTrue(result.empty)

    def test_does_not_substitute_cpu_limit_ratio_for_node_cpu_ratio(self) -> None:
        metrics = self.metrics.copy()
        metrics["metric"] = "k8s.pod.cpu_limit_utilization"
        result = feature_windows(
            self.traces, metrics, case_name="wrong-cpu-signal", system="ts", phase="normal",
        )
        self.assertTrue(result.empty)


if __name__ == "__main__":
    unittest.main()
