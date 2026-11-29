"""Train diagnostic and 60-second warning forests; evaluate on held-out RCAEval suites.

RCAEval is public, anonymized benchmark telemetry. RE1-OB is used for fitting;
RE2-OB remains a suite-level external holdout. Synthetic episodes augment only
the fitting partition. No artifact from this script is eligible for activation.
"""

from __future__ import annotations

import hashlib
import json
import os
import platform
import time
from pathlib import Path

import numpy as np
import onnx
import pandas as pd
from huggingface_hub import HfApi, hf_hub_download
from skl2onnx import convert_sklearn
from skl2onnx.common.data_types import FloatTensorType
from sklearn.ensemble import RandomForestClassifier
from sklearn.metrics import classification_report, confusion_matrix, f1_score, recall_score

REPO = "phamquiluan/RCAEval"
FEATURES = ["error_rate_proxy_mean", "latency_seconds_mean", "latency_seconds_max", "cpu_usage_ratio_mean", "cpu_usage_ratio_max"]
DIAGNOSIS = ["healthy", "elevated_latency", "http_5xx", "resource_saturation", "dependency_unavailable", "network_impairment"]
FAULT_MAP = {"cpu": "resource_saturation", "mem": "resource_saturation", "disk": "resource_saturation", "delay": "elevated_latency", "loss": "network_impairment", "socket": "dependency_unavailable"}
SYNTHETIC_SCENARIOS = ["elevated_latency", "http_5xx", "resource_saturation", "dependency_unavailable"]
WINDOW = 30
HORIZON = 60


def sha256(path: Path) -> str:
    h = hashlib.sha256()
    with path.open("rb") as f:
        for block in iter(lambda: f.read(1024 * 1024), b""):
            h.update(block)
    return h.hexdigest()


def diagnosis_evaluation_classes(labels: np.ndarray) -> list[str]:
    """Score macro F1 only over classes with independent holdout examples."""
    return sorted({str(label) for label in labels})


def unsupported_required_diagnosis_classes(labels: np.ndarray) -> list[str]:
    """Keep absent required classes explicit; the run stays ineligible without them."""
    return sorted(set(DIAGNOSIS) - set(diagnosis_evaluation_classes(labels)))


def diagnosis_macro_f1_required(labels: np.ndarray, predictions: np.ndarray) -> float:
    return float(f1_score(labels, predictions, labels=DIAGNOSIS, average="macro", zero_division=0))


def diagnosis_macro_f1_supported(labels: np.ndarray, predictions: np.ndarray) -> float:
    return float(f1_score(
        labels, predictions, labels=diagnosis_evaluation_classes(labels), average="macro", zero_division=0
    ))


def synthetic_rows() -> pd.DataFrame:
    """Generate independent synthetic episodes on the external feature schema."""
    rng = np.random.default_rng(20261122)
    rows: list[dict[str, object]] = []
    # Do not fabricate a synthetic network-loss label from the benchmark's
    # unverified error metric; network_impairment is learned from real cases only.
    scenarios = SYNTHETIC_SCENARIOS + ["healthy"]
    for scenario in scenarios:
        for episode in range(24):
            incident_at = 120 if scenario != "healthy" else 10_000
            for second in range(30, 240, 5):
                active = second >= incident_at
                lead = incident_at - second
                cpu = float(np.clip(rng.normal(.28, .08), .02, .7))
                latency = max(.005, rng.normal(.08, .02))
                error = float(np.clip(rng.normal(.003, .002), 0, .02))
                if scenario == "resource_saturation" and (active or lead <= 60):
                    cpu = float(np.clip(cpu + (.55 if active else .2), 0, 1))
                if scenario == "elevated_latency" and (active or lead <= 60):
                    latency += .8 if active else .25
                if scenario == "http_5xx" and active:
                    error = float(np.clip(error + .55, 0, 1))
                if scenario == "dependency_unavailable" and active:
                    error = float(np.clip(error + .65, 0, 1))
                    latency += .4
                rows.append({"episode": f"synthetic-{scenario}-{episode}", "second": second,
                             "error_rate_proxy_mean": error, "latency_seconds_mean": latency,
                             "latency_seconds_max": latency * float(rng.uniform(1.0, 1.3)),
                             "cpu_usage_ratio_mean": cpu, "cpu_usage_ratio_max": min(1.0, cpu * 1.2),
                             "diagnosis": scenario if active else "healthy",
                             "incident_in_next_60s": int(0 < lead <= HORIZON)})
    return pd.DataFrame(rows)


def case_files(prefix: str) -> list[str]:
    files = HfApi().list_repo_files(REPO, repo_type="dataset")
    return sorted({f.split("/", 1)[0] for f in files if f.startswith(prefix) and f.endswith("/metrics.parquet")})


def external_rows(case: str) -> pd.DataFrame:
    folder, fault, _number = case.rsplit("_", 2)
    fault = case.rsplit("_", 2)[1]
    metrics_path = hf_hub_download(repo_id=REPO, repo_type="dataset", filename=f"{case}/metrics.parquet")
    inject_path = hf_hub_download(repo_id=REPO, repo_type="dataset", filename=f"{case}/inject_time.txt")
    inject_time = int(Path(inject_path).read_text(encoding="utf-8").strip())
    df = pd.read_parquet(metrics_path)
    df = df.sort_values("time").drop_duplicates("time").reset_index(drop=True)
    if len(df) < WINDOW or not np.all(np.diff(df["time"].to_numpy()) == 1):
        raise ValueError(f"{case}: expected contiguous one-second samples; refusing to impute gaps")
    cpu_cols = [c for c in df if c.endswith("_cpu")]
    latency_cols = [c for c in df if c.endswith("_latency")]
    latency50_cols = [c for c in df if c.endswith("_latency-50")]
    latency90_cols = [c for c in df if c.endswith("_latency-90")]
    error_cols = [c for c in df if c.endswith("_error")]
    if latency_cols:
        latency_mean = df[latency_cols].mean(axis=1)
        latency_max = df[latency_cols].max(axis=1)
    elif latency50_cols and latency90_cols:
        # RE2-OB publishes separate p50/p90 fields rather than one latency value.
        latency_mean = df[latency50_cols].mean(axis=1)
        latency_max = df[latency90_cols].max(axis=1)
    else:
        raise ValueError(f"{case}: unsupported latency schema; refusing an all-missing feature")
    raw = pd.DataFrame({
        "time": df["time"].astype("int64"),
        "cpu_usage_ratio_mean": df[cpu_cols].mean(axis=1) / 100.0,
        "cpu_usage_ratio_max": df[cpu_cols].max(axis=1) / 100.0,
        "latency_seconds_mean": latency_mean,
        "latency_seconds_max": latency_max,
        "error_rate_proxy_mean": df[error_cols].mean(axis=1),
    })
    # Prometheus-style features are a trailing 30-second window, evaluated every 5s.
    windowed = raw.set_index("time")[FEATURES].rolling(WINDOW, min_periods=WINDOW).mean()
    windowed["latency_seconds_max"] = raw.set_index("time")["latency_seconds_max"].rolling(WINDOW, min_periods=WINDOW).max()
    windowed["cpu_usage_ratio_max"] = raw.set_index("time")["cpu_usage_ratio_max"].rolling(WINDOW, min_periods=WINDOW).max()
    windowed = windowed.iloc[WINDOW - 1::5].dropna().reset_index()
    windowed["episode"] = case
    windowed["second"] = windowed["time"] - int(raw["time"].iloc[0])
    mapped = FAULT_MAP.get(fault)
    if mapped is None:
        raise ValueError(f"Unmapped fault label in dataset case {case}")
    windowed["diagnosis"] = np.where(windowed["time"] >= inject_time, mapped, "healthy")
    until_injection = inject_time - windowed["time"]
    windowed["incident_in_next_60s"] = ((until_injection > 0) & (until_injection <= HORIZON)).astype("int8")
    return windowed[["episode", "second", *FEATURES, "diagnosis", "incident_in_next_60s"]]


def fit_and_evaluate(train: pd.DataFrame, evaluation: pd.DataFrame, output: Path) -> dict[str, object]:
    x_train = train[FEATURES].to_numpy(dtype=np.float32)
    x_eval = evaluation[FEATURES].to_numpy(dtype=np.float32)
    diag = RandomForestClassifier(n_estimators=300, min_samples_leaf=2, class_weight="balanced_subsample", random_state=2026, n_jobs=-1)
    pred = RandomForestClassifier(n_estimators=300, min_samples_leaf=2, class_weight="balanced_subsample", random_state=2027, n_jobs=-1)
    diag.fit(x_train, train["diagnosis"].astype(str))
    pred.fit(x_train, train["incident_in_next_60s"].astype(int))
    y_diag = evaluation["diagnosis"].astype(str).to_numpy()
    evaluated_diagnosis_classes = diagnosis_evaluation_classes(y_diag)
    p_diag = diag.predict(x_eval)
    y_pred = evaluation["incident_in_next_60s"].astype(int).to_numpy()
    p_pred = pred.predict(x_eval)
    metrics = {
        "diagnosis_macro_f1": diagnosis_macro_f1_required(y_diag, p_diag),
        "diagnosis_macro_f1_supported": diagnosis_macro_f1_supported(y_diag, p_diag),
        "diagnosis_failure_recall": float(recall_score(y_diag != "healthy", p_diag != "healthy", zero_division=0)),
        "diagnosis_report": classification_report(y_diag, p_diag, labels=DIAGNOSIS, output_dict=True, zero_division=0),
        "diagnosis_confusion_matrix": confusion_matrix(y_diag, p_diag, labels=DIAGNOSIS).tolist(),
        "prediction_f1": float(f1_score(y_pred, p_pred, zero_division=0)),
        "prediction_report": classification_report(y_pred, p_pred, output_dict=True, zero_division=0),
        "prediction_confusion_matrix": confusion_matrix(y_pred, p_pred, labels=[0, 1]).tolist(),
        "prediction_prevalence": float(y_pred.mean()),
        "evaluation_rows": int(len(evaluation)),
        "evaluation_incidents": int(evaluation["episode"].nunique()),
        "diagnosis_class_order": [str(value) for value in diag.classes_],
        "diagnosis_evaluated_classes": evaluated_diagnosis_classes,
        "diagnosis_unsupported_required_classes": unsupported_required_diagnosis_classes(y_diag),
        "prediction_class_order": [int(value) for value in pred.classes_],
    }
    for name, model in (("diagnosis", diag), ("prediction", pred)):
        import onnxruntime as ort

        onx = convert_sklearn(model, initial_types=[("features", FloatTensorType([None, len(FEATURES)]))], options={id(model): {"zipmap": False}})
        onx.metadata_props.add(key="feature_order", value=json.dumps(FEATURES))
        onx.metadata_props.add(key="task", value=name)
        class_order = [value.item() if isinstance(value, np.generic) else value for value in model.classes_]
        onx.metadata_props.add(key="class_order", value=json.dumps(class_order))
        model_path = output / f"{name}_rf_hybrid.onnx"
        model_path.write_bytes(onx.SerializeToString())
        onnx.checker.check_model(str(model_path))
        session = ort.InferenceSession(str(model_path), providers=["CPUExecutionProvider"])
        result = session.run(None, {session.get_inputs()[0].name: x_eval[:8]})
        if not result or len(result[0]) != min(8, len(x_eval)):
            raise RuntimeError(f"ONNX Runtime CPU smoke check failed for {name}")
        metrics[f"{name}_onnx_sha256"] = sha256(model_path)
    return metrics


def main() -> None:
    started = time.time()
    output = Path(os.environ.get("AIOPS_ML_OUTPUT_DIR", "/content/ml-runs/hybrid"))
    output.mkdir(parents=True, exist_ok=True)
    train_cases, eval_cases = case_files("re1ob_"), case_files("re2ob_")
    train_external = pd.concat([external_rows(c) for c in train_cases], ignore_index=True)
    evaluation = pd.concat([external_rows(c) for c in eval_cases], ignore_index=True)
    synthetic = synthetic_rows()
    train = pd.concat([train_external, synthetic], ignore_index=True).dropna(subset=FEATURES)
    metrics = fit_and_evaluate(train, evaluation, output)
    source_hash = os.environ.get("AIOPS_ML_SOURCE_SHA256", "unprovided")
    manifest = {
        "dataset": REPO, "dataset_revision": HfApi().dataset_info(REPO).sha,
        "license": "MIT (dataset card)", "train_suite": "RE1-OB", "external_holdout_suite": "RE2-OB",
        "train_cases": len(train_cases), "holdout_cases": len(eval_cases),
        "fault_mapping": FAULT_MAP, "features": FEATURES,
        "diagnosis_labels": metrics["diagnosis_class_order"],
        "diagnosis_evaluated_classes": metrics["diagnosis_evaluated_classes"],
        "diagnosis_unsupported_required_classes": metrics["diagnosis_unsupported_required_classes"],
        "feature_semantics": "CPU percent divided by 100; latency seconds (legacy latency means/maxima; RE2 uses service p50 mean and p90 maximum); averaged error columns are an unverified error-rate proxy, not verified HTTP 5xx or network loss; trailing 30 observations; sampled every 5 seconds.",
        "window_seconds": WINDOW, "prediction_horizon_seconds": HORIZON,
        "synthetic_train_rows": len(synthetic), "external_train_rows": len(train_external),
        "external_evaluation_rows": len(evaluation), "external_evaluation_prevalence": metrics["prediction_prevalence"],
        "hardware": {"platform": platform.platform(), "python": platform.python_version(), "cuda": False, "colab_reported": os.environ.get("AIOPS_ML_HARDWARE", "unknown")},
        "source_sha256": source_hash, "metrics": metrics,
        "acceptance_eligible": False,
        "limitations": ["RCAEval service latency is a proxy, not the application's p95 metric.", "Error signals are benchmark error ratios; mapping them to HTTP 5xx requires confirmation.", "Fault labels are mapped to broad AIOps classes and may not match local service semantics.", "Five-second sampling is used for benchmark evaluation; production remains one-second collection.", "No topology-specific causal inference or probability calibration is implemented."],
        "elapsed_seconds": round(time.time() - started, 3),
    }
    (output / "manifest.json").write_text(json.dumps(manifest, indent=2), encoding="utf-8")
    print(json.dumps({"output": str(output), "manifest": manifest}, indent=2))


if __name__ == "__main__":
    main()
