"""Build leakage-safe service telemetry windows from OpenRCA 2.0 parquet inputs.

Ground truth is deliberately not accepted by these functions. Labels and timing
metadata must be joined only after features are generated and cases are split.
"""

from __future__ import annotations

import pandas as pd

OPENRCA_FEATURES = [
    "http_5xx_ratio",
    "span_duration_seconds_mean",
    "span_duration_seconds_max",
    "cpu_usage_ratio_mean",
    "cpu_usage_ratio_max",
]
WINDOW_SECONDS = 30
STRIDE_SECONDS = 5
BIN_SECONDS = 5
# This pinned OpenRCA snapshot exposes the node-capacity ratio across systems.
# The CPU-limit ratio is absent for most cases and would erase held-out systems.
CPU_METRIC = "k8s.pod.cpu.node.utilization"
SPAN_STATUS = "attr.http.response.status_code"


def _floor_seconds(series: pd.Series, seconds: int) -> pd.Series:
    return series.dt.floor(f"{seconds}s")


def _phase_bins(traces: pd.DataFrame, metrics: pd.DataFrame) -> pd.DatetimeIndex:
    timestamps = []
    if not traces.empty:
        timestamps.append(pd.to_datetime(traces["time"], utc=True).min())
        timestamps.append(pd.to_datetime(traces["time"], utc=True).max())
    if not metrics.empty:
        timestamps.append(pd.to_datetime(metrics["time"], utc=True).min())
        timestamps.append(pd.to_datetime(metrics["time"], utc=True).max())
    if not timestamps:
        return pd.DatetimeIndex([], tz="UTC")
    start = min(timestamps).floor(f"{BIN_SECONDS}s")
    end = max(timestamps).floor(f"{BIN_SECONDS}s")
    return pd.date_range(start, end, freq=f"{BIN_SECONDS}s", tz="UTC")


def feature_windows(
    traces: pd.DataFrame,
    metrics: pd.DataFrame,
    *,
    case_name: str,
    system: str,
    phase: str,
    window_seconds: int = WINDOW_SECONDS,
    stride_seconds: int = STRIDE_SECONDS,
) -> pd.DataFrame:
    """Return 30-second trailing service windows sampled every five seconds.

    Only fields from normal/abnormal trace and metric parquet files are read.
    No case labels, injection records, environment boundaries or service names
    become model features.
    """
    if phase not in {"normal", "abnormal"}:
        raise ValueError("phase must be normal or abnormal")
    if window_seconds <= 0 or stride_seconds <= 0 or window_seconds % BIN_SECONDS:
        raise ValueError("window/stride must be positive and window must align to 5-second bins")
    required_trace = {"time", "service_name", "duration", SPAN_STATUS, "attr.span_kind"}
    required_metrics = {"time", "service_name", "metric", "value"}
    if not traces.empty and not required_trace.issubset(traces.columns):
        raise ValueError(f"trace schema missing columns: {sorted(required_trace - set(traces.columns))}")
    if not metrics.empty and not required_metrics.issubset(metrics.columns):
        raise ValueError(f"metric schema missing columns: {sorted(required_metrics - set(metrics.columns))}")

    trace_rows = traces.loc[traces["service_name"].fillna("").astype(str).str.len() > 0].copy()
    # Match Prometheus HTTP request latency/error-rate semantics: use server
    # request spans, not client/internal spans from the same trace tree.
    trace_rows = trace_rows.loc[trace_rows["attr.span_kind"].eq("Server")].copy()
    metric_rows = metrics.loc[
        metrics["metric"].eq(CPU_METRIC)
        & metrics["service_name"].fillna("").astype(str).str.len().gt(0)
    ].copy()
    if trace_rows.empty and metric_rows.empty:
        return pd.DataFrame(columns=[
            "case_name", "system", "phase", "service_name", "relative_second", "window_end_utc", *OPENRCA_FEATURES,
        ])

    trace_rows["time"] = pd.to_datetime(trace_rows["time"], utc=True)
    trace_rows["bin_time"] = _floor_seconds(trace_rows["time"], BIN_SECONDS)
    trace_rows["span_duration_seconds"] = pd.to_numeric(trace_rows["duration"], errors="coerce") / 1_000_000_000
    status = pd.to_numeric(trace_rows[SPAN_STATUS], errors="coerce")
    trace_rows["http_5xx"] = status.ge(500) & status.le(599)
    trace_bins = trace_rows.groupby(["service_name", "bin_time"], as_index=False).agg(
        span_count=("span_duration_seconds", "size"),
        http_5xx_count=("http_5xx", "sum"),
        span_duration_seconds_mean=("span_duration_seconds", "mean"),
        span_duration_seconds_max=("span_duration_seconds", "max"),
    )

    metric_rows["time"] = pd.to_datetime(metric_rows["time"], utc=True)
    metric_rows["bin_time"] = _floor_seconds(metric_rows["time"], BIN_SECONDS)
    metric_rows["value"] = pd.to_numeric(metric_rows["value"], errors="coerce")
    metric_bins = metric_rows.groupby(["service_name", "bin_time"], as_index=False).agg(
        cpu_usage_ratio_mean=("value", "mean"),
        cpu_usage_ratio_max=("value", "max"),
    )

    timeline = _phase_bins(trace_rows, metric_rows)
    services = sorted(set(trace_bins["service_name"]) | set(metric_bins["service_name"]))
    full_index = pd.MultiIndex.from_product([services, timeline], names=["service_name", "bin_time"])
    bins = pd.DataFrame(index=full_index).reset_index()
    bins = bins.merge(trace_bins, on=["service_name", "bin_time"], how="left")
    bins = bins.merge(metric_bins, on=["service_name", "bin_time"], how="left")
    bins["span_count"] = bins["span_count"].fillna(0)
    bins["http_5xx_count"] = bins["http_5xx_count"].fillna(0)
    bins["http_5xx_ratio_bin"] = bins["http_5xx_count"] / bins["span_count"].replace(0, pd.NA)
    bins["relative_second"] = (bins["bin_time"] - timeline[0]).dt.total_seconds().astype("int64")

    records = []
    window_bins = window_seconds // BIN_SECONDS
    for service, group in bins.groupby("service_name", sort=False):
        group = group.sort_values("bin_time").reset_index(drop=True)
        valid_starts = group["relative_second"].ge(window_seconds - BIN_SECONDS)
        valid_stride = group["relative_second"].mod(stride_seconds).eq(0)
        keep = valid_starts & valid_stride
        result = pd.DataFrame({
            "case_name": case_name,
            "system": system,
            "phase": phase,
            "service_name": service,
            "relative_second": group["relative_second"] + BIN_SECONDS,
            "window_end_utc": group["bin_time"] + pd.Timedelta(BIN_SECONDS, unit="s"),
            "http_5xx_ratio": group["http_5xx_count"].rolling(window_bins, min_periods=window_bins).sum()
            / group["span_count"].rolling(window_bins, min_periods=window_bins).sum().replace(0, pd.NA),
            "span_duration_seconds_mean": group["span_duration_seconds_mean"].rolling(window_bins, min_periods=window_bins).mean(),
            "span_duration_seconds_max": group["span_duration_seconds_max"].rolling(window_bins, min_periods=window_bins).max(),
            "cpu_usage_ratio_mean": group["cpu_usage_ratio_mean"].rolling(window_bins, min_periods=window_bins).mean(),
            "cpu_usage_ratio_max": group["cpu_usage_ratio_max"].rolling(window_bins, min_periods=window_bins).max(),
        })
        result = result.loc[keep].dropna(subset=OPENRCA_FEATURES)
        records.extend(result.to_dict(orient="records"))

    return pd.DataFrame.from_records(records, columns=[
        "case_name", "system", "phase", "service_name", "relative_second", "window_end_utc", *OPENRCA_FEATURES,
    ])
