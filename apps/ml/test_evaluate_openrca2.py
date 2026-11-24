"""Regression tests for OpenRCA answer-key mapping and target separation."""

from __future__ import annotations

import unittest

import pandas as pd

from evaluate_openrca2 import (
    OPENRCA_FEATURES,
    add_prediction_targets,
    attach_diagnosis_targets,
    evaluate_leave_one_system_out,
    required_faults_by_service,
)


class OpenRCAEvaluationProtocolTest(unittest.TestCase):
    def test_only_required_faults_are_mapped_and_optional_faults_are_ignored(self) -> None:
        label = {"faults": [
            {"role": "required", "service": "api", "chaos_type": "HTTPResponseReplaceCode"},
            {"role": "optional", "service": "db", "chaos_type": "PodFailure"},
            {"role": "not_effective", "service": "worker", "chaos_type": "CPUStress"},
        ]}
        self.assertEqual(required_faults_by_service(label), {"api": "http_5xx"})

    def test_unmapped_or_conflicting_required_faults_are_rejected(self) -> None:
        with self.assertRaisesRegex(ValueError, "unsupported required fault type"):
            required_faults_by_service({"faults": [
                {"role": "required", "service": "api", "chaos_type": "JVMException"},
            ]})
        with self.assertRaisesRegex(ValueError, "conflicting required fault labels"):
            required_faults_by_service({"faults": [
                {"role": "required", "service": "api", "chaos_type": "HTTPResponseReplaceCode"},
                {"role": "required", "service": "api", "chaos_type": "PodFailure"},
            ]})

    def test_ground_truth_is_attached_after_telemetry_features_are_built(self) -> None:
        features = pd.DataFrame({
            "case_name": ["a", "a", "a"],
            "phase": ["normal", "abnormal", "abnormal"],
            "service_name": ["api", "api", "db"],
            "http_5xx_ratio": [0.0, 0.5, 0.0],
        })
        targets = attach_diagnosis_targets(features, {"api": "http_5xx"})

        self.assertEqual(targets["diagnosis"].tolist(), ["healthy", "http_5xx", "healthy"])
        self.assertNotIn("diagnosis", features.columns)
        self.assertEqual(OPENRCA_FEATURES[0], "http_5xx_ratio")

    def test_prediction_target_uses_future_time_metadata_only(self) -> None:
        features = pd.DataFrame({
            "window_end_utc": pd.to_datetime([
                "2024-12-31T23:59:59Z", "2025-01-01T00:00:00Z", "2025-01-01T00:01:00Z",
            ]),
            "http_5xx_ratio": [0.0, 0.0, 0.0],
        })
        targets = add_prediction_targets(features, 1735689660)

        self.assertEqual(targets["incident_in_next_60s"].tolist(), [0, 1, 0])
        self.assertNotIn("incident_in_next_60s", features.columns)
        self.assertEqual(features[["http_5xx_ratio"]].shape[1], 1)

    def test_leave_one_system_out_evaluates_each_system_as_a_group(self) -> None:
        diagnosis_rows = []
        prediction_rows = []
        for system in ("hs", "otel-demo", "ts"):
            case = f"case-{system}"
            for phase, label in (("normal", "healthy"), ("abnormal", "http_5xx")):
                for service, truth, feature in (("api", label, 0.8), ("db", "healthy", 0.1)):
                    row = {
                        "case_name": case, "system": system, "phase": phase,
                        "service_name": service, "diagnosis": truth,
                    }
                    row.update({name: feature for name in OPENRCA_FEATURES})
                    diagnosis_rows.append(row)
            for second, target in ((60, 0), (240, 1)):
                for service in ("api", "db"):
                    row = {
                        "case_name": case, "system": system, "relative_second": second,
                        "incident_in_next_60s": target,
                    }
                    row.update({name: 0.8 if target else 0.1 for name in OPENRCA_FEATURES})
                    prediction_rows.append(row)

        result = evaluate_leave_one_system_out(
            pd.DataFrame(diagnosis_rows), pd.DataFrame(prediction_rows),
        )

        self.assertEqual([fold["heldout_system"] for fold in result["folds"]], ["hs", "otel-demo", "ts"])
        self.assertTrue(all(fold["status"] == "EVALUATED" for fold in result["folds"]))
        self.assertTrue(all(fold["train_diagnosis_cases"] == 2 for fold in result["folds"]))
        self.assertTrue(all(fold["test_diagnosis_cases"] == 1 for fold in result["folds"]))
        self.assertEqual(result["evaluated_systems"], ["hs", "otel-demo", "ts"])
        self.assertEqual(result["unevaluated_systems"], [])
        self.assertTrue(result["complete_system_coverage"])

    def test_expected_system_without_windows_is_reported_as_unevaluated(self) -> None:
        diagnosis_rows = []
        prediction_rows = []
        for system in ("hs", "otel-demo", "ts"):
            case = f"case-{system}"
            for phase, label in (("normal", "healthy"), ("abnormal", "http_5xx")):
                for service, truth, feature in (("api", label, 0.8), ("db", "healthy", 0.1)):
                    row = {
                        "case_name": case, "system": system, "phase": phase,
                        "service_name": service, "diagnosis": truth,
                    }
                    row.update({name: feature for name in OPENRCA_FEATURES})
                    diagnosis_rows.append(row)
            for second, target in ((60, 0), (240, 1)):
                row = {
                    "case_name": case, "system": system, "relative_second": second,
                    "incident_in_next_60s": target,
                }
                row.update({name: 0.8 if target else 0.1 for name in OPENRCA_FEATURES})
                prediction_rows.append(row)

        result = evaluate_leave_one_system_out(
            pd.DataFrame(diagnosis_rows), pd.DataFrame(prediction_rows),
            expected_systems=["hs", "otel-demo", "ts", "missing-system"],
        )

        missing_fold = next(fold for fold in result["folds"] if fold["heldout_system"] == "missing-system")
        self.assertEqual(missing_fold["status"], "NOT_EVALUATED_MISSING_TASK_WINDOWS")
        self.assertEqual(result["unevaluated_systems"], ["missing-system"])
        self.assertFalse(result["complete_system_coverage"])

    def test_diagnosis_and_prediction_folds_are_evaluated_independently(self) -> None:
        diagnosis_rows = []
        prediction_rows = []
        for system in ("hs", "otel-demo", "ts"):
            case = f"case-{system}"
            for phase, label in (("normal", "healthy"), ("abnormal", "http_5xx")):
                for service, truth, feature in (("api", label, 0.8), ("db", "healthy", 0.1)):
                    row = {
                        "case_name": case, "system": system, "phase": phase,
                        "service_name": service, "diagnosis": truth,
                    }
                    row.update({name: feature for name in OPENRCA_FEATURES})
                    diagnosis_rows.append(row)
            for second, target in ((60, 0), (240, 1)):
                row = {
                    "case_name": case, "system": system, "relative_second": second,
                    "incident_in_next_60s": target,
                }
                row.update({name: 0.8 if target else 0.1 for name in OPENRCA_FEATURES})
                prediction_rows.append(row)

        diagnosis = pd.DataFrame(diagnosis_rows)
        diagnosis = diagnosis.loc[diagnosis["system"] != "otel-demo"]
        result = evaluate_leave_one_system_out(diagnosis, pd.DataFrame(prediction_rows))
        missing_diagnosis = next(fold for fold in result["folds"] if fold["heldout_system"] == "otel-demo")

        self.assertEqual(result["diagnosis_evaluated_systems"], ["hs", "ts"])
        self.assertEqual(result["prediction_evaluated_systems"], ["hs", "otel-demo", "ts"])
        self.assertEqual(missing_diagnosis["diagnosis_status"], "NOT_EVALUATED_MISSING_TASK_WINDOWS")
        self.assertEqual(missing_diagnosis["prediction_status"], "EVALUATED")
        self.assertFalse(result["complete_system_coverage"])


if __name__ == "__main__":
    unittest.main()
