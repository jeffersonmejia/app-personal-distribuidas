"""Validate hashes, schema, and CPU inference for synthetic development artifacts."""

from __future__ import annotations

import argparse
import csv
import hashlib
import json
from pathlib import Path

import numpy as np
import onnx
import onnxruntime as ort


SAMPLE_LIMIT = 128
MODEL_CLASSES = {
    "diagnosis_rf_dev_synthetic.onnx": "diagnosis_labels",
    "prediction_rf_dev_synthetic.onnx": None,
}


def sha256(path: Path) -> str:
    digest = hashlib.sha256()
    with path.open("rb") as stream:
        for block in iter(lambda: stream.read(1024 * 1024), b""):
            digest.update(block)
    return digest.hexdigest()


def main() -> None:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("artifact_dir", type=Path)
    args = parser.parse_args()

    artifact_dir = args.artifact_dir.resolve()
    manifest_path = artifact_dir / "manifest.json"
    manifest = json.loads(manifest_path.read_text(encoding="utf-8"))
    if manifest.get("artifact_kind") != "development_only_synthetic":
        raise ValueError("This validator accepts only synthetic development artifacts")
    if manifest.get("acceptance_eligible") is not False:
        raise ValueError("Synthetic artifacts must remain ineligible for acceptance")
    if manifest.get("run_id") != artifact_dir.name:
        raise ValueError("Manifest run_id does not match the artifact directory")
    if manifest.get("window_seconds") != 30 or manifest.get("prediction_horizon_seconds") != 60:
        raise ValueError("Unexpected model window or prediction horizon")
    hardware = manifest.get("runtime", {}).get("colab_hardware")
    if not isinstance(hardware, str) or "hardware=" not in hardware or "shape=" not in hardware:
        raise ValueError("Actual Colab hardware and machine shape are missing")

    source_path = Path(__file__).with_name("train_synthetic.py")
    if manifest.get("source_sha256") != sha256(source_path):
        raise ValueError("Artifact source hash does not match the current training script")

    dataset_path = artifact_dir / "synthetic_window_dataset.csv"
    if manifest.get("dataset_sha256") != sha256(dataset_path):
        raise ValueError("Synthetic dataset checksum mismatch")
    feature_columns = manifest.get("feature_columns")
    if not isinstance(feature_columns, list) or not feature_columns:
        raise ValueError("Manifest feature schema is missing")

    with dataset_path.open(newline="", encoding="utf-8") as stream:
        reader = csv.DictReader(stream)
        if not set(feature_columns).issubset(reader.fieldnames or []):
            raise ValueError("Dataset does not contain every manifest feature")
        rows = []
        for row in reader:
            rows.append(row)
    if not rows:
        raise ValueError("Synthetic dataset is empty")

    sample_rows = rows[:SAMPLE_LIMIT]
    batch = np.asarray(
        [[float(row[column]) for column in feature_columns] for row in sample_rows],
        dtype=np.float32,
    )
    if not np.isfinite(batch).all():
        raise ValueError("Feature sample contains non-finite values")

    model_hashes = manifest.get("models", {})
    model_results: dict[str, dict[str, object]] = {}
    for model_name, class_key in MODEL_CLASSES.items():
        model_path = artifact_dir / model_name
        if model_hashes.get(model_name) != sha256(model_path):
            raise ValueError(f"Model checksum mismatch: {model_name}")
        onnx.checker.check_model(str(model_path))
        session = ort.InferenceSession(str(model_path), providers=["CPUExecutionProvider"])
        if session.get_providers() != ["CPUExecutionProvider"]:
            raise ValueError(f"Model did not initialize with CPU only: {model_name}")
        model_input = session.get_inputs()[0]
        if model_input.shape[-1] != len(feature_columns):
            raise ValueError(f"Model feature count mismatch: {model_name}")

        predictions, probabilities = session.run(None, {model_input.name: batch})
        predictions = np.asarray(predictions).reshape(-1)
        probabilities = np.asarray(probabilities)
        class_count = len(manifest[class_key]) if class_key else 2
        if predictions.shape[0] != len(sample_rows):
            raise ValueError(f"Unexpected prediction count: {model_name}")
        if probabilities.shape != (len(sample_rows), class_count):
            raise ValueError(f"Unexpected probability shape: {model_name}")
        if not np.isfinite(probabilities).all():
            raise ValueError(f"Non-finite probabilities: {model_name}")
        if not np.isfinite(probabilities.sum(axis=1)).all() or not np.allclose(
            probabilities.sum(axis=1), 1.0, rtol=1e-4, atol=1e-5
        ):
            raise ValueError(f"Probabilities do not sum to one: {model_name}")
        if not np.isin(predictions, np.arange(class_count)).all():
            raise ValueError(f"Prediction outside declared labels: {model_name}")
        model_results[model_name] = {
            "checksum": "PASS",
            "onnx_check": "PASS",
            "cpu_inference": "PASS",
            "samples": len(sample_rows),
            "features": len(feature_columns),
        }

    print(
        json.dumps(
            {
                "run_id": manifest["run_id"],
                "artifact_kind": manifest["artifact_kind"],
                "acceptance_eligible": False,
                "hardware": hardware,
                "source_sha256": "PASS",
                "dataset_sha256": "PASS",
                "dataset_rows": len(rows),
                "models": model_results,
            },
            indent=2,
        )
    )


if __name__ == "__main__":
    main()
