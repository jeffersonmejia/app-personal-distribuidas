"""Train candidate forests and run leave-one-system-out OpenRCA 2.0 evaluation.

Telemetry windows are created before label/environment files are downloaded.
All windows from a case stay in the same system holdout fold. Artifacts use a
separate feature schema and are always marked ineligible for production.
"""

from __future__ import annotations

import hashlib
import json
import os
import platform
import time
from collections import Counter
from pathlib import Path
from typing import Any

import numpy as np
import onnx
import pandas as pd
from huggingface_hub import hf_hub_download
from skl2onnx import convert_sklearn
from skl2onnx.common.data_types import FloatTensorType
from sklearn.ensemble import RandomForestClassifier
from sklearn.metrics import classification_report, confusion_matrix, f1_score, recall_score

from openrca2_features import OPENRCA_FEATURES, feature_windows
from train_hybrid import DIAGNOSIS

REPO = "anon-ops/ops-lite"
REVISION = "581eba39d0bfd2d397eded6cd7cbe3303255521a"
FAULT_BUCKETS = {
    "CPUStress": "resource_saturation",
    "MemoryStress": "resource_saturation",
    "JVMMemoryStress": "resource_saturation",
    "HTTPRequestDelay": "elevated_latency",
    "HTTPResponseDelay": "elevated_latency",
    "JVMLatency": "elevated_latency",
    "NetworkDelay": "elevated_latency",
    "HTTPResponseReplaceCode": "http_5xx",
    "PodFailure": "dependency_unavailable",
    "PodKill": "dependency_unavailable",
    "ContainerKill": "dependency_unavailable",
    "DNSError": "dependency_unavailable",
    "HTTPRequestAbort": "dependency_unavailable",
    "HTTPResponseAbort": "dependency_unavailable",
    "NetworkPartition": "dependency_unavailable",
    "NetworkBandwidth": "network_impairment",
    "NetworkCorrupt": "network_impairment",
    "NetworkLoss": "network_impairment",
}
UNSUPPORTED_FAULTS = {
    "HTTPRequestReplaceMethod", "HTTPRequestReplacePath", "HTTPResponseReplaceBody",
    "JVMException", "JVMReturn",
}


def sha256(path: Path) -> str:
    digest = hashlib.sha256()
    with path.open("rb") as stream:
        for block in iter(lambda: stream.read(1024 * 1024), b""):
            digest.update(block)
    return digest.hexdigest()


def required_faults_by_service(label: dict[str, Any]) -> dict[str, str]:
    """Map only verified required fault services to supported diagnosis buckets."""
    mapped: dict[str, str] = {}
    for fault in label.get("faults", []):
        if fault.get("role") != "required":
            continue
        service = fault.get("service")
        chaos_type = fault.get("chaos_type")
        if not isinstance(service, str) or not service:
            raise ValueError("required fault missing service name")
        diagnosis = FAULT_BUCKETS.get(str(chaos_type))
        if diagnosis is None:
            raise ValueError(f"unsupported required fault type: {chaos_type}")
        prior = mapped.get(service)
        if prior is not None and prior != diagnosis:
            raise ValueError(f"conflicting required fault labels for service: {service}")
        mapped[service] = diagnosis
    if not mapped:
        raise ValueError("case has no required process-level faults")
    return mapped


def attach_diagnosis_targets(features: pd.DataFrame, faults: dict[str, str]) -> pd.DataFrame:
    """Join answer-key targets after feature extraction; target fields never enter X."""
    result = features.copy()
    result["diagnosis"] = "healthy"
    abnormal = result["phase"].eq("abnormal")
    result.loc[abnormal, "diagnosis"] = result.loc[abnormal, "service_name"].map(faults).fillna("healthy")
    return result


def add_prediction_targets(normal_features: pd.DataFrame, abnormal_start_epoch: int) -> pd.DataFrame:
    """Attach the 60-second future-fault target using external timing metadata."""
    result = normal_features.copy()
    end = pd.to_datetime(result["window_end_utc"], utc=True)
    injection = pd.to_datetime(abnormal_start_epoch, unit="s", utc=True)
    lead_seconds = (injection - end).dt.total_seconds()
    result["incident_in_next_60s"] = (lead_seconds.gt(0) & lead_seconds.le(60)).astype("int8")
    return result


def download_case_features(case: dict[str, Any]) -> tuple[pd.DataFrame, pd.DataFrame, dict[str, Any]]:
    """Create telemetry-only feature windows, then retrieve separate labels."""
    name = str(case["name"])
    frames: dict[str, pd.DataFrame] = {}
    for phase in ("normal", "abnormal"):
        for kind in ("traces", "metrics"):
            filename = f"{phase}_{kind}.parquet"
            path = hf_hub_download(
                repo_id=REPO, repo_type="dataset", filename=f"cases/{name}/{filename}", revision=REVISION,
            )
            frames[filename] = pd.read_parquet(path)

    normal = feature_windows(
        frames["normal_traces.parquet"], frames["normal_metrics.parquet"],
        case_name=name, system=str(case["system"]), phase="normal",
    )
    abnormal = feature_windows(
        frames["abnormal_traces.parquet"], frames["abnormal_metrics.parquet"],
        case_name=name, system=str(case["system"]), phase="abnormal",
    )

    # Ground-truth and injection windows are fetched only after features have
    # been derived from the four telemetry parquet inputs.
    label_path = hf_hub_download(
        repo_id=REPO, repo_type="dataset", filename=f"cases/{name}/label.json", revision=REVISION,
    )
    env_path = hf_hub_download(
        repo_id=REPO, repo_type="dataset", filename=f"cases/{name}/env.json", revision=REVISION,
    )
    label = json.loads(Path(label_path).read_text(encoding="utf-8"))
    env = json.loads(Path(env_path).read_text(encoding="utf-8"))
    fault_error = None
    try:
        faults = required_faults_by_service(label)
    except ValueError as error:
        faults = {}
        fault_error = str(error)
    abnormal = attach_diagnosis_targets(abnormal, faults)
    normal = attach_diagnosis_targets(normal, faults)
    normal = add_prediction_targets(normal, int(env["ABNORMAL_START"]))
    return normal, abnormal, {
        "faults": faults,
        "diagnosis_exclusion": fault_error,
        "process_applicable": bool(case.get("process_applicable")),
    }


def _matrix(frame: pd.DataFrame) -> np.ndarray:
    return frame[OPENRCA_FEATURES].to_numpy(dtype=np.float32)


def _new_forest(seed: int) -> RandomForestClassifier:
    return RandomForestClassifier(
        n_estimators=250,
        min_samples_leaf=2,
        class_weight="balanced_subsample",
        random_state=seed,
        n_jobs=-1,
    )


def _fixed_probability_rows(model: RandomForestClassifier, features: pd.DataFrame) -> np.ndarray:
    model_probabilities = model.predict_proba(_matrix(features))
    columns = {str(label): index for index, label in enumerate(model.classes_)}
    fixed = np.zeros((len(features), len(DIAGNOSIS)), dtype=np.float64)
    for index, label in enumerate(DIAGNOSIS):
        if str(label) in columns:
            fixed[:, index] = model_probabilities[:, columns[str(label)]]
    return fixed


def evaluate_leave_one_system_out(
    diagnosis: pd.DataFrame,
    prediction: pd.DataFrame,
    expected_systems: list[str] | None = None,
) -> dict[str, Any]:
    systems = sorted(set(expected_systems or []) | set(diagnosis["system"]) | set(prediction["system"]))
    if len(systems) < 2:
        raise ValueError("at least two systems are required for a system-held-out evaluation")

    diagnostic_oof: list[pd.DataFrame] = []
    prediction_oof: list[pd.DataFrame] = []
    fold_summaries: list[dict[str, Any]] = []
    for fold_index, heldout_system in enumerate(systems):
        train_diag = diagnosis.loc[diagnosis["system"] != heldout_system].copy()
        test_diag = diagnosis.loc[diagnosis["system"] == heldout_system].copy()
        train_pred = prediction.loc[prediction["system"] != heldout_system].copy()
        test_pred = prediction.loc[prediction["system"] == heldout_system].copy()
        train_diag_classes = sorted(train_diag["diagnosis"].astype(str).unique().tolist())
        test_diag_classes = sorted(test_diag["diagnosis"].astype(str).unique().tolist())
        train_prediction_classes = sorted(
            int(value) for value in train_pred["incident_in_next_60s"].unique().tolist()
        )
        test_prediction_classes = sorted(
            int(value) for value in test_pred["incident_in_next_60s"].unique().tolist()
        )
        fold_report = {
            "heldout_system": heldout_system,
            "train_diagnosis_cases": int(train_diag["case_name"].nunique()),
            "test_diagnosis_cases": int(test_diag["case_name"].nunique()),
            "train_prediction_cases": int(train_pred["case_name"].nunique()),
            "test_prediction_cases": int(test_pred["case_name"].nunique()),
            "diagnosis_train_rows": int(len(train_diag)),
            "diagnosis_test_rows": int(len(test_diag)),
            "prediction_train_rows": int(len(train_pred)),
            "prediction_test_rows": int(len(test_pred)),
            "diagnosis_train_classes": train_diag_classes,
            "diagnosis_test_classes": test_diag_classes,
            "prediction_train_classes": train_prediction_classes,
            "prediction_test_classes": test_prediction_classes,
        }
        abnormal_test = test_diag.loc[test_diag["phase"].eq("abnormal")].copy()
        if train_diag.empty or abnormal_test.empty:
            diagnosis_status = "NOT_EVALUATED_MISSING_TASK_WINDOWS"
        elif len(train_diag_classes) < 2:
            diagnosis_status = "NOT_EVALUATED_INSUFFICIENT_TRAINING_CLASSES"
        else:
            diag_model = _new_forest(3100 + fold_index)
            diag_model.fit(_matrix(train_diag), train_diag["diagnosis"].astype(str))
            probabilities = _fixed_probability_rows(diag_model, abnormal_test)
            probability_columns = [f"probability_{label}" for label in DIAGNOSIS]
            scored = abnormal_test[["case_name", "system", "service_name", "diagnosis"]].copy()
            scored[probability_columns] = probabilities
            final_by_service = scored.groupby(
                ["case_name", "system", "service_name"], as_index=False,
            ).agg({"diagnosis": "first", **{column: "mean" for column in probability_columns}})
            final_by_service["predicted_diagnosis"] = np.array(DIAGNOSIS)[
                final_by_service[probability_columns].to_numpy().argmax(axis=1)
            ]
            diagnostic_oof.append(final_by_service)
            fold_diag_truth = final_by_service["diagnosis"].astype(str).to_numpy()
            fold_diag_predicted = final_by_service["predicted_diagnosis"].astype(str).to_numpy()
            diagnosis_status = "EVALUATED"
            fold_report.update({
                "diagnosis_macro_f1_required_classes": float(f1_score(
                    fold_diag_truth, fold_diag_predicted, labels=DIAGNOSIS, average="macro", zero_division=0,
                )),
                "diagnosis_failure_recall": float(recall_score(
                    fold_diag_truth != "healthy", fold_diag_predicted != "healthy", zero_division=0,
                )),
            })

        if train_pred.empty or test_pred.empty:
            prediction_status = "NOT_EVALUATED_MISSING_TASK_WINDOWS"
        elif len(train_prediction_classes) < 2:
            prediction_status = "NOT_EVALUATED_INSUFFICIENT_TRAINING_CLASSES"
        else:
            pred_model = _new_forest(4100 + fold_index)
            pred_model.fit(_matrix(train_pred), train_pred["incident_in_next_60s"].astype(int))
            test_pred = test_pred.copy()
            test_pred["predicted_incident_in_next_60s"] = pred_model.predict(_matrix(test_pred))
            prediction_oof.append(test_pred[[
                "case_name", "system", "relative_second", "incident_in_next_60s",
                "predicted_incident_in_next_60s",
            ]])
            fold_prediction_truth = test_pred["incident_in_next_60s"].astype(int).to_numpy()
            fold_prediction_output = test_pred["predicted_incident_in_next_60s"].astype(int).to_numpy()
            prediction_status = "EVALUATED"
            fold_report["prediction_f1"] = float(f1_score(
                fold_prediction_truth, fold_prediction_output, zero_division=0,
            ))

        fold_report["diagnosis_status"] = diagnosis_status
        fold_report["prediction_status"] = prediction_status
        if diagnosis_status == prediction_status == "EVALUATED":
            fold_report["status"] = "EVALUATED"
        elif "NOT_EVALUATED_MISSING_TASK_WINDOWS" in (diagnosis_status, prediction_status):
            fold_report["status"] = "NOT_EVALUATED_MISSING_TASK_WINDOWS"
        else:
            fold_report["status"] = "NOT_EVALUATED_INSUFFICIENT_TRAINING_CLASSES"
        fold_summaries.append(fold_report)

    diagnosis_systems = [
        fold["heldout_system"] for fold in fold_summaries if fold["diagnosis_status"] == "EVALUATED"
    ]
    prediction_systems = [
        fold["heldout_system"] for fold in fold_summaries if fold["prediction_status"] == "EVALUATED"
    ]
    evaluated_systems = sorted(set(diagnosis_systems) & set(prediction_systems))
    unevaluated_systems = sorted(set(systems) - set(evaluated_systems))
    diagnosis_metrics = None
    if diagnostic_oof:
        diagnostic_results = pd.concat(diagnostic_oof, ignore_index=True)
        diagnosis_truth = diagnostic_results["diagnosis"].astype(str).to_numpy()
        diagnosis_predicted = diagnostic_results["predicted_diagnosis"].astype(str).to_numpy()
        diagnosis_metrics = {
            "evaluation_case_service_rows": int(len(diagnostic_results)),
            "macro_f1_required_classes": float(f1_score(
                diagnosis_truth, diagnosis_predicted, labels=DIAGNOSIS, average="macro", zero_division=0,
            )),
            "macro_f1_supported_classes": float(f1_score(
                diagnosis_truth, diagnosis_predicted,
                labels=sorted(set(diagnosis_truth)), average="macro", zero_division=0,
            )),
            "failure_recall": float(recall_score(
                diagnosis_truth != "healthy", diagnosis_predicted != "healthy", zero_division=0,
            )),
            "report": classification_report(
                diagnosis_truth, diagnosis_predicted, labels=DIAGNOSIS, output_dict=True, zero_division=0,
            ),
            "confusion_matrix": confusion_matrix(diagnosis_truth, diagnosis_predicted, labels=DIAGNOSIS).tolist(),
            "evaluated_classes": sorted(set(diagnosis_truth)),
            "unsupported_required_classes": sorted(set(DIAGNOSIS) - set(diagnosis_truth)),
        }
    prediction_metrics = None
    if prediction_oof:
        prediction_results = pd.concat(prediction_oof, ignore_index=True)
        prediction_truth = prediction_results["incident_in_next_60s"].astype(int).to_numpy()
        prediction_output = prediction_results["predicted_incident_in_next_60s"].astype(int).to_numpy()
        prediction_metrics = {
            "evaluation_windows": int(len(prediction_results)),
            "positive_prevalence": float(prediction_truth.mean()),
            "f1": float(f1_score(prediction_truth, prediction_output, zero_division=0)),
            "report": classification_report(
                prediction_truth, prediction_output, output_dict=True, zero_division=0,
            ),
            "confusion_matrix": confusion_matrix(prediction_truth, prediction_output, labels=[0, 1]).tolist(),
        }
    return {
        "status": "EVALUATED" if diagnosis_metrics is not None and prediction_metrics is not None else "NO_EVALUABLE_FOLDS",
        "folds": fold_summaries,
        "evaluated_systems": evaluated_systems,
        "unevaluated_systems": unevaluated_systems,
        "diagnosis_evaluated_systems": diagnosis_systems,
        "diagnosis_unevaluated_systems": sorted(set(systems) - set(diagnosis_systems)),
        "diagnosis_complete_system_coverage": set(diagnosis_systems) == set(systems),
        "prediction_evaluated_systems": prediction_systems,
        "prediction_unevaluated_systems": sorted(set(systems) - set(prediction_systems)),
        "prediction_complete_system_coverage": set(prediction_systems) == set(systems),
        "complete_system_coverage": (
            set(diagnosis_systems) == set(systems) and set(prediction_systems) == set(systems)
        ),
        "diagnosis": diagnosis_metrics,
        "prediction": prediction_metrics,
    }


def export_candidate(model: RandomForestClassifier, task: str, output: Path) -> str:
    import onnxruntime as ort

    model_path = output / f"{task}_rf_openrca2.onnx"
    onnx_model = convert_sklearn(
        model,
        initial_types=[("features", FloatTensorType([None, len(OPENRCA_FEATURES)]))],
        options={id(model): {"zipmap": False}},
    )
    onnx_model.metadata_props.add(key="feature_order", value=json.dumps(OPENRCA_FEATURES))
    onnx_model.metadata_props.add(key="task", value=task)
    onnx_model.metadata_props.add(key="dataset_revision", value=REVISION)
    onnx_model.metadata_props.add(key="production_eligible", value="false")
    onnx_model.metadata_props.add(
        key="class_order",
        value=json.dumps([v.item() if isinstance(v, np.generic) else v for v in model.classes_]),
    )
    model_path.write_bytes(onnx_model.SerializeToString())
    onnx.checker.check_model(str(model_path))
    session = ort.InferenceSession(str(model_path), providers=["CPUExecutionProvider"])
    sample = np.zeros((1, len(OPENRCA_FEATURES)), dtype=np.float32)
    outputs = session.run(None, {session.get_inputs()[0].name: sample})
    if not outputs:
        raise RuntimeError(f"ONNX CPU smoke inference returned no outputs for {task}")
    return sha256(model_path)


def main() -> None:
    started = time.time()
    output = Path(os.environ.get("AIOPS_ML_OUTPUT_DIR", "/content/ml-runs/openrca2"))
    output.mkdir(parents=True, exist_ok=True)
    manifest_path = hf_hub_download(
        repo_id=REPO, repo_type="dataset", filename="manifest.jsonl", revision=REVISION,
    )
    cases = [json.loads(line) for line in Path(manifest_path).read_text(encoding="utf-8").splitlines()]
    diagnosis_parts: list[pd.DataFrame] = []
    prediction_parts: list[pd.DataFrame] = []
    skipped: list[dict[str, str]] = []
    diagnosis_excluded: list[dict[str, str]] = []
    case_coverage: list[dict[str, Any]] = []
    raw_fault_counts: Counter[str] = Counter()
    diagnosis_row_count = 0
    prediction_row_count = 0

    for index, case in enumerate(cases, start=1):
        try:
            normal, abnormal, detail = download_case_features(case)
        except (ValueError, KeyError, OSError) as error:
            skipped.append({"case": str(case.get("name", "unknown")), "reason": str(error)[:240]})
            case_coverage.append({
                "case": str(case.get("name", "unknown")),
                "system": str(case.get("system", "unknown")),
                "status": "SKIPPED",
                "reason": str(error)[:240],
            })
            continue
        for fault in detail["faults"].values():
            raw_fault_counts[str(fault)] += 1
        prediction_parts.append(normal)
        prediction_row_count += len(normal)
        if detail["diagnosis_exclusion"]:
            diagnosis_excluded.append({"case": str(case["name"]), "reason": detail["diagnosis_exclusion"]})
        elif detail["process_applicable"]:
            diagnosis_parts.extend([normal, abnormal])
            diagnosis_row_count += len(normal) + len(abnormal)
        case_coverage.append({
            "case": str(case["name"]),
            "system": str(case["system"]),
            "status": "PROCESSED",
            "normal_windows": int(len(normal)),
            "abnormal_windows": int(len(abnormal)),
            "prediction_eligible": bool(len(normal)),
            "diagnosis_eligible": bool(
                detail["process_applicable"]
                and not detail["diagnosis_exclusion"]
                and len(normal) + len(abnormal) > 0
            ),
            "diagnosis_exclusion": detail["diagnosis_exclusion"],
        })
        if index % 25 == 0 or index == len(cases):
            processed = [item for item in case_coverage if item["status"] == "PROCESSED"]
            print(json.dumps({
                "progress_cases": index,
                "total_cases": len(cases),
                "processed_cases": len(processed),
                "feature_cases_with_windows": sum(
                    bool(item["normal_windows"] or item["abnormal_windows"]) for item in processed
                ),
                "prediction_cases_with_windows": sum(item["prediction_eligible"] for item in processed),
                "diagnosis_cases_with_windows": sum(item["diagnosis_eligible"] for item in processed),
                "diagnosis_rows": diagnosis_row_count,
                "prediction_rows": prediction_row_count,
                "skipped_cases": len(skipped),
                "diagnosis_excluded_cases": len(diagnosis_excluded),
            }))

    diagnosis = pd.concat(diagnosis_parts, ignore_index=True)
    prediction = pd.concat(prediction_parts, ignore_index=True)
    if diagnosis.empty or prediction.empty:
        raise RuntimeError("no usable labeled OpenRCA telemetry windows were produced")
    expected_systems = sorted({str(case["system"]) for case in cases})
    cv = evaluate_leave_one_system_out(diagnosis, prediction, expected_systems=expected_systems)
    source_files = {
        filename: sha256(Path(__file__).with_name(filename))
        for filename in ("evaluate_openrca2.py", "openrca2_features.py", "train_hybrid.py")
    }
    source_bundle_hash = hashlib.sha256(
        json.dumps(source_files, sort_keys=True).encode("utf-8")
    ).hexdigest()
    if cv["diagnosis"] is None or cv["prediction"] is None:
        partial_manifest = {
            "evaluation_status": "NO_EVALUABLE_FOLDS",
            "dataset": REPO,
            "dataset_revision": REVISION,
            "evaluation_protocol": "leave-one-system-out; all cases, windows, and services from a held-out system excluded from training",
            "systems": expected_systems,
            "manifest_case_count": len(cases),
            "processed_case_count": sum(item["status"] == "PROCESSED" for item in case_coverage),
            "feature_case_count": sum(
                item["status"] == "PROCESSED" and (item["normal_windows"] or item["abnormal_windows"])
                for item in case_coverage
            ),
            "prediction_case_count": int(prediction["case_name"].nunique()),
            "diagnosis_case_count": int(diagnosis["case_name"].nunique()),
            "case_coverage": case_coverage,
            "system_coverage": {
                "expected": expected_systems,
                "diagnosis": {
                    "evaluated": cv["diagnosis_evaluated_systems"],
                    "unevaluated": cv["diagnosis_unevaluated_systems"],
                    "complete": cv["diagnosis_complete_system_coverage"],
                },
                "prediction": {
                    "evaluated": cv["prediction_evaluated_systems"],
                    "unevaluated": cv["prediction_unevaluated_systems"],
                    "complete": cv["prediction_complete_system_coverage"],
                },
                "complete": cv["complete_system_coverage"],
            },
            "skipped_cases": skipped,
            "diagnosis_excluded_cases": diagnosis_excluded,
            "mapped_fault_counts": dict(sorted(raw_fault_counts.items())),
            "features": OPENRCA_FEATURES,
            "window_seconds": 30,
            "stride_seconds": 5,
            "prediction_horizon_seconds": 60,
            "diagnosis_training_rows": int(len(diagnosis)),
            "prediction_training_rows": int(len(prediction)),
            "source_sha256": source_bundle_hash,
            "source_files_sha256": source_files,
            "hardware": {
                "platform": platform.platform(),
                "python": platform.python_version(),
                "cuda": False,
                "colab_reported": os.environ.get("AIOPS_ML_HARDWARE", "unknown"),
            },
            "cross_validation": cv,
            "candidate_onnx_sha256": {},
            "acceptance_eligible": False,
            "production_eligible": False,
            "elapsed_seconds": round(time.time() - started, 3),
        }
        partial_path = output / "manifest.json"
        partial_path.write_text(json.dumps(partial_manifest, indent=2), encoding="utf-8")
        print(json.dumps({
            "output": str(output),
            "manifest": str(partial_path),
            "evaluation_status": partial_manifest["evaluation_status"],
            "diagnosis_systems_evaluated": cv["diagnosis_evaluated_systems"],
            "prediction_systems_evaluated": cv["prediction_evaluated_systems"],
            "acceptance_eligible": False,
        }, indent=2))
        raise SystemExit(2)

    final_diagnosis = _new_forest(20261122)
    final_diagnosis.fit(_matrix(diagnosis), diagnosis["diagnosis"].astype(str))
    final_prediction = _new_forest(20261123)
    final_prediction.fit(_matrix(prediction), prediction["incident_in_next_60s"].astype(int))
    model_hashes = {
        "diagnosis": export_candidate(final_diagnosis, "diagnosis", output),
        "prediction": export_candidate(final_prediction, "prediction", output),
    }
    manifest = {
        "evaluation_status": cv["status"],
        "dataset": REPO,
        "dataset_revision": REVISION,
        "license": "Apache-2.0 dataset card; underlying testbeds retain upstream licenses",
        "evaluation_protocol": "leave-one-system-out; all cases, windows, and services from a held-out system excluded from training",
        "systems": expected_systems,
        "manifest_case_count": len(cases),
        "processed_case_count": sum(item["status"] == "PROCESSED" for item in case_coverage),
        "feature_case_count": sum(
            item["status"] == "PROCESSED" and (item["normal_windows"] or item["abnormal_windows"])
            for item in case_coverage
        ),
        "prediction_case_count": int(prediction["case_name"].nunique()),
        "diagnosis_case_count": len(diagnosis["case_name"].unique()),
        "case_coverage": case_coverage,
        "system_coverage": {
            "expected": expected_systems,
            "diagnosis": {
                "evaluated": cv["diagnosis_evaluated_systems"],
                "unevaluated": cv["diagnosis_unevaluated_systems"],
                "complete": cv["diagnosis_complete_system_coverage"],
            },
            "prediction": {
                "evaluated": cv["prediction_evaluated_systems"],
                "unevaluated": cv["prediction_unevaluated_systems"],
                "complete": cv["prediction_complete_system_coverage"],
            },
            "evaluated": cv["evaluated_systems"],
            "unevaluated": cv["unevaluated_systems"],
            "complete": cv["complete_system_coverage"],
        },
        "skipped_cases": skipped,
        "diagnosis_excluded_cases": diagnosis_excluded,
        "fault_bucket_mapping": FAULT_BUCKETS,
        "unsupported_fault_types": sorted(UNSUPPORTED_FAULTS),
        "mapped_fault_counts": dict(sorted(raw_fault_counts.items())),
        "features": OPENRCA_FEATURES,
        "window_seconds": 30,
        "stride_seconds": 5,
        "prediction_horizon_seconds": 60,
        "diagnosis_training_rows": int(len(diagnosis)),
        "prediction_training_rows": int(len(prediction)),
        "source_sha256": source_bundle_hash,
        "source_files_sha256": source_files,
        "hardware": {
            "platform": platform.platform(),
            "python": platform.python_version(),
            "cuda": False,
            "colab_reported": os.environ.get("AIOPS_ML_HARDWARE", "unknown"),
        },
        "cross_validation": cv,
        "candidate_onnx_sha256": model_hashes,
        "acceptance_eligible": False,
        "production_eligible": False,
        "limitations": [
            "OpenRCA telemetry comes from three external systems and is not the target application's own operational trace distribution.",
            "The model feature schema is versioned separately from the current Java inference schema and must not be activated.",
            "Fault types are explicitly bucketed; unmapped required fault cases are excluded and reported.",
            "Diagnostic labels mark required root-fault services; they do not prove causal attribution beyond the dataset's verified graph.",
            "Prediction is evaluated on pre-injection normal windows only; it does not imply that every fault has a measurable precursor.",
            "No probability calibration or production activation approval is performed by this experiment.",
        ],
        "elapsed_seconds": round(time.time() - started, 3),
    }
    manifest_path = output / "manifest.json"
    manifest_path.write_text(json.dumps(manifest, indent=2), encoding="utf-8")
    print(json.dumps({
        "output": str(output),
        "manifest": str(manifest_path),
        "diagnosis_macro_f1": cv["diagnosis"].get("macro_f1_required_classes"),
        "diagnosis_failure_recall": cv["diagnosis"].get("failure_recall"),
        "prediction_f1": cv["prediction"].get("f1"),
        "unsupported_classes": cv["diagnosis"].get("unsupported_required_classes", []),
        "complete_system_coverage": cv["complete_system_coverage"],
        "skipped_cases": len(skipped),
        "acceptance_eligible": False,
    }, indent=2))


if __name__ == "__main__":
    main()
