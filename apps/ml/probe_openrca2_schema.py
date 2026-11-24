"""Inspect OpenRCA 2.0 schemas without exposing telemetry rows or labels as features."""

from __future__ import annotations

import json
from collections import Counter
from pathlib import Path

import pandas as pd
from huggingface_hub import hf_hub_download

from openrca2_features import feature_windows
from evaluate_openrca2 import download_case_features

REPO = "anon-ops/ops-lite"
REVISION = "581eba39d0bfd2d397eded6cd7cbe3303255521a"
CASE = "ts0-ts-travel-plan-service-response-replace-code-7ps8tm"


def main() -> None:
    manifest = Path(hf_hub_download(REPO, "manifest.jsonl", repo_type="dataset", revision=REVISION))
    cases = [json.loads(line) for line in manifest.read_text(encoding="utf-8").splitlines()]
    faults = Counter(fault for record in cases for fault in record["chaos_types"])
    print("fault types:", json.dumps(dict(sorted(faults.items())), sort_keys=True))
    case_record = next(record for record in cases if record["name"] == CASE)
    print(json.dumps({
        "revision": REVISION,
        "manifest_cases": len(cases),
        "case_name": CASE,
        "system": case_record["system"],
    }, sort_keys=True))

    frames = {}
    for filename in (
        "normal_traces.parquet",
        "abnormal_traces.parquet",
        "normal_metrics.parquet",
        "abnormal_metrics.parquet",
    ):
        path = hf_hub_download(REPO, f"cases/{CASE}/{filename}", repo_type="dataset", revision=REVISION)
        frame = pd.read_parquet(path)
        frames[filename] = frame
        summary = {
            "file": filename,
            "rows": len(frame),
            "columns": {column: str(dtype) for column, dtype in frame.dtypes.items()},
            "sha256": __import__("hashlib").sha256(Path(path).read_bytes()).hexdigest(),
        }
        if "metric" in frame:
            summary["metrics"] = dict(sorted(Counter(frame["metric"].astype(str)).items()))
            summary["services"] = sorted(frame["service_name"].dropna().astype(str).unique())
            summary["time_range"] = [str(frame["time"].min()), str(frame["time"].max())]
            chosen = frame[frame["metric"].isin([
                "hubble_http_request_duration_p95_seconds",
                "k8s.pod.cpu_limit_utilization",
                "k8s.pod.memory_limit_utilization",
                "k8s.container.ready",
            ])]
            summary["selected_metric_quantiles"] = {
                metric: chosen.loc[chosen["metric"] == metric, "value"].quantile([0, .5, .95, 1]).to_dict()
                for metric in chosen["metric"].unique()
            }
        if "duration" in frame:
            summary["span_duration_quantiles"] = frame["duration"].quantile([0, .5, .95, .99, 1]).to_dict()
            summary["span_kinds"] = dict(sorted(Counter(frame["attr.span_kind"].astype(str)).items()))
            summary["http_statuses"] = dict(sorted(Counter(frame["attr.http.response.status_code"].dropna().astype(int)).items()))
            summary["time_range"] = [str(frame["time"].min()), str(frame["time"].max())]
        print(json.dumps(summary, sort_keys=True, default=str))

    for phase in ("normal", "abnormal"):
        features = feature_windows(
            frames[f"{phase}_traces.parquet"], frames[f"{phase}_metrics.parquet"],
            case_name=CASE, system=case_record["system"], phase=phase,
        )
        print(json.dumps({
            "phase": phase,
            "feature_rows": len(features),
            "services": int(features["service_name"].nunique()) if not features.empty else 0,
            "feature_columns": [column for column in features if column in {
                "http_5xx_ratio", "span_duration_seconds_mean", "span_duration_seconds_max",
                "cpu_usage_ratio_mean", "cpu_usage_ratio_max",
            }],
            "max_http_5xx_ratio": float(features["http_5xx_ratio"].max()) if not features.empty else None,
        }, sort_keys=True))

    normal, abnormal, detail = download_case_features(case_record)
    print(json.dumps({
        "post_feature_label_join": True,
        "normal_rows": len(normal),
        "abnormal_rows": len(abnormal),
        "diagnosis_target_counts": dict(sorted(Counter(abnormal["diagnosis"]).items())),
        "prediction_positive_rows": int(normal["incident_in_next_60s"].sum()),
        "diagnosis_exclusion": detail["diagnosis_exclusion"],
    }, sort_keys=True))


if __name__ == "__main__":
    main()
