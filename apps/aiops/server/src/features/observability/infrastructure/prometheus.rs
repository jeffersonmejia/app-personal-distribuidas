use std::fmt;

const DEFAULT_PROMETHEUS_URL: &str = "http://127.0.0.1:9090";
const APPLICATION_SELECTOR: &str =
    "application=~\"aiops-app|laboratory-auth|laboratory-products|laboratory-orders\"";
const JOB_SELECTOR: &str =
    "job=~\"aiops-app|laboratory-auth|laboratory-products|laboratory-orders\"";

#[derive(Clone, Debug, Eq, PartialEq)]
pub enum PrometheusConfigError {
    EndpointNotAllowlisted,
    InvalidRange,
}

impl fmt::Display for PrometheusConfigError {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        match self {
            Self::EndpointNotAllowlisted => {
                f.write_str("Prometheus endpoint must be local at 127.0.0.1:9090")
            }
            Self::InvalidRange => {
                f.write_str("Prometheus range and step must be positive and ordered")
            }
        }
    }
}

impl std::error::Error for PrometheusConfigError {}

/// Validated local Prometheus base URL. It deliberately accepts no arbitrary host or path.
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct PrometheusEndpoint(String);

impl PrometheusEndpoint {
    pub fn new(base_url: &str) -> Result<Self, PrometheusConfigError> {
        let authority = base_url
            .strip_prefix("http://")
            .ok_or(PrometheusConfigError::EndpointNotAllowlisted)?;
        let authority = authority.strip_suffix('/').unwrap_or(authority);
        if authority != "127.0.0.1:9090" {
            return Err(PrometheusConfigError::EndpointNotAllowlisted);
        }
        Ok(Self(DEFAULT_PROMETHEUS_URL.to_owned()))
    }

    pub fn default_local() -> Self {
        Self(DEFAULT_PROMETHEUS_URL.to_owned())
    }

    pub fn url_for(&self, operation: &PrometheusOperation) -> String {
        format!("{}{}", self.0, operation.path_and_query())
    }

    pub fn as_str(&self) -> &str {
        &self.0
    }
}

#[derive(Clone, Copy, Debug, Eq, PartialEq)]
pub enum LatencyQuantile {
    P50,
    P95,
    P99,
}

impl LatencyQuantile {
    const fn value(self) -> &'static str {
        match self {
            Self::P50 => "0.50",
            Self::P95 => "0.95",
            Self::P99 => "0.99",
        }
    }
}

#[derive(Clone, Copy, Debug, Eq, PartialEq)]
pub enum InstantMetric {
    ServiceUpByJob,
    ServiceScrapeTimestampByJob,
    RequestsPerSecondByApplication,
    ServerErrorsPerSecondByApplication,
    LatencyByApplication(LatencyQuantile),
    ProcessCpuByApplication,
    SystemMemoryRatioByApplication,
    HeapUsedBytesByApplication,
    HeapMaxBytesByApplication,
    DatabasePoolActiveByApplication,
    DatabasePoolMaximumByApplication,
    DatabasePoolActiveObservedAtByApplication,
    DatabasePoolMaximumObservedAtByApplication,
}

impl InstantMetric {
    pub fn expression(self) -> String {
        match self {
            Self::ServiceUpByJob => format!("up{{{JOB_SELECTOR}}}"),
            Self::ServiceScrapeTimestampByJob => format!("timestamp(up{{{JOB_SELECTOR}}})"),
            Self::RequestsPerSecondByApplication => format!(
                "sum by (application) (rate(http_server_requests_seconds_count{{{APPLICATION_SELECTOR}}}[1m]))"
            ),
            Self::ServerErrorsPerSecondByApplication => format!(
                "sum by (application) (rate(http_server_requests_seconds_count{{{APPLICATION_SELECTOR},status=~\"5..\"}}[1m]))"
            ),
            Self::LatencyByApplication(quantile) => format!(
                "histogram_quantile({}, sum by (application,le) (rate(http_server_requests_seconds_bucket{{{APPLICATION_SELECTOR}}}[5m])))",
                quantile.value()
            ),
            Self::ProcessCpuByApplication => {
                format!("process_cpu_usage{{{APPLICATION_SELECTOR}}}")
            }
            Self::SystemMemoryRatioByApplication => {
                format!("system_memory_usage_ratio{{{APPLICATION_SELECTOR}}}")
            }
            Self::HeapUsedBytesByApplication => format!(
                "sum by (application) (jvm_memory_used_bytes{{{APPLICATION_SELECTOR},area=\"heap\"}})"
            ),
            Self::HeapMaxBytesByApplication => format!(
                "sum by (application) (jvm_memory_max_bytes{{{APPLICATION_SELECTOR},area=\"heap\"}})"
            ),
            Self::DatabasePoolActiveByApplication => database_pool_expression(
                "db_pool_connections_active",
                "hikaricp_connections_active",
                "rust",
                false,
            ),
            Self::DatabasePoolMaximumByApplication => database_pool_expression(
                "db_pool_connections_max",
                "hikaricp_connections_max",
                "rust",
                false,
            ),
            Self::DatabasePoolActiveObservedAtByApplication => database_pool_expression(
                "db_pool_connections_active",
                "hikaricp_connections_active",
                "rust",
                true,
            ),
            Self::DatabasePoolMaximumObservedAtByApplication => database_pool_expression(
                "db_pool_connections_max",
                "hikaricp_connections_max",
                "rust",
                true,
            ),
        }
    }

    pub const fn label_name(self) -> &'static str {
        match self {
            Self::ServiceUpByJob | Self::ServiceScrapeTimestampByJob => "job",
            _ => "application",
        }
    }
}

fn database_pool_expression(
    rust_metric: &str,
    hikari_metric: &str,
    rust_source: &str,
    timestamp: bool,
) -> String {
    let aggregate = |metric: &str| {
        if timestamp {
            format!("min by (application) (timestamp({metric}{{{APPLICATION_SELECTOR}}}))")
        } else {
            format!("sum by (application) ({metric}{{{APPLICATION_SELECTOR}}})")
        }
    };
    let rust = format!(
        "label_replace({}, \"pool_source\", \"{rust_source}\", \"application\", \".+\")",
        aggregate(rust_metric)
    );
    let hikari = format!(
        "label_replace({}, \"pool_source\", \"hikari\", \"application\", \".+\")",
        aggregate(hikari_metric)
    );
    format!("{rust} or on (application) {hikari}")
}

#[derive(Clone, Copy, Debug, Eq, PartialEq)]
pub enum RangeMetric {
    RequestsPerSecondByApplication,
    ServerErrorRate,
    Latency(LatencyQuantile),
}

impl RangeMetric {
    pub fn expression(self) -> String {
        match self {
            Self::RequestsPerSecondByApplication => {
                InstantMetric::RequestsPerSecondByApplication.expression()
            }
            Self::ServerErrorRate => {
                let total = format!(
                    "sum(rate(http_server_requests_seconds_count{{{APPLICATION_SELECTOR}}}[1m]))"
                );
                let errors = format!(
                    "sum(rate(http_server_requests_seconds_count{{{APPLICATION_SELECTOR},status=~\"5..\"}}[1m]))"
                );
                format!(
                    "(({errors} or vector(0)) / clamp_min({total}, 1e-9)) and on() ({total} > 0)"
                )
            }
            Self::Latency(quantile) => InstantMetric::LatencyByApplication(quantile).expression(),
        }
    }

    pub const fn aggregation(self) -> RangeAggregation {
        match self {
            Self::RequestsPerSecondByApplication | Self::ServerErrorRate => RangeAggregation::Sum,
            Self::Latency(_) => RangeAggregation::Max,
        }
    }
}

#[derive(Clone, Copy, Debug, Eq, PartialEq)]
pub enum RangeAggregation {
    Sum,
    Max,
    Mean,
}

#[derive(Clone, Copy, Debug, Eq, PartialEq)]
pub struct RangeWindow {
    pub start_unix_seconds: i64,
    pub end_unix_seconds: i64,
    pub step_seconds: u64,
}

impl RangeWindow {
    pub fn new(
        start_unix_seconds: i64,
        end_unix_seconds: i64,
        step_seconds: u64,
    ) -> Result<Self, PrometheusConfigError> {
        if start_unix_seconds < 0 || end_unix_seconds <= start_unix_seconds || step_seconds == 0 {
            return Err(PrometheusConfigError::InvalidRange);
        }
        Ok(Self {
            start_unix_seconds,
            end_unix_seconds,
            step_seconds,
        })
    }
}

#[derive(Clone, Copy, Debug, Eq, PartialEq)]
pub enum PrometheusOperation {
    Instant(InstantMetric, i64),
    Range(RangeMetric, RangeWindow),
}

impl PrometheusOperation {
    pub fn path_and_query(self) -> String {
        match self {
            Self::Instant(metric, evaluated_at) => {
                format!(
                    "/api/v1/query?query={}&time={evaluated_at}",
                    percent_encode(&metric.expression()),
                )
            }
            Self::Range(metric, window) => format!(
                "/api/v1/query_range?query={}&start={}&end={}&step={}s",
                percent_encode(&metric.expression()),
                window.start_unix_seconds,
                window.end_unix_seconds,
                window.step_seconds
            ),
        }
    }
}

fn percent_encode(value: &str) -> String {
    let mut encoded = String::with_capacity(value.len());
    for byte in value.bytes() {
        if byte.is_ascii_alphanumeric() || matches!(byte, b'-' | b'_' | b'.' | b'~') {
            encoded.push(char::from(byte));
        } else {
            use fmt::Write as _;
            let _ = write!(encoded, "%{byte:02X}");
        }
    }
    encoded
}

#[cfg(test)]
mod tests {
    use super::{
        InstantMetric, LatencyQuantile, PrometheusConfigError, PrometheusEndpoint,
        PrometheusOperation, RangeMetric, RangeWindow,
    };

    #[test]
    fn only_accepts_the_existing_local_prometheus_allowlist() {
        assert_eq!(
            PrometheusEndpoint::new("http://127.0.0.1:9090")
                .unwrap()
                .as_str(),
            "http://127.0.0.1:9090"
        );
        assert!(PrometheusEndpoint::new("http://127.0.0.1:9090/").is_ok());
        for endpoint in [
            "https://127.0.0.1:9090",
            "http://localhost:9090",
            "http://127.0.0.2:9090",
            "http://127.0.0.1:8080",
            "http://user@127.0.0.1:9090",
            "http://127.0.0.1:9090/api",
            "http://127.0.0.1:9090/?target=internal",
            "http://127.0.0.1:9090#fragment",
        ] {
            assert_eq!(
                PrometheusEndpoint::new(endpoint),
                Err(PrometheusConfigError::EndpointNotAllowlisted),
                "endpoint should be rejected: {endpoint}"
            );
        }
    }

    #[test]
    fn instant_queries_match_the_existing_telemetry_contract() {
        assert_eq!(
            InstantMetric::ServiceUpByJob.expression(),
            "up{job=~\"aiops-app|laboratory-auth|laboratory-products|laboratory-orders\"}"
        );
        assert_eq!(
            InstantMetric::LatencyByApplication(LatencyQuantile::P95).label_name(),
            "application"
        );
        assert!(
            InstantMetric::HeapUsedBytesByApplication
                .expression()
                .contains("area=\"heap\"")
        );
    }

    #[test]
    fn database_pool_queries_keep_sources_separate_and_preserve_source_labels() {
        let active = InstantMetric::DatabasePoolActiveByApplication.expression();
        assert!(active.contains("db_pool_connections_active"));
        assert!(active.contains("hikaricp_connections_active"));
        assert!(active.contains("\"pool_source\", \"rust\""));
        assert!(active.contains("\"pool_source\", \"hikari\""));
        assert!(active.contains("or on (application)"));
        assert!(active.contains("sum by (application) (db_pool_connections_active"));
        assert!(active.contains("sum by (application) (hikaricp_connections_active"));
        assert!(!active.contains("db_pool_connections_active + hikaricp_connections_active"));
        let observed_at = InstantMetric::DatabasePoolMaximumObservedAtByApplication.expression();
        assert!(observed_at.contains("timestamp(db_pool_connections_max"));
        assert!(observed_at.contains("timestamp(hikaricp_connections_max"));
        assert_eq!(
            InstantMetric::DatabasePoolActiveObservedAtByApplication.label_name(),
            "application"
        );
    }

    #[test]
    fn range_queries_keep_existing_paths_aggregations_and_parameter_encoding() {
        let window = RangeWindow::new(1_700_000_000, 1_700_001_800, 3).unwrap();
        let operation =
            PrometheusOperation::Range(RangeMetric::Latency(LatencyQuantile::P99), window);
        let path = operation.path_and_query();
        assert!(path.starts_with("/api/v1/query_range?query=histogram_quantile%280.99"));
        assert!(path.contains("&start=1700000000&end=1700001800&step=3s"));
        assert_eq!(
            RangeMetric::Latency(LatencyQuantile::P99).aggregation(),
            super::RangeAggregation::Max
        );
        assert_eq!(
            PrometheusEndpoint::default_local().url_for(&operation),
            format!("http://127.0.0.1:9090{path}")
        );
    }

    #[test]
    fn rejects_non_positive_or_reversed_ranges() {
        assert_eq!(
            RangeWindow::new(10, 10, 1),
            Err(PrometheusConfigError::InvalidRange)
        );
        assert_eq!(
            RangeWindow::new(11, 10, 1),
            Err(PrometheusConfigError::InvalidRange)
        );
        assert_eq!(
            RangeWindow::new(10, 11, 0),
            Err(PrometheusConfigError::InvalidRange)
        );
    }
}
