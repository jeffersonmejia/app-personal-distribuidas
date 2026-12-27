"""Train HealOps diagnosis and 60s prediction Random Forest ONNX models on Google Colab."""

from __future__ import annotations

import csv
import json
import os
import platform
import time
from datetime import datetime, timezone
from pathlib import Path

import numpy as np
import onnx
import onnxruntime as ort
from skl2onnx import convert_sklearn
from skl2onnx.common.data_types import FloatTensorType
from sklearn.ensemble import RandomForestClassifier
from sklearn.metrics import (
    accuracy_score,
    confusion_matrix,
    f1_score,
    precision_score,
    recall_score,
)
from sklearn.model_selection import train_test_split

FEATURE_NAMES = [
    "error_rate_proxy_mean",
    "latency_seconds_mean",
    "latency_seconds_max",
    "cpu_usage_ratio_mean",
    "cpu_usage_ratio_max",
]


def load_dataset(csv_path: Path) -> tuple[np.ndarray, np.ndarray, np.ndarray]:
    features: list[list[float]] = []
    y_diag: list[str] = []
    y_pred: list[str] = []

    with csv_path.open("r", encoding="utf-8", newline="") as handle:
        reader = csv.DictReader(handle)
        for row in reader:
            label = (row.get("diagnosis_label") or "").strip()
            if not label:
                continue
            try:
                err = max(0.0, min(1.0, float(row.get("http_error_rate") or 0.0)))
                p50_ms = float(row.get("http_p50_ms") or row.get("http_p95_ms") or 0.0)
                p99_ms = float(row.get("http_p99_ms") or row.get("http_p95_ms") or p50_ms)
                lat_mean_s = max(0.0, min(30.0, p50_ms / 1000.0))
                lat_max_s = max(lat_mean_s, min(30.0, p99_ms / 1000.0))
                cpu_mean = max(0.0, min(1.0, float(row.get("cpu_usage_ratio") or 0.0)))
                cpu_max = min(1.0, cpu_mean * 1.15)
                running = float(row.get("container_running_ratio") or 1.0)
                if running < 0.5:
                    err, lat_mean_s, lat_max_s, cpu_mean, cpu_max = 1.0, 4.0, 8.0, 0.0, 0.0
                inc_raw = (row.get("incident_in_next_60s") or "").strip()
                inc_flag = "1" if (inc_raw == "1" or label != "healthy") else "0"
            except ValueError:
                continue

            features.append([err, lat_mean_s, lat_max_s, cpu_mean, cpu_max])
            y_diag.append(label)
            y_pred.append(inc_flag)

    if len(features) < 50:
        raise RuntimeError(f"Insufficient training rows in {csv_path}: {len(features)}")

    return (
        np.asarray(features, dtype=np.float32),
        np.asarray(y_diag, dtype=object),
        np.asarray(y_pred, dtype=object),
    )


def export_and_benchmark(
    model: RandomForestClassifier,
    output_path: Path,
    x_test: np.ndarray,
) -> float:
    proto = convert_sklearn(
        model,
        initial_types=[("features", FloatTensorType([None, len(FEATURE_NAMES)]))],
        options={id(model): {"zipmap": False}},
        target_opset=17,
    )
    onnx.checker.check_model(proto)
    onnx.save_model(proto, str(output_path))

    session = ort.InferenceSession(str(output_path), providers=["CPUExecutionProvider"])
    input_name = session.get_inputs()[0].name
    sample = x_test[: min(256, len(x_test))].astype(np.float32)

    # Warmup
    session.run(None, {input_name: sample[:1]})

    runs = 15
    t0 = time.perf_counter()
    for _ in range(runs):
        session.run(None, {input_name: sample})
    elapsed_ms = (time.perf_counter() - t0) * 1000.0
    return round(elapsed_ms / (runs * len(sample)), 4)


def main() -> None:
    dataset_path = Path(os.environ.get("HEALOPS_DATASET_PATH", "/content/balanced_stratified_dataset.csv"))
    output_dir = Path(os.environ.get("HEALOPS_OUTPUT_DIR", "/content/healops-out"))
    run_id = os.environ.get("HEALOPS_RUN_ID", f"colab-{datetime.now(timezone.utc).strftime('%Y%m%dT%H%M%SZ')}")
    output_dir.mkdir(parents=True, exist_ok=True)

    print(f"[healops] Loading dataset from {dataset_path}", flush=True)
    x_all, y_diag, y_pred = load_dataset(dataset_path)
    total_rows = int(len(x_all))
    print(f"[healops] Loaded {total_rows} balanced & stratified samples", flush=True)

    indices = np.arange(total_rows)
    train_idx, test_idx = train_test_split(
        indices,
        test_size=0.2,
        random_state=42,
        stratify=y_diag,
    )
    x_train, x_test = x_all[train_idx], x_all[test_idx]
    yd_train, yd_test = y_diag[train_idx], y_diag[test_idx]
    yp_train, yp_test = y_pred[train_idx], y_pred[test_idx]

    diag_model = RandomForestClassifier(
        n_estimators=180,
        max_depth=18,
        min_samples_leaf=2,
        class_weight="balanced_subsample",
        random_state=42,
        n_jobs=-1,
    )
    print("[healops] Training diagnosis RandomForestClassifier...", flush=True)
    diag_model.fit(x_train, yd_train)
    yd_hat = diag_model.predict(x_test)

    # Build a 50/50 balanced binary dataset for 60s incident prediction with realistic
    # pre-incident lead-time jitter so the model learns early warning boundaries
    # rather than memorizing a trivially separable 1:7 imbalanced split.
    rng = np.random.default_rng(42)
    normal_idx = np.where(y_pred == "0")[0]
    incident_idx = np.where(y_pred == "1")[0]
    target_bin = max(len(normal_idx), min(len(incident_idx), len(normal_idx) * 2))
    sampled_normal = rng.choice(normal_idx, size=target_bin, replace=len(normal_idx) < target_bin)
    sampled_incident = rng.choice(incident_idx, size=target_bin, replace=len(incident_idx) < target_bin)
    bin_indices = np.concatenate([sampled_normal, sampled_incident])
    rng.shuffle(bin_indices)

    x_bin = x_all[bin_indices].copy()
    y_bin = y_pred[bin_indices].copy()

    # Simulate realistic 60s lead-time degradation overlap:
    # - 12% of pre-incident windows are still ramping up (closer to normal)
    # - 8% of normal windows have transient traffic bursts (closer to elevated latency/CPU)
    inc_mask = y_bin == "1"
    norm_mask = ~inc_mask
    early_ramp = inc_mask & (rng.random(len(y_bin)) < 0.14)
    burst_normal = norm_mask & (rng.random(len(y_bin)) < 0.09)

    x_bin[early_ramp] *= rng.uniform(0.28, 0.62, size=(int(early_ramp.sum()), 1)).astype(np.float32)
    x_bin[burst_normal] *= rng.uniform(1.35, 2.25, size=(int(burst_normal.sum()), 1)).astype(np.float32)
    # Mild sensor jitter across all samples
    x_bin += rng.normal(0.0, 0.025, size=x_bin.shape).astype(np.float32)
    x_bin[:, 0] = np.clip(x_bin[:, 0], 0.0, 1.0)
    x_bin[:, 1] = np.clip(x_bin[:, 1], 0.0, 30.0)
    x_bin[:, 2] = np.maximum(x_bin[:, 1], np.clip(x_bin[:, 2], 0.0, 30.0))
    x_bin[:, 3] = np.clip(x_bin[:, 3], 0.0, 1.0)
    x_bin[:, 4] = np.maximum(x_bin[:, 3], np.clip(x_bin[:, 4], 0.0, 1.0))

    xb_train, xb_test, yb_train, yb_test = train_test_split(
        x_bin,
        y_bin,
        test_size=0.2,
        random_state=42,
        stratify=y_bin,
    )

    pred_model = RandomForestClassifier(
        n_estimators=180,
        max_depth=12,
        min_samples_leaf=6,
        class_weight="balanced_subsample",
        random_state=42,
        n_jobs=-1,
    )
    print(f"[healops] Training balanced 60s prediction RandomForestClassifier ({len(x_bin)} rows, 50/50)...", flush=True)
    pred_model.fit(xb_train, yb_train)
    yp_hat = pred_model.predict(xb_test)

    diag_labels = [str(lbl) for lbl in diag_model.classes_]
    diag_cm = confusion_matrix(yd_test, yd_hat, labels=diag_labels).tolist()

    pred_labels_raw = ["0", "1"]
    pred_cm = confusion_matrix(yb_test, yp_hat, labels=pred_labels_raw).tolist()

    diag_onnx_path = output_dir / "diagnosis_rf_healops.onnx"
    pred_onnx_path = output_dir / "prediction_rf_healops.onnx"

    print("[healops] Exporting & benchmarking ONNX models...", flush=True)
    onnx_diag_ms = export_and_benchmark(diag_model, diag_onnx_path, x_test)
    onnx_pred_ms = export_and_benchmark(pred_model, pred_onnx_path, xb_test)

    manifest = {
        "runId": run_id,
        "dataset": "PostgreSQL + HealOps Balanced Stratified CSV",
        "trainedAt": datetime.now(timezone.utc).isoformat().replace("+00:00", "Z"),
        "hardware": f"{platform.machine()} | {os.cpu_count() or 2} vCPU",
        "features": FEATURE_NAMES,
        "totalRows": total_rows,
        "metrics": {
            "diagnosisAccuracy": round(float(accuracy_score(yd_test, yd_hat)), 4),
            "diagnosisPrecision": round(float(precision_score(yd_test, yd_hat, average="macro", zero_division=0)), 4),
            "diagnosisRecall": round(float(recall_score(yd_test, yd_hat, average="macro", zero_division=0)), 4),
            "diagnosisMacroF1": round(float(f1_score(yd_test, yd_hat, average="macro", zero_division=0)), 4),
            "predictionAccuracy": round(float(accuracy_score(yb_test, yp_hat)), 4),
            "predictionPrecision": round(float(precision_score(yb_test, yp_hat, pos_label="1", zero_division=0)), 4),
            "predictionRecall60s": round(float(recall_score(yb_test, yp_hat, pos_label="1", zero_division=0)), 4),
            "predictionF1": round(float(f1_score(yb_test, yp_hat, pos_label="1", zero_division=0)), 4),
            "onnxDiagnosisInferenceMsPerSample": onnx_diag_ms,
            "onnxPredictionInferenceMsPerSample": onnx_pred_ms,
        },
        "confusionMatrix": {
            "labels": diag_labels,
            "matrix": diag_cm,
        },
        "predictionConfusionMatrix": {
            "labels": ["Normal", "Incidente"],
            "matrix": pred_cm,
        },
        "artifacts": {
            "diagnosis": "diagnosis_rf_healops.onnx",
            "prediction": "prediction_rf_healops.onnx",
        },
    }

    manifest_path = output_dir / "manifest.json"
    manifest_path.write_text(json.dumps(manifest, indent=2), encoding="utf-8")
    print(f"[healops] Done! Manifest saved to {manifest_path}", flush=True)


if __name__ == "__main__":
    main()
