"""Regression checks for benchmark fault semantics and metric coverage."""

from __future__ import annotations

import unittest

import numpy as np

from train_hybrid import (
    DIAGNOSIS,
    FAULT_MAP,
    FEATURES,
    diagnosis_evaluation_classes,
    diagnosis_macro_f1_required,
    diagnosis_macro_f1_supported,
    synthetic_rows,
    unsupported_required_diagnosis_classes,
)


class HybridTrainingSemanticsTest(unittest.TestCase):
    def test_network_packet_loss_is_not_labeled_http_5xx(self) -> None:
        self.assertEqual(FAULT_MAP["loss"], "network_impairment")
        self.assertEqual(FEATURES[0], "error_rate_proxy_mean")

    def test_unverified_network_loss_signal_is_not_synthesized(self) -> None:
        labels = set(synthetic_rows()["diagnosis"].astype(str))
        self.assertNotIn("network_impairment", labels)
        self.assertIn("http_5xx", labels)

    def test_holdout_scores_only_present_classes_and_reports_missing_required(self) -> None:
        holdout_labels = np.array(["healthy", "network_impairment", "dependency_unavailable"])
        self.assertEqual(diagnosis_evaluation_classes(holdout_labels), sorted(set(holdout_labels)))
        self.assertEqual(
            unsupported_required_diagnosis_classes(holdout_labels),
            sorted(set(DIAGNOSIS) - set(holdout_labels)),
        )
        self.assertIn("http_5xx", unsupported_required_diagnosis_classes(holdout_labels))

    def test_acceptance_macro_penalizes_required_classes_missing_from_holdout(self) -> None:
        labels = np.array(["healthy", "resource_saturation"])
        predictions = labels.copy()
        self.assertEqual(diagnosis_macro_f1_supported(labels, predictions), 1.0)
        self.assertLess(diagnosis_macro_f1_required(labels, predictions), 1.0)


if __name__ == "__main__":
    unittest.main()
