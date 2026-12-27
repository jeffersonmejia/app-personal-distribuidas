use std::fmt;

#[path = "domain/telemetry_signals.rs"]
pub mod telemetry_signals;

pub use telemetry_signals::{
    ContainerRuntimeSample, DatabasePoolOccupancy, DatabasePoolOccupancySource,
    DependencyFailureRatio,
};

pub const STALE_AFTER_MS: i64 = 15_000;

#[derive(Clone, Copy, Debug, Eq, PartialEq)]
pub enum ObservationState {
    Up,
    Degraded,
    Down,
    Unknown,
}

#[derive(Clone, Copy, Debug, PartialEq)]
pub struct MetricPoint {
    pub timestamp_unix_ms: i64,
    pub value: f64,
}

impl MetricPoint {
    pub fn new(timestamp_unix_ms: i64, value: f64) -> Result<Self, TelemetryValueError> {
        if !value.is_finite() {
            return Err(TelemetryValueError::NonFiniteMetric);
        }
        if value < 0.0 {
            return Err(TelemetryValueError::NegativeMetric);
        }
        Ok(Self {
            timestamp_unix_ms,
            value,
        })
    }
}

#[derive(Clone, Debug, PartialEq)]
pub struct ServiceNode {
    pub id: String,
    pub name: String,
    pub kind: String,
    pub state: ObservationState,
    pub observed_at_unix_ms: Option<i64>,
    pub requests_per_second: Option<f64>,
    pub http_p50_milliseconds: Option<f64>,
    pub http_p95_milliseconds: Option<f64>,
    pub http_p99_milliseconds: Option<f64>,
    pub http5xx_rate: Option<f64>,
    pub process_cpu_usage_ratio: Option<f64>,
    pub system_memory_usage_ratio: Option<f64>,
    pub jvm_heap_usage_ratio: Option<f64>,
}

impl ServiceNode {
    pub fn new(id: impl Into<String>, name: impl Into<String>, kind: impl Into<String>) -> Self {
        Self {
            id: id.into(),
            name: name.into(),
            kind: kind.into(),
            state: ObservationState::Unknown,
            observed_at_unix_ms: None,
            requests_per_second: None,
            http_p50_milliseconds: None,
            http_p95_milliseconds: None,
            http_p99_milliseconds: None,
            http5xx_rate: None,
            process_cpu_usage_ratio: None,
            system_memory_usage_ratio: None,
            jvm_heap_usage_ratio: None,
        }
    }

    pub fn is_database(&self) -> bool {
        self.kind == "DATABASE"
    }

    pub fn validate(&self) -> Result<(), TelemetryValueError> {
        if self.id.trim().is_empty() {
            return Err(TelemetryValueError::EmptyNodeId);
        }
        if self.name.trim().is_empty() {
            return Err(TelemetryValueError::EmptyNodeName);
        }
        for metric in [
            self.requests_per_second,
            self.http_p50_milliseconds,
            self.http_p95_milliseconds,
            self.http_p99_milliseconds,
        ]
        .into_iter()
        .flatten()
        {
            validate_non_negative(metric)?;
        }
        for metric in [
            self.http5xx_rate,
            self.process_cpu_usage_ratio,
            self.system_memory_usage_ratio,
            self.jvm_heap_usage_ratio,
        ]
        .into_iter()
        .flatten()
        {
            if !metric.is_finite() {
                return Err(TelemetryValueError::NonFiniteMetric);
            }
            if !(0.0..=1.0).contains(&metric) {
                return Err(TelemetryValueError::InvalidRatio);
            }
        }
        Ok(())
    }
}

#[derive(Clone, Debug, Eq, PartialEq)]
pub struct ServiceEdge {
    pub source: String,
    pub target: String,
    pub relation: String,
}

impl ServiceEdge {
    pub fn new(
        source: impl Into<String>,
        target: impl Into<String>,
        relation: impl Into<String>,
    ) -> Self {
        Self {
            source: source.into(),
            target: target.into(),
            relation: relation.into(),
        }
    }
}

#[derive(Clone, Debug, PartialEq)]
pub struct ServiceTopology {
    pub observed_at_unix_ms: Option<i64>,
    pub nodes: Vec<ServiceNode>,
    pub edges: Vec<ServiceEdge>,
}

#[derive(Clone, Debug, PartialEq)]
pub struct TelemetrySnapshot {
    pub overview: TelemetryOverview,
    pub topology: ServiceTopology,
}

#[derive(Clone, Debug, PartialEq)]
pub struct TelemetryOverview {
    pub collection_status: ObservationState,
    pub observed_at_unix_ms: Option<i64>,
    pub metrics_age_seconds: Option<u64>,
    pub requests_per_second: Option<f64>,
    pub http5xx_rate: Option<f64>,
    pub http_p50_milliseconds: Option<f64>,
    pub http_p95_milliseconds: Option<f64>,
    pub http_p99_milliseconds: Option<f64>,
    pub process_cpu_usage_ratio: Option<f64>,
    pub system_memory_usage_ratio: Option<f64>,
    pub jvm_heap_usage_ratio: Option<f64>,
    pub storage_usage_ratio: Option<f64>,
    pub active_incident_count: Option<u32>,
    pub resolved_incident_count_24h: Option<u32>,
    pub recovery_count_24h: Option<u32>,
    pub recovery_data_status: String,
    pub request_history: Vec<MetricPoint>,
    pub error_history: Vec<MetricPoint>,
    pub latency_history: Vec<MetricPoint>,
    pub latency_p50_history: Vec<MetricPoint>,
    pub latency_p99_history: Vec<MetricPoint>,
}

#[derive(Clone, Copy, Debug, Eq, PartialEq)]
pub enum TelemetryValueError {
    NonFiniteMetric,
    NegativeMetric,
    InvalidRatio,
    EmptyNodeId,
    EmptyNodeName,
}

impl fmt::Display for TelemetryValueError {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        match self {
            Self::NonFiniteMetric => f.write_str("metric value must be finite"),
            Self::NegativeMetric => f.write_str("metric value must not be negative"),
            Self::InvalidRatio => f.write_str("ratio must be between zero and one"),
            Self::EmptyNodeId => f.write_str("service node id must not be empty"),
            Self::EmptyNodeName => f.write_str("service node name must not be empty"),
        }
    }
}

impl std::error::Error for TelemetryValueError {}

/// Matches the existing AIOps rule: missing scrape or data older than 15s is unknown.
pub fn service_state(
    scrape_value: Option<f64>,
    observed_at_unix_ms: Option<i64>,
    now_unix_ms: i64,
    http5xx_rate: Option<f64>,
    http_p95_milliseconds: Option<f64>,
) -> ObservationState {
    let (Some(scrape_value), Some(observed_at)) = (scrape_value, observed_at_unix_ms) else {
        return ObservationState::Unknown;
    };
    if now_unix_ms.saturating_sub(observed_at) > STALE_AFTER_MS {
        return ObservationState::Unknown;
    }
    if scrape_value < 0.5 {
        return ObservationState::Down;
    }
    if http5xx_rate.is_some_and(|rate| rate >= 0.01)
        || http_p95_milliseconds.is_some_and(|latency| latency > 500.0)
    {
        return ObservationState::Degraded;
    }
    ObservationState::Up
}

pub fn collection_state(nodes: &[ServiceNode]) -> ObservationState {
    let observed: Vec<_> = nodes
        .iter()
        .filter(|node| node.state != ObservationState::Unknown)
        .collect();
    if observed.is_empty() {
        return ObservationState::Unknown;
    }

    let services_all_up = nodes
        .iter()
        .filter(|node| !node.is_database())
        .all(|node| node.state == ObservationState::Up);
    let any_db_unhealthy = nodes.iter().filter(|node| node.is_database()).any(|node| {
        matches!(
            node.state,
            ObservationState::Down | ObservationState::Degraded
        )
    });
    if services_all_up && !any_db_unhealthy {
        ObservationState::Up
    } else {
        ObservationState::Degraded
    }
}

pub fn ratio(value: f64) -> f64 {
    value.clamp(0.0, 1.0)
}

pub fn non_negative(value: f64) -> Option<f64> {
    value.is_finite().then(|| value.max(0.0))
}

pub fn latency_milliseconds(seconds: Option<f64>) -> Option<f64> {
    seconds.and_then(|value| non_negative(value * 1000.0))
}

pub fn heap_usage_ratio(used: Option<f64>, max: Option<f64>) -> Option<f64> {
    match (used, max) {
        (Some(used), Some(max)) if used.is_finite() && max.is_finite() && max > 0.0 => {
            Some(ratio(used / max))
        }
        _ => None,
    }
}

pub fn error_rate(
    requests_per_second: Option<f64>,
    failures_per_second: Option<f64>,
) -> Option<f64> {
    match (requests_per_second, failures_per_second) {
        (Some(requests), Some(failures))
            if requests.is_finite()
                && requests > 0.0
                && failures.is_finite()
                && failures >= 0.0
                && failures <= requests =>
        {
            Some(failures / requests)
        }
        _ => None,
    }
}

pub fn max_metric(
    nodes: &[ServiceNode],
    metric: impl Fn(&ServiceNode) -> Option<f64>,
) -> Option<f64> {
    nodes
        .iter()
        .filter_map(metric)
        .filter(|value| value.is_finite())
        .reduce(f64::max)
}

pub fn default_topology_edges() -> Vec<ServiceEdge> {
    [
        ("microservices-orders", "microservices-products", "CALLS"),
        ("aiops-app", "aiops_db", "PERSISTS_TO"),
        ("microservices-auth", "auth_db", "PERSISTS_TO"),
        ("microservices-products", "products_db", "PERSISTS_TO"),
        ("microservices-orders", "orders_db", "PERSISTS_TO"),
        ("aiops-app", "microservices-auth", "SCRAPES"),
        ("aiops-app", "microservices-products", "SCRAPES"),
        ("aiops-app", "microservices-orders", "SCRAPES"),
    ]
    .into_iter()
    .map(|(source, target, relation)| ServiceEdge::new(source, target, relation))
    .collect()
}

pub fn default_service_nodes() -> Vec<ServiceNode> {
    [
        ("aiops-app", "AIOps", "APPLICATION"),
        ("microservices-auth", "Auth", "SERVICE"),
        ("microservices-products", "Productos", "SERVICE"),
        ("microservices-orders", "Pedidos", "SERVICE"),
        ("aiops_db", "AIOps PostgreSQL", "DATABASE"),
        ("auth_db", "Auth PostgreSQL", "DATABASE"),
        ("products_db", "Productos PostgreSQL", "DATABASE"),
        ("orders_db", "Pedidos PostgreSQL", "DATABASE"),
    ]
    .into_iter()
    .map(|(id, name, kind)| ServiceNode::new(id, name, kind))
    .collect()
}

fn validate_non_negative(value: f64) -> Result<(), TelemetryValueError> {
    if !value.is_finite() {
        return Err(TelemetryValueError::NonFiniteMetric);
    }
    if value < 0.0 {
        return Err(TelemetryValueError::NegativeMetric);
    }
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::{
        MetricPoint, ObservationState, ServiceNode, TelemetryValueError, collection_state,
        default_service_nodes, error_rate, heap_usage_ratio, latency_milliseconds, max_metric,
        non_negative, ratio, service_state,
    };

    #[test]
    fn metric_points_reject_non_finite_values() {
        assert!(MetricPoint::new(10, f64::NAN).is_err());
        assert!(MetricPoint::new(10, f64::INFINITY).is_err());
        assert_eq!(
            MetricPoint::new(10, -1.0),
            Err(TelemetryValueError::NegativeMetric)
        );
        assert_eq!(MetricPoint::new(10, 1.25).unwrap().value, 1.25);
    }

    #[test]
    fn validates_service_samples_and_protects_invalid_ratios() {
        let mut node = ServiceNode::new("api", "API", "SERVICE");
        node.requests_per_second = Some(f64::INFINITY);
        assert_eq!(node.validate(), Err(TelemetryValueError::NonFiniteMetric));
        node.requests_per_second = Some(1.0);
        node.process_cpu_usage_ratio = Some(1.1);
        assert_eq!(node.validate(), Err(TelemetryValueError::InvalidRatio));
        node.process_cpu_usage_ratio = Some(1.0);
        assert!(node.validate().is_ok());
    }

    #[test]
    fn missing_and_stale_scrapes_are_unknown() {
        assert_eq!(
            service_state(None, None, 20_000, None, None),
            ObservationState::Unknown
        );
        assert_eq!(
            service_state(Some(1.0), Some(4_999), 20_000, None, None),
            ObservationState::Unknown
        );
        assert_eq!(
            service_state(Some(1.0), Some(5_000), 20_000, Some(0.0), Some(1.0)),
            ObservationState::Up
        );
    }

    #[test]
    fn service_health_uses_scrape_errors_and_p95_thresholds() {
        assert_eq!(
            service_state(Some(0.0), Some(20_000), 20_000, None, None),
            ObservationState::Down
        );
        assert_eq!(
            service_state(Some(1.0), Some(20_000), 20_000, Some(0.01), None),
            ObservationState::Degraded
        );
        assert_eq!(
            service_state(Some(1.0), Some(20_000), 20_000, None, Some(500.01)),
            ObservationState::Degraded
        );
        assert_eq!(
            service_state(Some(1.0), Some(20_000), 20_000, Some(0.009), Some(500.0)),
            ObservationState::Up
        );
    }

    #[test]
    fn database_unknown_does_not_degrade_all_up_services() {
        let mut service = ServiceNode::new("api", "API", "SERVICE");
        service.state = ObservationState::Up;
        let mut database = ServiceNode::new("db", "Database", "DATABASE");
        database.state = ObservationState::Unknown;
        assert_eq!(collection_state(&[service, database]), ObservationState::Up);
    }

    #[test]
    fn collection_is_unknown_without_observed_services_and_degraded_when_partial() {
        let unknown = ServiceNode::new("api", "API", "SERVICE");
        assert_eq!(
            collection_state(std::slice::from_ref(&unknown)),
            ObservationState::Unknown
        );
        let mut up = unknown;
        up.state = ObservationState::Up;
        let down = ServiceNode::new("other", "Other", "SERVICE");
        assert_eq!(collection_state(&[up, down]), ObservationState::Degraded);
    }

    #[test]
    fn error_rate_requires_measured_numerator_and_positive_traffic() {
        assert_eq!(error_rate(Some(10.0), None), None);
        assert_eq!(error_rate(Some(0.0), Some(1.0)), None);
        assert_eq!(error_rate(Some(10.0), Some(0.0)), Some(0.0));
        assert_eq!(error_rate(Some(f64::NAN), Some(1.0)), None);
        assert_eq!(error_rate(Some(1.0), Some(2.0)), None);
        assert_eq!(error_rate(Some(1.0), Some(-1.0)), None);
        assert_eq!(error_rate(Some(5.0), Some(1.0)), Some(0.2));
        assert_eq!(ratio(1.5), 1.0);
        assert_eq!(ratio(-0.5), 0.0);
    }

    #[test]
    fn max_metric_ignores_absent_values() {
        let mut first = ServiceNode::new("a", "A", "SERVICE");
        first.http_p95_milliseconds = Some(5.0);
        let second = ServiceNode::new("b", "B", "SERVICE");
        assert_eq!(
            max_metric(&[first, second], |node| node.http_p95_milliseconds),
            Some(5.0)
        );
    }

    #[test]
    fn telemetry_normalization_matches_existing_metric_units_and_topology() {
        assert_eq!(non_negative(-1.0), Some(0.0));
        assert_eq!(non_negative(f64::NAN), None);
        assert_eq!(latency_milliseconds(Some(0.5)), Some(500.0));
        assert_eq!(heap_usage_ratio(Some(150.0), Some(100.0)), Some(1.0));
        assert_eq!(heap_usage_ratio(Some(50.0), Some(0.0)), None);
        let nodes = default_service_nodes();
        assert_eq!(nodes.len(), 8);
        assert_eq!(nodes.iter().filter(|node| node.is_database()).count(), 4);
    }
}
