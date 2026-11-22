"""Check downloaded hybrid ONNX artifacts against their run manifest on CPU."""

from __future__ import annotations

import hashlib
import json
import sys
from pathlib import Path

import numpy as np
import onnx
import onnxruntime as ort


def sha256(path: Path) -> str:
    digest = hashlib.sha256()
    with path.open("rb") as stream:
        for block in iter(lambda: stream.read(1024 * 1024), b""):
            digest.update(block)
    return digest.hexdigest()


def main() -> None:
    if len(sys.argv) != 2:
        raise SystemExit("usage: validate_hybrid_artifacts.py <run-directory>")
    root = Path(sys.argv[1]).resolve()
    manifest = json.loads((root / "manifest.json").read_text(encoding="utf-8"))
    if manifest.get("acceptance_eligible") is not False:
        raise ValueError("Hybrid benchmark artifacts must remain ineligible for activation")
    source = Path(__file__).with_name("train_hybrid.py")
    source_hash = manifest.get("source_sha256")
    if not isinstance(source_hash, str) or source_hash.lower() != sha256(source):
        raise ValueError("Training source checksum does not match the manifest")
    features = manifest["features"]
    result: dict[str, object] = {"source_checksum": "PASS", "acceptance_eligible": False, "models": {}}
    sample = np.zeros((16, len(features)), dtype=np.float32)
    for name, task in (("diagnosis_rf_hybrid.onnx", "diagnosis"), ("prediction_rf_hybrid.onnx", "prediction")):
        model_path = root / name
        expected_hash = manifest["metrics"][f"{task}_onnx_sha256"]
        if sha256(model_path) != expected_hash:
            raise ValueError(f"ONNX checksum mismatch: {name}")
        model = onnx.load(model_path)
        onnx.checker.check_model(model)
        metadata = {item.key: item.value for item in model.metadata_props}
        class_key = f"{task}_class_order"
        expected_classes = manifest["metrics"][class_key]
        if metadata.get("task") != task or json.loads(metadata.get("feature_order", "[]")) != features:
            raise ValueError(f"ONNX metadata/schema mismatch: {name}")
        actual_classes = json.loads(metadata.get("class_order", "[]"))
        if [str(value) for value in actual_classes] != [str(value) for value in expected_classes]:
            raise ValueError(f"ONNX class-label order mismatch: {name}")
        session = ort.InferenceSession(str(model_path), providers=["CPUExecutionProvider"])
        if session.get_providers() != ["CPUExecutionProvider"]:
            raise ValueError(f"Non-CPU execution provider selected: {name}")
        outputs = session.run(None, {session.get_inputs()[0].name: sample})
        labels, probabilities = np.asarray(outputs[0]), np.asarray(outputs[1])
        if labels.shape[0] != len(sample) or probabilities.shape[0] != len(sample):
            raise ValueError(f"Unexpected output shape: {name}")
        if not np.isfinite(probabilities).all() or not np.allclose(probabilities.sum(axis=1), 1.0, atol=1e-5):
            raise ValueError(f"Invalid model probabilities: {name}")
        result["models"][name] = {"sha256": expected_hash, "onnx_check": "PASS", "cpu_inference": "PASS", "samples": len(sample), "output_shape": list(probabilities.shape)}
    metrics = manifest["metrics"]
    missing_required_classes = metrics["diagnosis_unsupported_required_classes"]
    result["diagnosis_class_coverage"] = {
        "evaluated": metrics["diagnosis_evaluated_classes"],
        "unsupported_required": missing_required_classes,
        "complete": not missing_required_classes,
        "supported_class_macro_f1": metrics["diagnosis_macro_f1_supported"],
    }
    result["acceptance_thresholds"] = {
        "diagnosis_macro_f1": {
            "observed": metrics["diagnosis_macro_f1"],
            "required": 0.85,
            "metric_pass": metrics["diagnosis_macro_f1"] >= 0.85,
            "coverage_pass": not missing_required_classes,
            "pass": metrics["diagnosis_macro_f1"] >= 0.85 and not missing_required_classes,
        },
        "diagnosis_failure_recall": {"observed": metrics["diagnosis_failure_recall"], "required": 0.90, "pass": metrics["diagnosis_failure_recall"] >= 0.90},
        "prediction_f1": {"observed": metrics["prediction_f1"], "required": 0.80, "pass": metrics["prediction_f1"] >= 0.80},
    }
    print(json.dumps(result, indent=2))


if __name__ == "__main__":
    main()
