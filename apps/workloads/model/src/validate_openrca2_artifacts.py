"""Validate downloaded OpenRCA candidate ONNX artifacts and acceptance metrics."""

from __future__ import annotations

import argparse
import hashlib
import json
from pathlib import Path
from typing import Any

import numpy as np
import onnx
import onnxruntime as ort

from openrca2_features import OPENRCA_FEATURES

REPO = "anon-ops/ops-lite"
REVISION = "581eba39d0bfd2d397eded6cd7cbe3303255521a"
SOURCE_FILES = ("evaluate_openrca2.py", "openrca2_features.py", "train_hybrid.py")
THRESHOLDS = {
    "diagnosis_macro_f1": 0.85,
    "diagnosis_failure_recall": 0.90,
    "prediction_f1": 0.80,
}


def sha256(path: Path) -> str:
    digest = hashlib.sha256()
    with path.open("rb") as stream:
        for block in iter(lambda: stream.read(1024 * 1024), b""):
            digest.update(block)
    return digest.hexdigest()


def validate(root: Path) -> dict[str, Any]:
    manifest = json.loads((root / "manifest.json").read_text(encoding="utf-8"))
    if manifest.get("dataset") != REPO or manifest.get("dataset_revision") != REVISION:
        raise ValueError("Unexpected OpenRCA dataset or pinned revision")
    if manifest.get("acceptance_eligible") is not False or manifest.get("production_eligible") is not False:
        raise ValueError("OpenRCA candidates must remain ineligible for acceptance and production")
    if manifest.get("features") != OPENRCA_FEATURES:
        raise ValueError("Manifest feature order does not match the local OpenRCA schema")

    expected_sources = {
        name: sha256(Path(__file__).with_name(name)) for name in SOURCE_FILES
    }
    if manifest.get("source_files_sha256") != expected_sources:
        raise ValueError("Source file checksums do not match the evaluated run")
    bundle_hash = hashlib.sha256(
        json.dumps(expected_sources, sort_keys=True).encode("utf-8")
    ).hexdigest()
    if manifest.get("source_sha256") != bundle_hash:
        raise ValueError("Source bundle checksum does not match the evaluated run")

    models: dict[str, Any] = {}
    sample = np.zeros((16, len(OPENRCA_FEATURES)), dtype=np.float32)
    for filename, task in (
        ("diagnosis_rf_openrca2.onnx", "diagnosis"),
        ("prediction_rf_openrca2.onnx", "prediction"),
    ):
        model_path = root / filename
        expected_hash = manifest["candidate_onnx_sha256"][task]
        actual_hash = sha256(model_path)
        if actual_hash != expected_hash:
            raise ValueError(f"ONNX checksum mismatch: {filename}")
        model = onnx.load(model_path)
        onnx.checker.check_model(model)
        metadata = {item.key: item.value for item in model.metadata_props}
        if metadata.get("task") != task:
            raise ValueError(f"Unexpected ONNX task metadata: {filename}")
        if metadata.get("dataset_revision") != REVISION:
            raise ValueError(f"Unexpected ONNX dataset revision: {filename}")
        if json.loads(metadata.get("feature_order", "[]")) != OPENRCA_FEATURES:
            raise ValueError(f"ONNX feature order mismatch: {filename}")
        if metadata.get("production_eligible") != "false":
            raise ValueError(f"ONNX candidate is not explicitly ineligible: {filename}")
        class_order = json.loads(metadata.get("class_order", "[]"))
        if not class_order:
            raise ValueError(f"ONNX class order is missing: {filename}")

        session = ort.InferenceSession(str(model_path), providers=["CPUExecutionProvider"])
        if session.get_providers() != ["CPUExecutionProvider"]:
            raise ValueError(f"ONNX Runtime selected a non-CPU provider: {filename}")
        outputs = session.run(None, {session.get_inputs()[0].name: sample})
        if len(outputs) < 2:
            raise ValueError(f"Expected label and probability outputs: {filename}")
        labels = np.asarray(outputs[0]).reshape(-1)
        probabilities = np.asarray(outputs[1])
        if labels.shape != (len(sample),) or probabilities.shape != (len(sample), len(class_order)):
            raise ValueError(f"Unexpected ONNX output shape: {filename}")
        if not {str(value) for value in labels}.issubset({str(value) for value in class_order}):
            raise ValueError(f"ONNX returned labels outside its declared class order: {filename}")
        if not np.isfinite(probabilities).all() or not np.allclose(
            probabilities.sum(axis=1), 1.0, atol=1e-5,
        ):
            raise ValueError(f"ONNX probabilities are invalid: {filename}")
        models[filename] = {
            "sha256": actual_hash,
            "onnx_checker": "PASS",
            "cpu_inference": "PASS",
            "sample_count": len(sample),
            "class_order": [value.item() if isinstance(value, np.generic) else value for value in class_order],
            "probability_shape": list(probabilities.shape),
        }

    cv = manifest["cross_validation"]
    diagnosis = cv["diagnosis"]
    prediction = cv["prediction"]
    system_coverage = manifest["system_coverage"]
    class_coverage_complete = not diagnosis["unsupported_required_classes"]
    complete_system_coverage = bool(system_coverage["complete"] and cv["complete_system_coverage"])
    observed = {
        "diagnosis_macro_f1": float(diagnosis["macro_f1_required_classes"]),
        "diagnosis_failure_recall": float(diagnosis["failure_recall"]),
        "prediction_f1": float(prediction["f1"]),
    }
    thresholds = {
        name: {
            "observed": value,
            "required": THRESHOLDS[name],
            "metric_pass": value >= THRESHOLDS[name],
        }
        for name, value in observed.items()
    }
    thresholds["diagnosis_macro_f1"]["coverage_pass"] = class_coverage_complete and complete_system_coverage
    thresholds["diagnosis_macro_f1"]["pass"] = (
        thresholds["diagnosis_macro_f1"]["metric_pass"]
        and thresholds["diagnosis_macro_f1"]["coverage_pass"]
    )
    thresholds["diagnosis_failure_recall"]["coverage_pass"] = complete_system_coverage
    thresholds["diagnosis_failure_recall"]["pass"] = (
        thresholds["diagnosis_failure_recall"]["metric_pass"]
        and thresholds["diagnosis_failure_recall"]["coverage_pass"]
    )
    thresholds["prediction_f1"]["coverage_pass"] = complete_system_coverage
    thresholds["prediction_f1"]["pass"] = (
        thresholds["prediction_f1"]["metric_pass"] and complete_system_coverage
    )
    return {
        "artifact_validation": "PASS",
        "dataset": REPO,
        "dataset_revision": REVISION,
        "source_bundle_sha256": bundle_hash,
        "models": models,
        "coverage": {
            "systems": system_coverage,
            "unsupported_required_diagnosis_classes": diagnosis["unsupported_required_classes"],
            "complete_system_coverage": complete_system_coverage,
            "complete_diagnosis_class_coverage": class_coverage_complete,
        },
        "acceptance_thresholds": thresholds,
        "all_acceptance_thresholds_pass": all(item["pass"] for item in thresholds.values()),
        "acceptance_eligible": False,
        "production_eligible": False,
    }


def main() -> None:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("run_directory", type=Path)
    parser.add_argument("--output", type=Path)
    args = parser.parse_args()
    result = validate(args.run_directory.resolve())
    rendered = json.dumps(result, indent=2)
    if args.output:
        args.output.parent.mkdir(parents=True, exist_ok=True)
        args.output.write_text(rendered + "\n", encoding="utf-8")
    print(rendered)


if __name__ == "__main__":
    main()
