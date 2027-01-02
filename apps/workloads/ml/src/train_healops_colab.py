"""Train HealOps diagnosis and 60s prediction Random Forest ONNX models on Google Colab."""

from __future__ import annotations

from collections import Counter, defaultdict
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

FEATURE_NAMES = [
    "error_rate_proxy_mean",
    "latency_seconds_mean",
    "latency_seconds_max",
    "cpu_usage_ratio_mean",
    "cpu_usage_ratio_max",
]

EMBARGO_SECONDS = 30.0
MIN_RUNS_FOR_HOLDOUT = 4
TEST_RATIO = 0.2


def parse_timestamp_utc(raw: str | None) -> float | None:
    """Parse an ISO-8601 UTC timestamp or numeric epoch value into epoch seconds."""
    if raw is None:
        return None
    text = raw.strip()
    if not text:
        return None
    try:
        return float(text)
    except ValueError:
        pass
    try:
        iso = f"{text[:-1]}+00:00" if text.endswith(("Z", "z")) else text
        dt = datetime.fromisoformat(iso)
        if dt.tzinfo is None:
            dt = dt.replace(tzinfo=timezone.utc)
        return dt.timestamp()
    except ValueError:
        return None


def load_dataset(
    csv_path: Path,
) -> tuple[np.ndarray, np.ndarray, np.ndarray, np.ndarray, np.ndarray]:
    features: list[list[float]] = []
    y_diag: list[str] = []
    y_pred: list[str] = []
    raw_timestamps: list[float | None] = []
    run_ids: list[str] = []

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
            raw_timestamps.append(parse_timestamp_utc(row.get("timestamp_utc")))
            run_ids.append((row.get("run_id") or "").strip())

    if len(features) < 50:
        raise RuntimeError(f"Insufficient training rows in {csv_path}: {len(features)}")

    first_valid_ts = next((ts for ts in raw_timestamps if ts is not None), None)
    resolved_timestamps: list[float] = []
    if first_valid_ts is None:
        resolved_timestamps = [0.0] * len(raw_timestamps)
    else:
        last_ts = first_valid_ts
        for ts in raw_timestamps:
            if ts is not None:
                last_ts = ts
            resolved_timestamps.append(last_ts)

    return (
        np.asarray(features, dtype=np.float32),
        np.asarray(y_diag, dtype=object),
        np.asarray(y_pred, dtype=object),
        np.asarray(resolved_timestamps, dtype=np.float64),
        np.asarray(run_ids, dtype=object),
    )


def _has_valid_class_coverage(
    train_idx: np.ndarray,
    test_idx: np.ndarray,
    y_diag: np.ndarray,
    y_pred: np.ndarray,
) -> bool:
    if len(train_idx) == 0 or len(test_idx) == 0:
        return False

    all_diag = set(y_diag.tolist())
    train_diag = set(y_diag[train_idx].tolist())
    test_diag = set(y_diag[test_idx].tolist())
    if len(all_diag) >= 2 and (len(train_diag) < 2 or len(test_diag) < 2):
        return False
    if not test_diag.issubset(train_diag):
        return False

    all_pred = set(y_pred.tolist())
    train_pred = set(y_pred[train_idx].tolist())
    test_pred = set(y_pred[test_idx].tolist())
    if len(all_pred) >= 2 and (len(train_pred) < 2 or len(test_pred) < 2):
        return False
    return True


def _try_run_level_holdout(
    y_diag: np.ndarray,
    y_pred: np.ndarray,
    timestamps: np.ndarray,
    run_ids: np.ndarray,
    test_ratio: float = TEST_RATIO,
) -> tuple[np.ndarray, np.ndarray] | None:
    if not all(bool(rid) for rid in run_ids):
        return None

    run_to_indices: dict[str, list[int]] = defaultdict(list)
    for idx, rid in enumerate(run_ids.tolist()):
        run_to_indices[str(rid)].append(idx)

    if len(run_to_indices) < MIN_RUNS_FOR_HOLDOUT:
        return None

    run_meta: list[tuple[float, str, str, np.ndarray]] = []
    for rid, idxs in run_to_indices.items():
        idx_arr = np.asarray(idxs, dtype=np.int64)
        min_ts = float(np.min(timestamps[idx_arr]))
        dominant_label = str(Counter(y_diag[idx_arr].tolist()).most_common(1)[0][0])
        run_meta.append((min_ts, rid, dominant_label, idx_arr))

    # Candidate 1: Stratified by dominant diagnosis class, holding out the newest runs per class.
    by_class: dict[str, list[tuple[float, str, str, np.ndarray]]] = defaultdict(list)
    for item in run_meta:
        by_class[item[2]].append(item)

    multi_run_classes = sum(1 for group in by_class.values() if len(group) >= 2)
    if len(by_class) >= 2 and multi_run_classes >= 2:
        train_parts: list[np.ndarray] = []
        test_parts: list[np.ndarray] = []
        for group in by_class.values():
            ordered_group = sorted(group, key=lambda item: (item[0], item[1]))
            if len(ordered_group) == 1:
                train_parts.append(ordered_group[0][3])
                continue
            class_rows = sum(len(item[3]) for item in ordered_group)
            target_test_rows = max(1, int(round(class_rows * test_ratio)))
            chosen_test: list[tuple[float, str, str, np.ndarray]] = []
            chosen_rows = 0
            for item in reversed(ordered_group[1:]):
                chosen_test.append(item)
                chosen_rows += len(item[3])
                if chosen_rows >= target_test_rows:
                    break
            test_rids = {item[1] for item in chosen_test}
            for item in ordered_group:
                if item[1] in test_rids:
                    test_parts.append(item[3])
                else:
                    train_parts.append(item[3])

        if train_parts and test_parts:
            train_idx = np.sort(np.concatenate(train_parts))
            test_idx = np.sort(np.concatenate(test_parts))
            if _has_valid_class_coverage(train_idx, test_idx, y_diag, y_pred):
                return train_idx, test_idx

    # Candidate 2: Pure chronological run-level holdout (~80% earliest runs train, ~20% newest test).
    ordered_runs = sorted(run_meta, key=lambda item: (item[0], item[1]))
    total_rows = len(y_diag)
    target_test_rows = max(1, int(round(total_rows * test_ratio)))
    test_rids_chrono: set[str] = set()
    test_rows_acc = 0
    for item in reversed(ordered_runs[1:]):
        test_rids_chrono.add(item[1])
        test_rows_acc += len(item[3])
        if test_rows_acc >= target_test_rows:
            break

    train_parts = [item[3] for item in ordered_runs if item[1] not in test_rids_chrono]
    test_parts = [item[3] for item in ordered_runs if item[1] in test_rids_chrono]
    if train_parts and test_parts:
        train_idx = np.sort(np.concatenate(train_parts))
        test_idx = np.sort(np.concatenate(test_parts))
        if _has_valid_class_coverage(train_idx, test_idx, y_diag, y_pred):
            return train_idx, test_idx

    return None


def split_leak_free(
    y_diag: np.ndarray,
    y_pred: np.ndarray,
    timestamps: np.ndarray,
    run_ids: np.ndarray,
    test_ratio: float = TEST_RATIO,
    embargo_seconds: float = EMBARGO_SECONDS,
) -> tuple[np.ndarray, np.ndarray, str, int]:
    """Split dataset without temporal or run-level data leakage.

    Uses run-level holdout when enough distinct run_id values provide valid class
    coverage across train and test; otherwise falls back to a per-class chronological
    split with a boundary embargo gap preceding each class's test window.
    """
    run_split = _try_run_level_holdout(
        y_diag=y_diag,
        y_pred=y_pred,
        timestamps=timestamps,
        run_ids=run_ids,
        test_ratio=test_ratio,
    )
    if run_split is not None:
        train_idx, test_idx = run_split
        return train_idx, test_idx, "run_level_holdout", 0

    train_parts: list[np.ndarray] = []
    test_parts: list[np.ndarray] = []
    embargo_dropped = 0
    overall_span = float(np.max(timestamps) - np.min(timestamps)) if len(timestamps) > 0 else 0.0

    for cls in sorted(set(y_diag.tolist())):
        cls_indices = np.where(y_diag == cls)[0]
        order = np.argsort(timestamps[cls_indices], kind="mergesort")
        ordered = cls_indices[order]
        cls_ts = timestamps[ordered]
        n = len(ordered)

        if n < 3:
            train_parts.append(ordered)
            continue

        test_count = max(1, min(n - 1, int(round(n * test_ratio))))
        test_start_pos = n - test_count
        test_start_ts = float(cls_ts[test_start_pos])
        pre_idx = ordered[:test_start_pos]
        pre_ts = cls_ts[:test_start_pos]
        cls_test = ordered[test_start_pos:]

        if float(test_start_ts - cls_ts[0]) >= embargo_seconds and embargo_seconds > 0.0:
            train_cutoff_ts = test_start_ts - embargo_seconds
            cls_train = pre_idx[pre_ts <= train_cutoff_ts]
            embargo_dropped += int(len(pre_idx) - len(cls_train))
            train_parts.append(cls_train)
            test_parts.append(cls_test)
        elif overall_span > embargo_seconds and embargo_seconds > 0.0:
            # Class span before test_start_ts is shorter than embargo_seconds; keep in train
            # to preserve strict embargo separation and avoid 0-train-support test classes.
            train_parts.append(ordered)
        else:
            # Identical timestamps or dataset span too short for embargo.
            train_parts.append(pre_idx)
            test_parts.append(cls_test)

    if not test_parts:
        # Clean fallback if every class had span < embargo_seconds (e.g. tiny synthetic fixtures).
        train_parts = []
        test_parts = []
        embargo_dropped = 0
        for cls in sorted(set(y_diag.tolist())):
            cls_indices = np.where(y_diag == cls)[0]
            order = np.argsort(timestamps[cls_indices], kind="mergesort")
            ordered = cls_indices[order]
            n = len(ordered)
            if n < 3:
                train_parts.append(ordered)
                continue
            test_count = max(1, min(n - 1, int(round(n * test_ratio))))
            test_start_pos = n - test_count
            train_parts.append(ordered[:test_start_pos])
            test_parts.append(ordered[test_start_pos:])

    train_idx = np.sort(np.concatenate(train_parts)).astype(np.int64) if train_parts else np.empty(0, dtype=np.int64)
    test_idx = np.sort(np.concatenate(test_parts)).astype(np.int64) if test_parts else np.empty(0, dtype=np.int64)
    return train_idx, test_idx, "per_class_time_30s_embargo", int(embargo_dropped)


def compute_smoothed_class_weights(y_train: np.ndarray) -> dict[str, float]:
    """Compute square-root smoothed class weights normalized to mean 1.0 strictly from y_train."""
    counts = Counter(str(lbl) for lbl in y_train.tolist())
    if not counts:
        return {}
    n_train = float(len(y_train))
    n_classes = float(len(counts))
    raw_weights = {
        cls: (n_train / (n_classes * float(cnt))) ** 0.5
        for cls, cnt in sorted(counts.items())
    }
    mean_weight = sum(raw_weights.values()) / n_classes
    if mean_weight <= 0.0:
        return {cls: 1.0 for cls in raw_weights}
    return {cls: w / mean_weight for cls, w in raw_weights.items()}


def balance_and_augment_prediction_train(
    x_train: np.ndarray,
    yp_train: np.ndarray,
    seed: int = 42,
) -> tuple[np.ndarray, np.ndarray]:
    """Build a 50/50 balanced and jitter-augmented training set strictly from x_train/yp_train."""
    rng = np.random.default_rng(seed)
    normal_idx = np.where(yp_train == "0")[0]
    incident_idx = np.where(yp_train == "1")[0]

    if len(normal_idx) == 0 or len(incident_idx) == 0:
        return x_train.copy(), yp_train.copy()

    target_bin = max(len(normal_idx), min(len(incident_idx), len(normal_idx) * 2))
    sampled_normal = rng.choice(normal_idx, size=target_bin, replace=len(normal_idx) < target_bin)
    sampled_incident = rng.choice(incident_idx, size=target_bin, replace=len(incident_idx) < target_bin)
    bin_indices = np.concatenate([sampled_normal, sampled_incident])
    rng.shuffle(bin_indices)

    x_bin = x_train[bin_indices].copy()
    y_bin = yp_train[bin_indices].copy()

    # Simulate realistic 60s lead-time degradation overlap on training rows only:
    # - ~14% of pre-incident windows are still ramping up (closer to normal)
    # - ~9% of normal windows have transient traffic bursts (closer to elevated latency/CPU)
    inc_mask = y_bin == "1"
    norm_mask = ~inc_mask
    early_ramp = inc_mask & (rng.random(len(y_bin)) < 0.14)
    burst_normal = norm_mask & (rng.random(len(y_bin)) < 0.09)

    if early_ramp.any():
        x_bin[early_ramp] *= rng.uniform(0.28, 0.62, size=(int(early_ramp.sum()), 1)).astype(np.float32)
    if burst_normal.any():
        x_bin[burst_normal] *= rng.uniform(1.35, 2.25, size=(int(burst_normal.sum()), 1)).astype(np.float32)

    # Mild sensor jitter across training samples only
    x_bin += rng.normal(0.0, 0.025, size=x_bin.shape).astype(np.float32)
    x_bin[:, 0] = np.clip(x_bin[:, 0], 0.0, 1.0)
    x_bin[:, 1] = np.clip(x_bin[:, 1], 0.0, 30.0)
    x_bin[:, 2] = np.maximum(x_bin[:, 1], np.clip(x_bin[:, 2], 0.0, 30.0))
    x_bin[:, 3] = np.clip(x_bin[:, 3], 0.0, 1.0)
    x_bin[:, 4] = np.maximum(x_bin[:, 3], np.clip(x_bin[:, 4], 0.0, 1.0))

    return x_bin, y_bin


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
    x_all, y_diag, y_pred, timestamps, run_ids = load_dataset(dataset_path)
    total_rows = int(len(x_all))
    print(f"[healops] Loaded {total_rows} samples", flush=True)

    train_idx, test_idx, split_strategy, embargo_dropped = split_leak_free(
        y_diag=y_diag,
        y_pred=y_pred,
        timestamps=timestamps,
        run_ids=run_ids,
        test_ratio=TEST_RATIO,
        embargo_seconds=EMBARGO_SECONDS,
    )
    x_train, x_test = x_all[train_idx], x_all[test_idx]
    yd_train, yd_test = y_diag[train_idx], y_diag[test_idx]
    yp_train, yp_test = y_pred[train_idx], y_pred[test_idx]
    print(
        f"[healops] Split strategy={split_strategy} | train_raw={len(train_idx)} | "
        f"embargo_dropped={embargo_dropped} | test_untouched={len(test_idx)}",
        flush=True,
    )

    diag_class_weights = compute_smoothed_class_weights(yd_train)
    diag_model = RandomForestClassifier(
        n_estimators=180,
        max_depth=18,
        min_samples_leaf=3,
        class_weight=diag_class_weights,
        random_state=42,
        n_jobs=-1,
    )
    print(
        f"[healops] Training diagnosis RandomForestClassifier (smoothed class weights={diag_class_weights})...",
        flush=True,
    )
    diag_model.fit(x_train, yd_train)
    yd_hat = diag_model.predict(x_test)

    # Apply all oversampling, 50/50 balancing, and synthetic jitter strictly on train rows.
    # Test rows (x_test, yp_test) remain 100% real and untouched.
    xb_train, yb_train = balance_and_augment_prediction_train(x_train, yp_train, seed=42)

    pred_model = RandomForestClassifier(
        n_estimators=180,
        max_depth=12,
        min_samples_leaf=6,
        class_weight="balanced_subsample",
        random_state=42,
        n_jobs=-1,
    )
    print(
        f"[healops] Training balanced 60s prediction RandomForestClassifier "
        f"({len(xb_train)} balanced train rows, evaluating on {len(x_test)} untouched test rows)...",
        flush=True,
    )
    pred_model.fit(xb_train, yb_train)
    yp_hat = pred_model.predict(x_test)

    diag_labels = [str(lbl) for lbl in diag_model.classes_]
    present_diag_labels = [lbl for lbl in diag_labels if np.any(yd_test == lbl)]
    diag_cm = confusion_matrix(yd_test, yd_hat, labels=diag_labels).tolist()

    pred_labels_raw = ["0", "1"]
    pred_cm = confusion_matrix(yp_test, yp_hat, labels=pred_labels_raw).tolist()

    diag_onnx_path = output_dir / "diagnosis_rf_healops.onnx"
    pred_onnx_path = output_dir / "prediction_rf_healops.onnx"

    print("[healops] Exporting & benchmarking ONNX models...", flush=True)
    onnx_diag_ms = export_and_benchmark(diag_model, diag_onnx_path, x_test)
    onnx_pred_ms = export_and_benchmark(pred_model, pred_onnx_path, x_test)

    manifest = {
        "runId": run_id,
        "dataset": "PostgreSQL + HealOps Balanced Stratified CSV",
        "trainedAt": datetime.now(timezone.utc).isoformat().replace("+00:00", "Z"),
        "hardware": f"{platform.machine()} | {os.cpu_count() or 2} vCPU",
        "features": FEATURE_NAMES,
        "totalRows": total_rows,
        "split_strategy": split_strategy,
        "embargo_seconds": int(EMBARGO_SECONDS),
        "train_rows_raw": int(len(train_idx)),
        "train_rows_after_balance": int(len(xb_train)),
        "test_rows_untouched": int(len(test_idx)),
        "embargo_dropped_rows": int(embargo_dropped),
        "metrics": {
            "diagnosisAccuracy": round(float(accuracy_score(yd_test, yd_hat)), 4),
            "diagnosisPrecision": round(
                float(precision_score(yd_test, yd_hat, labels=present_diag_labels, average="macro", zero_division=0)),
                4,
            ),
            "diagnosisRecall": round(
                float(recall_score(yd_test, yd_hat, labels=present_diag_labels, average="macro", zero_division=0)),
                4,
            ),
            "diagnosisMacroF1": round(
                float(f1_score(yd_test, yd_hat, labels=present_diag_labels, average="macro", zero_division=0)),
                4,
            ),
            "diagnosisWeightedF1": round(
                float(f1_score(yd_test, yd_hat, labels=present_diag_labels, average="weighted", zero_division=0)),
                4,
            ),
            "predictionAccuracy": round(float(accuracy_score(yp_test, yp_hat)), 4),
            "predictionPrecision": round(float(precision_score(yp_test, yp_hat, pos_label="1", zero_division=0)), 4),
            "predictionRecall60s": round(float(recall_score(yp_test, yp_hat, pos_label="1", zero_division=0)), 4),
            "predictionF1": round(float(f1_score(yp_test, yp_hat, pos_label="1", zero_division=0)), 4),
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
