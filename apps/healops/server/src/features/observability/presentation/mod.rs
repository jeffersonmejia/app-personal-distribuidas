use std::sync::Arc;

use axum::{
    Json, Router,
    extract::State,
    http::StatusCode,
    response::{IntoResponse, Response},
    routing::get,
};
use serde::Serialize;

use crate::features::observability::{
    application::ports::{TelemetryReadError, TelemetrySnapshotSource},
    domain::{
        MetricPoint, ObservationState, ServiceEdge, ServiceNode, ServiceTopology, TelemetryOverview,
    },
};

#[derive(Clone)]
struct ObservabilityState {
    source: Arc<dyn TelemetrySnapshotSource>,
}

/// Builds the existing AIOps observability endpoints from a telemetry port.
pub fn router(source: Arc<dyn TelemetrySnapshotSource>) -> Router {
    Router::new()
        .route("/api/v1/observability/overview", get(overview))
        .route("/api/v1/services", get(topology))
        .with_state(ObservabilityState { source })
}

async fn overview(State(state): State<ObservabilityState>) -> Response {
    match state.source.latest_snapshot() {
        Ok(snapshot) => (
            StatusCode::OK,
            Json(OverviewResponse::from(snapshot.overview)),
        )
            .into_response(),
        Err(error) => telemetry_error(error),
    }
}

async fn topology(State(state): State<ObservabilityState>) -> Response {
    match state.source.latest_snapshot() {
        Ok(snapshot) => (
            StatusCode::OK,
            Json(TopologyResponse::from(snapshot.topology)),
        )
            .into_response(),
        Err(error) => telemetry_error(error),
    }
}

fn telemetry_error(error: TelemetryReadError) -> Response {
    let code = match error {
        TelemetryReadError::Unavailable => "TELEMETRY_UNAVAILABLE",
        TelemetryReadError::InvalidSnapshot => "TELEMETRY_INVALID",
    };
    (
        StatusCode::SERVICE_UNAVAILABLE,
        Json(ApiError {
            code,
            message: "Telemetry is temporarily unavailable",
        }),
    )
        .into_response()
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
struct ApiError {
    code: &'static str,
    message: &'static str,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
struct OverviewResponse {
    collection_status: &'static str,
    observed_at: Option<String>,
    metrics_age_seconds: Option<u64>,
    requests_per_second: Option<f64>,
    http5xx_rate: Option<f64>,
    http_p50_milliseconds: Option<f64>,
    http_p95_milliseconds: Option<f64>,
    http_p99_milliseconds: Option<f64>,
    process_cpu_usage_ratio: Option<f64>,
    system_memory_usage_ratio: Option<f64>,
    jvm_heap_usage_ratio: Option<f64>,
    active_incident_count: Option<u32>,
    resolved_incident_count_24h: Option<u32>,
    recovery_count_24h: Option<u32>,
    recovery_data_status: String,
    request_history: Vec<MetricPointResponse>,
    error_history: Vec<MetricPointResponse>,
    latency_history: Vec<MetricPointResponse>,
    latency_p50_history: Vec<MetricPointResponse>,
    latency_p99_history: Vec<MetricPointResponse>,
}

impl From<TelemetryOverview> for OverviewResponse {
    fn from(value: TelemetryOverview) -> Self {
        Self {
            collection_status: state_name(value.collection_status),
            observed_at: value.observed_at_unix_ms.map(format_instant),
            metrics_age_seconds: value.metrics_age_seconds,
            requests_per_second: value.requests_per_second,
            http5xx_rate: value.http5xx_rate,
            http_p50_milliseconds: value.http_p50_milliseconds,
            http_p95_milliseconds: value.http_p95_milliseconds,
            http_p99_milliseconds: value.http_p99_milliseconds,
            process_cpu_usage_ratio: value.process_cpu_usage_ratio,
            system_memory_usage_ratio: value.system_memory_usage_ratio,
            jvm_heap_usage_ratio: value.jvm_heap_usage_ratio,
            active_incident_count: value.active_incident_count,
            resolved_incident_count_24h: value.resolved_incident_count_24h,
            recovery_count_24h: value.recovery_count_24h,
            recovery_data_status: value.recovery_data_status,
            request_history: map_points(value.request_history),
            error_history: map_points(value.error_history),
            latency_history: map_points(value.latency_history),
            latency_p50_history: map_points(value.latency_p50_history),
            latency_p99_history: map_points(value.latency_p99_history),
        }
    }
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
struct MetricPointResponse {
    timestamp: String,
    value: f64,
}

fn map_points(values: Vec<MetricPoint>) -> Vec<MetricPointResponse> {
    values
        .into_iter()
        .map(|point| MetricPointResponse {
            timestamp: format_instant(point.timestamp_unix_ms),
            value: point.value,
        })
        .collect()
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
struct TopologyResponse {
    observed_at: Option<String>,
    nodes: Vec<ServiceNodeResponse>,
    edges: Vec<ServiceEdgeResponse>,
}

impl From<ServiceTopology> for TopologyResponse {
    fn from(value: ServiceTopology) -> Self {
        Self {
            observed_at: value.observed_at_unix_ms.map(format_instant),
            nodes: value
                .nodes
                .into_iter()
                .map(ServiceNodeResponse::from)
                .collect(),
            edges: value
                .edges
                .into_iter()
                .map(ServiceEdgeResponse::from)
                .collect(),
        }
    }
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
struct ServiceNodeResponse {
    id: String,
    name: String,
    kind: String,
    state: &'static str,
    observed_at: Option<String>,
    requests_per_second: Option<f64>,
    http_p50_milliseconds: Option<f64>,
    http_p95_milliseconds: Option<f64>,
    http_p99_milliseconds: Option<f64>,
    http5xx_rate: Option<f64>,
    process_cpu_usage_ratio: Option<f64>,
    system_memory_usage_ratio: Option<f64>,
    jvm_heap_usage_ratio: Option<f64>,
}

impl From<ServiceNode> for ServiceNodeResponse {
    fn from(value: ServiceNode) -> Self {
        Self {
            id: value.id,
            name: value.name,
            kind: value.kind,
            state: state_name(value.state),
            observed_at: value.observed_at_unix_ms.map(format_instant),
            requests_per_second: value.requests_per_second,
            http_p50_milliseconds: value.http_p50_milliseconds,
            http_p95_milliseconds: value.http_p95_milliseconds,
            http_p99_milliseconds: value.http_p99_milliseconds,
            http5xx_rate: value.http5xx_rate,
            process_cpu_usage_ratio: value.process_cpu_usage_ratio,
            system_memory_usage_ratio: value.system_memory_usage_ratio,
            jvm_heap_usage_ratio: value.jvm_heap_usage_ratio,
        }
    }
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
struct ServiceEdgeResponse {
    source: String,
    target: String,
    relation: String,
}

impl From<ServiceEdge> for ServiceEdgeResponse {
    fn from(value: ServiceEdge) -> Self {
        Self {
            source: value.source,
            target: value.target,
            relation: value.relation,
        }
    }
}

fn state_name(value: ObservationState) -> &'static str {
    match value {
        ObservationState::Up => "UP",
        ObservationState::Degraded => "DEGRADED",
        ObservationState::Down => "DOWN",
        ObservationState::Unknown => "UNKNOWN",
    }
}

fn format_instant(timestamp_unix_ms: i64) -> String {
    let seconds = timestamp_unix_ms.div_euclid(1_000);
    let milliseconds = timestamp_unix_ms.rem_euclid(1_000);
    let days = seconds.div_euclid(86_400);
    let seconds_of_day = seconds.rem_euclid(86_400);

    // Gregorian civil date conversion (days since 1970-01-01).
    let z = days + 719_468;
    let era = if z >= 0 { z } else { z - 146_096 }.div_euclid(146_097);
    let day_of_era = z - era * 146_097;
    let year_of_era =
        (day_of_era - day_of_era / 1_460 + day_of_era / 36_524 - day_of_era / 146_096) / 365;
    let mut year = year_of_era + era * 400;
    let day_of_year = day_of_era - (365 * year_of_era + year_of_era / 4 - year_of_era / 100);
    let month_prime = (5 * day_of_year + 2) / 153;
    let day = day_of_year - (153 * month_prime + 2) / 5 + 1;
    let month = month_prime + if month_prime < 10 { 3 } else { -9 };
    year += if month <= 2 { 1 } else { 0 };
    let hour = seconds_of_day / 3_600;
    let minute = (seconds_of_day % 3_600) / 60;
    let second = seconds_of_day % 60;
    if milliseconds == 0 {
        format!("{year:04}-{month:02}-{day:02}T{hour:02}:{minute:02}:{second:02}Z")
    } else {
        format!(
            "{year:04}-{month:02}-{day:02}T{hour:02}:{minute:02}:{second:02}.{milliseconds:03}Z"
        )
    }
}

#[cfg(test)]
mod tests {
    use super::{format_instant, state_name};
    use crate::features::observability::domain::ObservationState;

    #[test]
    fn timestamps_match_iso_instants_used_by_the_existing_api() {
        assert_eq!(
            format_instant(1_700_000_000_125),
            "2023-11-14T22:13:20.125Z"
        );
        assert_eq!(format_instant(0), "1970-01-01T00:00:00Z");
        assert_eq!(format_instant(-1), "1969-12-31T23:59:59.999Z");
    }

    #[test]
    fn observation_state_uses_the_existing_enum_names() {
        assert_eq!(state_name(ObservationState::Up), "UP");
        assert_eq!(state_name(ObservationState::Unknown), "UNKNOWN");
    }
}
