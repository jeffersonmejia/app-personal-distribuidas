"""Train development-only Random Forests on generated telemetry and export ONNX."""

from __future__ import annotations

import argparse
import csv
import hashlib
import json
import os
import platform
import re
import sys
import time
from collections import defaultdict
from importlib.metadata import PackageNotFoundError, version
from pathlib import Path

import numpy as np
import onnx
import onnxruntime as ort
from skl2onnx import convert_sklearn
from skl2onnx.common.data_types import FloatTensorType
from sklearn.ensemble import RandomForestClassifier
from sklearn.metrics import (
    classification_report,
    confusion_matrix,
    f1_score,
    recall_score,
)


WINDOW_SECONDS = 30
PREDICTION_HORIZON_SECONDS = 60
EPISODE_SECONDS = 240
INCIDENT_START_SECOND = 120
SEED = 2026
EPISODES_PER_CLASS = 8
DIAGNOSIS_LABELS = (
    "healthy",
    "container_down",
    "elevated_latency",
    "http_5xx",
    "dependency_unavailable",
    "resource_saturation",
    "db_pool_exhaustion",
    "grpc_cascade_failure",
    "traffic_anomaly_abuse",
)
FEATURE_COLUMNS = (
    "requests_per_second_mean",
    "http_error_rate_mean",
    "http_p50_ms_mean",
    "http_p95_ms_mean",
    "http_p95_ms_max",
    "http_p99_ms_mean",
    "cpu_usage_ratio_mean",
    "cpu_usage_ratio_max",
    "memory_usage_ratio_mean",
    "memory_usage_ratio_max",
    "jvm_heap_usage_ratio_max",
    "hikari_active_ratio_max",
    "dependency_failure_ratio",
    "container_running_ratio_min",
)
CSV_FIELDS = (
    "episode_id",
    "timestamp_seconds",
    *FEATURE_COLUMNS,
    "diagnosis_label",
    "incident_in_next_60s",
)


def sha256(path: Path) -> str:
    digest = hashlib.sha256()
    with path.open("rb") as stream:
        for block in iter(lambda: stream.read(1024 * 1024), b""):
            digest.update(block)
    return digest.hexdigest()


def source_sha256() -> str:
    """Return the local source hash supplied by Colab CLI or hash this file."""
    supplied = os.environ.get("AIOPS_ML_SOURCE_SHA256")
    if supplied is not None:
        if re.fullmatch(r"[0-9a-fA-F]{64}", supplied) is None:
            raise ValueError("AIOPS_ML_SOURCE_SHA256 must be a 64-character SHA-256 hex digest")
        return supplied.lower()

    source_file = globals().get("__file__")
    if source_file is None:
        raise RuntimeError(
            "Colab CLI runs source in a notebook kernel; pass the local file hash with "
            "--env AIOPS_ML_SOURCE_SHA256=<sha256>"
        )
    return sha256(Path(source_file).resolve())


def synthetic_sample(rng: np.random.Generator, scenario: str, second: int) -> list[float]:
    incident_started = scenario != "healthy" and second >= INCIDENT_START_SECOND
    lead_time = INCIDENT_START_SECOND - second

    rps = max(0.0, rng.normal(100.0, 12.0))
    error_rate = float(np.clip(rng.normal(0.002, 0.001), 0.0, 0.02))
    p50_ms = max(1.0, rng.normal(40.0, 5.0))
    p95_ms = max(p50_ms, rng.normal(120.0, 15.0))
    p99_ms = max(p95_ms, rng.normal(190.0, 24.0))
    cpu_ratio = float(np.clip(rng.normal(0.30, 0.05), 0.05, 0.75))
    memory_ratio = float(np.clip(rng.normal(0.45, 0.04), 0.1, 0.8))
    jvm_heap_ratio = float(np.clip(rng.normal(0.50, 0.05), 0.1, 0.85))
    hikari_active_ratio = float(np.clip(rng.normal(0.25, 0.07), 0.0, 0.8))
    dependency_failure = 0.0
    container_running = 1.0

    if scenario == "elevated_latency":
        ramp = float(np.clip((90 - lead_time) / 30, 0.0, 1.0))
        p50_ms += 80.0 * ramp
        p95_ms += 600.0 * ramp
        p99_ms += 1000.0 * ramp
        cpu_ratio += 0.35 * ramp
        hikari_active_ratio += 0.35 * ramp
    elif scenario == "http_5xx":
        ramp = float(np.clip((60 - lead_time) / 30, 0.0, 1.0))
        error_rate += 0.35 * ramp
        p95_ms += 250.0 * ramp
        p99_ms += 500.0 * ramp
    elif scenario == "resource_saturation":
        ramp = float(np.clip((90 - lead_time) / 45, 0.0, 1.0))
        cpu_ratio += 0.65 * ramp
        memory_ratio += 0.45 * ramp
        jvm_heap_ratio += 0.40 * ramp
        hikari_active_ratio += 0.55 * ramp
    elif incident_started and scenario == "dependency_unavailable":
        dependency_failure = 1.0
        error_rate += 0.40
        p95_ms += 300.0
        p99_ms += 700.0
    elif scenario == "db_pool_exhaustion":
        ramp = float(np.clip((60 - lead_time) / 30, 0.0, 1.0))
        hikari_active_ratio += 0.68 * ramp
        p50_ms += 90.0 * ramp
        p95_ms += 260.0 * ramp
        p99_ms += 480.0 * ramp
        error_rate += 0.06 * ramp
    elif scenario == "grpc_cascade_failure":
        ramp = float(np.clip((60 - lead_time) / 30, 0.0, 1.0))
        dependency_failure = float(np.clip(0.85 * ramp, 0.0, 1.0))
        p95_ms += 420.0 * ramp
        p99_ms += 820.0 * ramp
        error_rate += 0.25 * ramp
    elif scenario == "traffic_anomaly_abuse":
        ramp = float(np.clip((60 - lead_time) / 30, 0.0, 1.0))
        rps *= 1.0 + 5.5 * ramp
        error_rate += 0.30 * ramp
        cpu_ratio += 0.22 * ramp
    elif incident_started and scenario == "container_down":
        container_running = 0.0
        rps = max(0.0, rng.normal(2.0, 1.0))
        error_rate = 0.0

    if incident_started and scenario == "elevated_latency":
        p50_ms += 120.0
        p95_ms += 900.0
        p99_ms += 1400.0
    elif incident_started and scenario == "http_5xx":
        error_rate += 0.45
        p95_ms += 350.0
        p99_ms += 650.0
    elif incident_started and scenario == "resource_saturation":
        cpu_ratio += 0.20
        memory_ratio += 0.10
    elif incident_started and scenario == "db_pool_exhaustion":
        hikari_active_ratio = float(np.clip(hikari_active_ratio + 0.15, 0.85, 1.0))
        p95_ms += 180.0
    elif incident_started and scenario == "grpc_cascade_failure":
        dependency_failure = 1.0
        p95_ms += 240.0
    elif incident_started and scenario == "traffic_anomaly_abuse":
        rps *= 1.4
        error_rate += 0.15

    return [
        rps,
        float(np.clip(error_rate, 0.0, 1.0)),
        max(1.0, p50_ms),
        max(p50_ms, p95_ms),
        max(p95_ms, p99_ms),
        float(np.clip(cpu_ratio, 0.0, 1.0)),
        float(np.clip(memory_ratio, 0.0, 1.0)),
        float(np.clip(jvm_heap_ratio, 0.0, 1.0)),
        float(np.clip(hikari_active_ratio, 0.0, 1.0)),
        dependency_failure,
        container_running,
    ]


def build_synthetic_rows(seed: int, episodes_per_class: int) -> tuple[list[dict[str, object]], dict[str, str]]:
    rng = np.random.default_rng(seed)
    rows: list[dict[str, object]] = []
    episode_labels: dict[str, str] = {}

    for scenario in DIAGNOSIS_LABELS:
        for episode_number in range(episodes_per_class):
            episode_id = f"synthetic-{scenario}-{episode_number:02d}"
            episode_labels[episode_id] = scenario
            raw = [synthetic_sample(rng, scenario, second) for second in range(EPISODE_SECONDS)]

            for second in range(WINDOW_SECONDS - 1, EPISODE_SECONDS):
                window = np.asarray(raw[second - WINDOW_SECONDS + 1 : second + 1], dtype=np.float64)
                diagnosis = scenario if scenario != "healthy" and second >= INCIDENT_START_SECOND else "healthy"
                seconds_until_incident = INCIDENT_START_SECOND - second
                incident_in_next_60s = int(
                    scenario != "healthy" and 0 < seconds_until_incident <= PREDICTION_HORIZON_SECONDS
                )
                feature_values = {
                    "requests_per_second_mean": float(window[:, 0].mean()),
                    "http_error_rate_mean": float(window[:, 1].mean()),
                    "http_p50_ms_mean": float(window[:, 2].mean()),
                    "http_p95_ms_mean": float(window[:, 3].mean()),
                    "http_p95_ms_max": float(window[:, 3].max()),
                    "http_p99_ms_mean": float(window[:, 4].mean()),
                    "cpu_usage_ratio_mean": float(window[:, 5].mean()),
                    "cpu_usage_ratio_max": float(window[:, 5].max()),
                    "memory_usage_ratio_mean": float(window[:, 6].mean()),
                    "memory_usage_ratio_max": float(window[:, 6].max()),
                    "jvm_heap_usage_ratio_max": float(window[:, 7].max()),
                    "hikari_active_ratio_max": float(window[:, 8].max()),
                    "dependency_failure_ratio": float(window[:, 9].mean()),
                    "container_running_ratio_min": float(window[:, 10].min()),
                }
                rows.append(
                    {
                        "episode_id": episode_id,
                        "timestamp_seconds": second,
                        **feature_values,
                        "diagnosis_label": diagnosis,
                        "incident_in_next_60s": incident_in_next_60s,
                    }
                )

    return rows, episode_labels


def split_episodes(episode_labels: dict[str, str], seed: int) -> tuple[set[str], set[str]]:
    rng = np.random.default_rng(seed)
    by_class: dict[str, list[str]] = defaultdict(list)
    for episode_id, label in episode_labels.items():
        by_class[label].append(episode_id)

    train_ids: set[str] = set()
    validation_ids: set[str] = set()
    for label, episode_ids in by_class.items():
        shuffled = np.asarray(sorted(episode_ids), dtype=object)
        rng.shuffle(shuffled)
        validation_count = max(1, int(round(len(shuffled) * 0.25)))
        validation_ids.update(str(value) for value in shuffled[:validation_count])
        train_ids.update(str(value) for value in shuffled[validation_count:])
    return train_ids, validation_ids


def package_version(name: str) -> str:
    try:
        return version(name)
    except PackageNotFoundError:
        return "unknown"


def train_model(
    rows: list[dict[str, object]],
    train_ids: set[str],
    validation_ids: set[str],
    label_column: str,
    seed: int,
) -> tuple[RandomForestClassifier, dict[str, object], np.ndarray, np.ndarray]:
    train_rows = [row for row in rows if row["episode_id"] in train_ids]
    validation_rows = [row for row in rows if row["episode_id"] in validation_ids]
    x_train = np.asarray([[row[name] for name in FEATURE_COLUMNS] for row in train_rows], dtype=np.float32)
    x_validation = np.asarray(
        [[row[name] for name in FEATURE_COLUMNS] for row in validation_rows], dtype=np.float32
    )

    if label_column == "diagnosis_label":
        y_train = np.asarray([DIAGNOSIS_LABELS.index(str(row[label_column])) for row in train_rows])
        y_validation = np.asarray([DIAGNOSIS_LABELS.index(str(row[label_column])) for row in validation_rows])
        class_labels = list(range(len(DIAGNOSIS_LABELS)))
    else:
        y_train = np.asarray([int(row[label_column]) for row in train_rows])
        y_validation = np.asarray([int(row[label_column]) for row in validation_rows])
        class_labels = [0, 1]

    model = RandomForestClassifier(
        n_estimators=200,
        max_depth=14,
        min_samples_leaf=2,
        class_weight="balanced_subsample",
        random_state=seed,
        n_jobs=1,
    )
    model.fit(x_train, y_train)
    predictions = model.predict(x_validation)

    metrics: dict[str, object] = {
        "f1_macro": float(f1_score(y_validation, predictions, labels=class_labels, average="macro", zero_division=0)),
        "classification_report": classification_report(
            y_validation,
            predictions,
            labels=class_labels,
            target_names=(list(DIAGNOSIS_LABELS) if label_column == "diagnosis_label" else ["no_incident", "incident"]),
            output_dict=True,
            zero_division=0,
        ),
        "confusion_matrix": confusion_matrix(y_validation, predictions, labels=class_labels).tolist(),
        "validation_episode_count": len(validation_ids),
        "validation_window_count": len(validation_rows),
    }
    if label_column == "diagnosis_label":
        metrics["failure_recall"] = float(
            recall_score(y_validation != 0, predictions != 0, zero_division=0)
        )
        metrics["class_labels"] = list(DIAGNOSIS_LABELS)
    else:
        metrics["incident_f1"] = float(f1_score(y_validation, predictions, pos_label=1, zero_division=0))
        metrics["incident_recall"] = float(recall_score(y_validation, predictions, pos_label=1, zero_division=0))
        metrics["class_labels"] = ["no_incident", "incident"]
    return model, metrics, x_validation, y_validation


def export_onnx(model: RandomForestClassifier, output_path: Path, x_validation: np.ndarray) -> None:
    model_proto = convert_sklearn(
        model,
        initial_types=[("features", FloatTensorType([None, len(FEATURE_COLUMNS)]))],
        options={id(model): {"zipmap": False}},
        target_opset=17,
    )
    onnx.checker.check_model(model_proto)
    onnx.save_model(model_proto, output_path)

    session = ort.InferenceSession(str(output_path), providers=["CPUExecutionProvider"])
    input_name = session.get_inputs()[0].name
    sample = x_validation[: min(64, len(x_validation))].astype(np.float32)
    onnx_predictions, onnx_probabilities = session.run(None, {input_name: sample})
    np.testing.assert_array_equal(onnx_predictions.astype(np.int64), model.predict(sample).astype(np.int64))
    np.testing.assert_allclose(
        onnx_probabilities,
        model.predict_proba(sample),
        rtol=1e-4,
        atol=1e-5,
    )


def main() -> None:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument(
        "--output-dir",
        type=Path,
        default=Path(os.environ.get("AIOPS_ML_OUTPUT_DIR", str(Path(__file__).resolve().parents[1] / "runs/synthetic-development"))),
    )
    parser.add_argument("--seed", type=int, default=SEED)
    parser.add_argument("--episodes-per-class", type=int, default=EPISODES_PER_CLASS)
    # `colab exec -f` evaluates this file in the kernel process, whose argv
    # contains its connection file rather than this script's CLI arguments.
    parser_args = [] if Path(sys.argv[0]).name.endswith("_kernel_launcher.py") else None
    args = parser.parse_args(parser_args)

    if args.episodes_per_class < 4:
        parser.error("--episodes-per-class must be at least 4 for an episode-level holdout")

    args.output_dir.mkdir(parents=True, exist_ok=True)
    start_time = time.perf_counter()
    rows, episode_labels = build_synthetic_rows(args.seed, args.episodes_per_class)
    dataset_path = args.output_dir / "synthetic_window_dataset.csv"
    with dataset_path.open("w", newline="", encoding="utf-8") as stream:
        writer = csv.DictWriter(stream, fieldnames=CSV_FIELDS)
        writer.writeheader()
        writer.writerows(rows)

    train_ids, validation_ids = split_episodes(episode_labels, args.seed)
    diagnosis_model, diagnosis_metrics, x_diagnosis, _ = train_model(
        rows, train_ids, validation_ids, "diagnosis_label", args.seed
    )
    prediction_model, prediction_metrics, x_prediction, _ = train_model(
        rows, train_ids, validation_ids, "incident_in_next_60s", args.seed
    )

    diagnosis_path = args.output_dir / "diagnosis_rf_dev_synthetic.onnx"
    prediction_path = args.output_dir / "prediction_rf_dev_synthetic.onnx"
    export_onnx(diagnosis_model, diagnosis_path, x_diagnosis)
    export_onnx(prediction_model, prediction_path, x_prediction)

    manifest = {
        "artifact_kind": "development_only_synthetic",
        "acceptance_eligible": False,
        "validation_scope": "episode_grouped_holdout_from_synthetic_generator",
        "seed": args.seed,
        "episodes_per_class": args.episodes_per_class,
        "window_seconds": WINDOW_SECONDS,
        "prediction_horizon_seconds": PREDICTION_HORIZON_SECONDS,
        "run_id": args.output_dir.name,
        "feature_columns": list(FEATURE_COLUMNS),
        "diagnosis_labels": list(DIAGNOSIS_LABELS),
        "train_episode_count": len(train_ids),
        "validation_episode_count": len(validation_ids),
        "packages": {
            "numpy": package_version("numpy"),
            "scikit-learn": package_version("scikit-learn"),
            "skl2onnx": package_version("skl2onnx"),
            "onnx": package_version("onnx"),
            "onnxruntime": package_version("onnxruntime"),
        },
        "runtime": {
            "python": sys.version.split()[0],
            "platform": platform.platform(),
            "cpu_count_visible": os.cpu_count(),
            "colab_hardware": os.environ.get("AIOPS_ML_HARDWARE", "not-reported"),
            "elapsed_seconds": round(time.perf_counter() - start_time, 3),
        },
        "dataset_sha256": sha256(dataset_path),
        "source_sha256": source_sha256(),
        "models": {
            diagnosis_path.name: sha256(diagnosis_path),
            prediction_path.name: sha256(prediction_path),
        },
        "metrics_synthetic_only": {
            "diagnosis": diagnosis_metrics,
            "prediction": prediction_metrics,
        },
        "limitations": [
            "Synthetic development data does not establish real-world performance or acceptance thresholds.",
            "Causal diagnosis requires dependency topology, chronology, and real independent validation.",
            "The feature schema must be reconciled with observed Prometheus series before production integration.",
        ],
    }
    manifest_path = args.output_dir / "manifest.json"
    manifest_path.write_text(json.dumps(manifest, indent=2), encoding="utf-8")
    print(json.dumps({"manifest": str(manifest_path), "acceptance_eligible": False}, indent=2))


if __name__ == "__main__":
    main()
