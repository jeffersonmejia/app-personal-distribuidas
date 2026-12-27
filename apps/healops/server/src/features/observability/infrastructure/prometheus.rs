use std::{fmt, fs, path::Path};

use serde::{Deserialize, Serialize};

const DEFAULT_PROMETHEUS_URL: &str = "http://127.0.0.1:9090";

#[derive(Clone, Debug, Eq, PartialEq)]
pub enum PrometheusConfigError {
    InvalidEndpoint,
    InvalidRange,
    InvalidTargetsConfig,
}

impl fmt::Display for PrometheusConfigError {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        match self {
            Self::InvalidEndpoint => {
                f.write_str("Prometheus endpoint must be a valid http:// or https:// base URL")
            }
            Self::InvalidRange => {
                f.write_str("Prometheus range and step must be positive and ordered")
            }
            Self::InvalidTargetsConfig => {
                f.write_str("Prometheus targets configuration is unreadable or invalid")
            }
        }
    }
}

impl std::error::Error for PrometheusConfigError {}

#[derive(Clone, Debug, Eq, PartialEq)]
pub enum PrometheusAuth {
    None,
    Bearer(String),
    Basic { username: String, password: String },
}

#[derive(Clone, Debug, Deserialize, Eq, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct PrometheusServiceTarget {
    pub id: String,
    pub name: String,
    pub job: String,
    pub application: String,
    pub kind: String,
    #[serde(default)]
    pub container_monitored: bool,
}

#[derive(Clone, Debug, Default, Deserialize, Eq, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct PromQlTemplates {
    pub service_up: Option<String>,
    pub requests_per_second: Option<String>,
    pub latency_quantile: Option<String>,
    pub process_cpu: Option<String>,
    pub system_memory: Option<String>,
    pub heap_used: Option<String>,
    pub heap_max: Option<String>,
    pub container_running: Option<String>,
    pub container_observed_at: Option<String>,
}

#[derive(Clone, Debug, Deserialize, Eq, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct PrometheusTargetsConfig {
    pub services: Vec<PrometheusServiceTarget>,
    #[serde(default)]
    pub queries: PromQlTemplates,
}

impl PrometheusTargetsConfig {
    pub fn default_demo_lab() -> Self {
        Self {
            services: vec![
                PrometheusServiceTarget {
                    id: "aiops-app".to_owned(),
                    name: "HealOps".to_owned(),
                    job: "aiops-app".to_owned(),
                    application: "aiops-app".to_owned(),
                    kind: "APPLICATION".to_owned(),
                    container_monitored: false,
                },
                PrometheusServiceTarget {
                    id: "microservices-auth".to_owned(),
                    name: "Auth".to_owned(),
                    job: "microservices-auth".to_owned(),
                    application: "microservices-auth".to_owned(),
                    kind: "SERVICE".to_owned(),
                    container_monitored: true,
                },
                PrometheusServiceTarget {
                    id: "microservices-products".to_owned(),
                    name: "Products".to_owned(),
                    job: "microservices-products".to_owned(),
                    application: "microservices-products".to_owned(),
                    kind: "SERVICE".to_owned(),
                    container_monitored: true,
                },
                PrometheusServiceTarget {
                    id: "microservices-orders".to_owned(),
                    name: "Orders".to_owned(),
                    job: "microservices-orders".to_owned(),
                    application: "microservices-orders".to_owned(),
                    kind: "SERVICE".to_owned(),
                    container_monitored: true,
                },
            ],
            queries: PromQlTemplates::default(),
        }
    }

    pub fn from_file(path: impl AsRef<Path>) -> Result<Self, PrometheusConfigError> {
        let raw =
            fs::read_to_string(path).map_err(|_| PrometheusConfigError::InvalidTargetsConfig)?;
        let parsed: Self =
            serde_json::from_str(&raw).map_err(|_| PrometheusConfigError::InvalidTargetsConfig)?;
        if parsed.services.is_empty()
            || parsed.services.iter().any(|s| {
                s.id.trim().is_empty() || s.job.trim().is_empty() || s.application.trim().is_empty()
            })
        {
            return Err(PrometheusConfigError::InvalidTargetsConfig);
        }
        Ok(parsed)
    }

    pub fn from_env_or_default() -> Result<Self, PrometheusConfigError> {
        if let Ok(path) = std::env::var("AIOPS_PROMETHEUS_TARGETS_FILE") {
            let trimmed = path.trim();
            if !trimmed.is_empty() {
                return Self::from_file(trimmed);
            }
        }
        Ok(Self::default_demo_lab())
    }

    pub fn job_selector(&self) -> String {
        let joined = self
            .services
            .iter()
            .map(|s| s.job.as_str())
            .collect::<Vec<_>>()
            .join("|");
        format!("job=~\"{joined}\"")
    }

    pub fn application_selector(&self) -> String {
        let joined = self
            .services
            .iter()
            .map(|s| s.application.as_str())
            .collect::<Vec<_>>()
            .join("|");
        format!("application=~\"{joined}\"")
    }

    pub fn container_application_selector(&self) -> String {
        let monitored: Vec<&str> = self
            .services
            .iter()
            .filter(|s| s.container_monitored)
            .map(|s| s.application.as_str())
            .collect();
        let joined = if monitored.is_empty() {
            self.services
                .iter()
                .map(|s| s.application.as_str())
                .collect::<Vec<_>>()
                .join("|")
        } else {
            monitored.join("|")
        };
        format!("application=~\"{joined}\"")
    }

    fn render_template(&self, template: &str, quantile: Option<&str>) -> String {
        let mut rendered = template
            .replace("{job_selector}", &self.job_selector())
            .replace("{application_selector}", &self.application_selector())
            .replace(
                "{container_selector}",
                &self.container_application_selector(),
            );
        if let Some(q) = quantile {
            rendered = rendered.replace("{quantile}", q);
        }
        rendered
    }
}

/// Validated Prometheus base URL with optional TLS CA certificate, auth, and dynamic targets.
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct PrometheusEndpoint {
    base_url: String,
    auth: PrometheusAuth,
    ca_cert_file: Option<String>,
    targets: PrometheusTargetsConfig,
}

impl PrometheusEndpoint {
    pub fn new(base_url: &str) -> Result<Self, PrometheusConfigError> {
        let normalized = validate_base_url(base_url)?;
        Ok(Self {
            base_url: normalized,
            auth: PrometheusAuth::None,
            ca_cert_file: None,
            targets: PrometheusTargetsConfig::default_demo_lab(),
        })
    }

    pub fn from_env() -> Result<Self, PrometheusConfigError> {
        let url = std::env::var("AIOPS_PROMETHEUS_URL")
            .ok()
            .filter(|v| !v.trim().is_empty())
            .or_else(|| {
                std::env::var("PROMETHEUS_BASE_URL")
                    .ok()
                    .filter(|v| !v.trim().is_empty())
            })
            .unwrap_or_else(|| DEFAULT_PROMETHEUS_URL.to_owned());
        let mut endpoint = Self::new(&url)?;

        if let Ok(token) = std::env::var("AIOPS_PROMETHEUS_BEARER_TOKEN")
            .or_else(|_| std::env::var("PROMETHEUS_BEARER_TOKEN"))
            && !token.trim().is_empty()
        {
            endpoint.auth = PrometheusAuth::Bearer(token.trim().to_owned());
        } else if let (Ok(username), Ok(password)) = (
            std::env::var("AIOPS_PROMETHEUS_BASIC_USER"),
            std::env::var("AIOPS_PROMETHEUS_BASIC_PASSWORD"),
        ) && !username.trim().is_empty()
        {
            endpoint.auth = PrometheusAuth::Basic {
                username: username.trim().to_owned(),
                password,
            };
        }

        if let Ok(ca) = std::env::var("AIOPS_PROMETHEUS_CA_CERT_FILE")
            && !ca.trim().is_empty()
        {
            endpoint.ca_cert_file = Some(ca.trim().to_owned());
        }

        endpoint.targets = PrometheusTargetsConfig::from_env_or_default()?;
        Ok(endpoint)
    }

    pub fn default_local() -> Self {
        Self {
            base_url: DEFAULT_PROMETHEUS_URL.to_owned(),
            auth: PrometheusAuth::None,
            ca_cert_file: None,
            targets: PrometheusTargetsConfig::default_demo_lab(),
        }
    }

    pub fn with_auth(mut self, auth: PrometheusAuth) -> Self {
        self.auth = auth;
        self
    }

    pub fn with_ca_cert_file(mut self, path: impl Into<String>) -> Self {
        self.ca_cert_file = Some(path.into());
        self
    }

    pub fn with_targets(mut self, targets: PrometheusTargetsConfig) -> Self {
        self.targets = targets;
        self
    }

    pub fn auth(&self) -> &PrometheusAuth {
        &self.auth
    }

    pub fn ca_cert_file(&self) -> Option<&str> {
        self.ca_cert_file.as_deref()
    }

    pub fn targets(&self) -> &PrometheusTargetsConfig {
        &self.targets
    }

    pub fn url_for(&self, operation: &PrometheusOperation) -> String {
        format!(
            "{}{}",
            self.base_url,
            operation.path_and_query_for(&self.targets)
        )
    }

    pub fn as_str(&self) -> &str {
        &self.base_url
    }
}

fn validate_base_url(base_url: &str) -> Result<String, PrometheusConfigError> {
    let trimmed = base_url.trim();
    let (scheme, rest) = if let Some(r) = trimmed.strip_prefix("http://") {
        ("http://", r)
    } else if let Some(r) = trimmed.strip_prefix("https://") {
        ("https://", r)
    } else {
        return Err(PrometheusConfigError::InvalidEndpoint);
    };

    if rest.is_empty()
        || rest.contains('@')
        || rest.contains('?')
        || rest.contains('#')
        || rest.chars().any(char::is_whitespace)
    {
        return Err(PrometheusConfigError::InvalidEndpoint);
    }

    let cleaned = rest.trim_end_matches('/');
    let host_port = cleaned.split('/').next().unwrap_or("");
    if host_port.is_empty() || host_port.starts_with(':') {
        return Err(PrometheusConfigError::InvalidEndpoint);
    }

    Ok(format!("{scheme}{cleaned}"))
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
    MicroservicesOrdersProductsFailureRatio,
    MicroservicesOrdersProductsCounterObservedAt,
    MicroservicesOrdersOrderCreateSuccessCount,
    MicroservicesOrdersOrderCreateFailureCount,
    MicroservicesOrdersOrderCreateSuccessObservedAt,
    MicroservicesOrdersOrderCreateFailureObservedAt,
    ContainerRunningByApplication,
    ContainerObservedAtByApplication,
    StorageUsageRatio,
    UnifiedAppJvmHeapRatio,
}

impl InstantMetric {
    pub fn expression(self) -> String {
        self.expression_for(&PrometheusTargetsConfig::default_demo_lab())
    }

    pub fn expression_for(self, targets: &PrometheusTargetsConfig) -> String {
        let job_selector = targets.job_selector();
        let app_selector = targets.application_selector();
        let container_selector = targets.container_application_selector();

        match self {
            Self::ServiceUpByJob => targets
                .queries
                .service_up
                .as_deref()
                .map(|t| targets.render_template(t, None))
                .unwrap_or_else(|| format!("up{{{job_selector}}}")),
            Self::ServiceScrapeTimestampByJob => format!("timestamp(up{{{job_selector}}})"),
            Self::RequestsPerSecondByApplication => targets
                .queries
                .requests_per_second
                .as_deref()
                .map(|t| targets.render_template(t, None))
                .unwrap_or_else(|| {
                    format!(
                        "sum by (application) (rate(http_server_requests_seconds_count{{{app_selector}}}[1m]))"
                    )
                }),
            Self::ServerErrorsPerSecondByApplication => {
                let measured = format!(
                    "sum by (application) (rate(aiops_model_http_requests_total{{{app_selector},outcome=\"server_error\"}}[1m]))"
                );
                let actuator_fallback = format!(
                    "sum by (application) (rate(http_server_requests_seconds_count{{{app_selector},status=~\"5..\"}}[1m]))"
                );
                format!("{measured} or on (application) {actuator_fallback}")
            }
            Self::LatencyByApplication(quantile) => targets
                .queries
                .latency_quantile
                .as_deref()
                .map(|t| targets.render_template(t, Some(quantile.value())))
                .unwrap_or_else(|| {
                    format!(
                        "histogram_quantile({}, sum by (application,le) (rate(http_server_requests_seconds_bucket{{{app_selector}}}[5m])))",
                        quantile.value()
                    )
                }),
            Self::ProcessCpuByApplication => targets
                .queries
                .process_cpu
                .as_deref()
                .map(|t| targets.render_template(t, None))
                .unwrap_or_else(|| format!("process_cpu_usage{{{app_selector}}}")),
            Self::SystemMemoryRatioByApplication => targets
                .queries
                .system_memory
                .as_deref()
                .map(|t| targets.render_template(t, None))
                .unwrap_or_else(|| format!("system_memory_usage_ratio{{{app_selector}}}")),
            Self::HeapUsedBytesByApplication => targets
                .queries
                .heap_used
                .as_deref()
                .map(|t| targets.render_template(t, None))
                .unwrap_or_else(|| format!("aiops_jvm_heap_used_bytes{{{app_selector}}}")),
            Self::HeapMaxBytesByApplication => targets
                .queries
                .heap_max
                .as_deref()
                .map(|t| targets.render_template(t, None))
                .unwrap_or_else(|| format!("aiops_jvm_heap_max_bytes{{{app_selector}}}")),
            Self::DatabasePoolActiveByApplication => database_pool_expression(
                &app_selector,
                "db_pool_connections_active",
                "hikaricp_connections_active",
                "rust",
                false,
            ),
            Self::DatabasePoolMaximumByApplication => database_pool_expression(
                &app_selector,
                "db_pool_connections_max",
                "hikaricp_connections_max",
                "rust",
                false,
            ),
            Self::DatabasePoolActiveObservedAtByApplication => database_pool_expression(
                &app_selector,
                "db_pool_connections_active",
                "hikaricp_connections_active",
                "rust",
                true,
            ),
            Self::DatabasePoolMaximumObservedAtByApplication => database_pool_expression(
                &app_selector,
                "db_pool_connections_max",
                "hikaricp_connections_max",
                "rust",
                true,
            ),
            Self::MicroservicesOrdersProductsFailureRatio => {
                microservices_orders_products_failure_ratio_expression()
            }
            Self::MicroservicesOrdersProductsCounterObservedAt => {
                "min by (application,dependency) (timestamp(aiops_dependency_requests_total{application=\"microservices-orders\",dependency=\"microservices-products\"}))".to_owned()
            }
            Self::MicroservicesOrdersOrderCreateSuccessCount => {
                "sum(aiops_business_operations_total{application=\"microservices-orders\",operation=\"order_create\",outcome=\"success\"})".to_owned()
            }
            Self::MicroservicesOrdersOrderCreateFailureCount => {
                "sum(aiops_business_operations_total{application=\"microservices-orders\",operation=\"order_create\",outcome=\"failure\"})".to_owned()
            }
            Self::MicroservicesOrdersOrderCreateSuccessObservedAt => {
                "min(timestamp(aiops_business_operations_total{application=\"microservices-orders\",operation=\"order_create\",outcome=\"success\"}))".to_owned()
            }
            Self::MicroservicesOrdersOrderCreateFailureObservedAt => {
                "min(timestamp(aiops_business_operations_total{application=\"microservices-orders\",operation=\"order_create\",outcome=\"failure\"}))".to_owned()
            }
            Self::ContainerRunningByApplication => targets
                .queries
                .container_running
                .as_deref()
                .map(|t| targets.render_template(t, None))
                .unwrap_or_else(|| format!("aiops_container_running{{{container_selector}}}")),
            Self::ContainerObservedAtByApplication => targets
                .queries
                .container_observed_at
                .as_deref()
                .map(|t| targets.render_template(t, None))
                .unwrap_or_else(|| {
                    format!("aiops_container_observed_at_seconds{{{container_selector}}}")
                }),
            Self::StorageUsageRatio => {
                "sum(disk_total_bytes - disk_free_bytes) / sum(disk_total_bytes)".to_owned()
            }
            Self::UnifiedAppJvmHeapRatio => {
                "sum(jvm_memory_used_bytes{area=\"heap\",job=~\"microservices-.*\"}) / sum(jvm_memory_max_bytes{area=\"heap\",job=~\"microservices-.*\"})".to_owned()
            }
        }
    }

    pub const fn label_name(self) -> &'static str {
        match self {
            Self::ServiceUpByJob | Self::ServiceScrapeTimestampByJob => "job",
            _ => "application",
        }
    }
}

fn microservices_orders_products_failure_ratio_expression() -> String {
    const LABELS: &str =
        "application=\"microservices-orders\",dependency=\"microservices-products\"";
    let failure_rate = format!(
        "sum by (application,dependency) (rate(aiops_dependency_requests_total{{{LABELS},outcome=\"failure\"}}[30s]))"
    );
    let total_rate = format!(
        "sum by (application,dependency) (rate(aiops_dependency_requests_total{{{LABELS}}}[30s]))"
    );
    format!(
        "({failure_rate} / on (application,dependency) {total_rate}) and on (application,dependency) ({total_rate} > 0)"
    )
}

fn database_pool_expression(
    app_selector: &str,
    rust_metric: &str,
    hikari_metric: &str,
    rust_source: &str,
    timestamp: bool,
) -> String {
    let aggregate = |metric: &str| {
        if timestamp {
            format!("min by (application) (timestamp({metric}{{{app_selector}}}))")
        } else {
            format!("sum by (application) ({metric}{{{app_selector}}})")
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
        self.expression_for(&PrometheusTargetsConfig::default_demo_lab())
    }

    pub fn expression_for(self, targets: &PrometheusTargetsConfig) -> String {
        let app_selector = targets.application_selector();
        match self {
            Self::RequestsPerSecondByApplication => {
                InstantMetric::RequestsPerSecondByApplication.expression_for(targets)
            }
            Self::ServerErrorRate => {
                let total =
                    format!("sum(rate(http_server_requests_seconds_count{{{app_selector}}}[1m]))");
                let errors = format!(
                    "sum(rate(http_server_requests_seconds_count{{{app_selector},status=~\"5..\"}}[1m]))"
                );
                format!("({errors} / {total}) and on() ({total} > 0)")
            }
            Self::Latency(quantile) => {
                InstantMetric::LatencyByApplication(quantile).expression_for(targets)
            }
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
        self.path_and_query_for(&PrometheusTargetsConfig::default_demo_lab())
    }

    pub fn path_and_query_for(self, targets: &PrometheusTargetsConfig) -> String {
        match self {
            Self::Instant(metric, evaluated_at) => {
                format!(
                    "/api/v1/query?query={}&time={evaluated_at}",
                    percent_encode(&metric.expression_for(targets)),
                )
            }
            Self::Range(metric, window) => format!(
                "/api/v1/query_range?query={}&start={}&end={}&step={}s",
                percent_encode(&metric.expression_for(targets)),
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
        InstantMetric, LatencyQuantile, PromQlTemplates, PrometheusAuth, PrometheusConfigError,
        PrometheusEndpoint, PrometheusOperation, PrometheusServiceTarget, PrometheusTargetsConfig,
        RangeMetric, RangeWindow,
    };

    #[test]
    fn accepts_configurable_http_and_https_prometheus_endpoints() {
        assert_eq!(
            PrometheusEndpoint::new("http://127.0.0.1:9090")
                .unwrap()
                .as_str(),
            "http://127.0.0.1:9090"
        );
        assert_eq!(
            PrometheusEndpoint::new("https://prom.internal:9443/prom/")
                .unwrap()
                .as_str(),
            "https://prom.internal:9443/prom"
        );
        for endpoint in [
            "ftp://127.0.0.1:9090",
            "http://",
            "http://:9090",
            "http://user:pass@127.0.0.1:9090",
            "http://127.0.0.1:9090/?target=internal",
            "http://127.0.0.1:9090#fragment",
        ] {
            assert_eq!(
                PrometheusEndpoint::new(endpoint),
                Err(PrometheusConfigError::InvalidEndpoint),
                "endpoint should be rejected: {endpoint}"
            );
        }
    }

    #[test]
    fn supports_bearer_and_basic_auth_and_custom_targets_config() {
        let targets = PrometheusTargetsConfig {
            services: vec![
                PrometheusServiceTarget {
                    id: "billing-api".to_owned(),
                    name: "Billing".to_owned(),
                    job: "billing-job".to_owned(),
                    application: "billing-api".to_owned(),
                    kind: "SERVICE".to_owned(),
                    container_monitored: true,
                },
                PrometheusServiceTarget {
                    id: "checkout-api".to_owned(),
                    name: "Checkout".to_owned(),
                    job: "checkout-job".to_owned(),
                    application: "checkout-api".to_owned(),
                    kind: "SERVICE".to_owned(),
                    container_monitored: true,
                },
            ],
            queries: PromQlTemplates {
                service_up: Some("up{{job_selector}}".to_owned()),
                ..PromQlTemplates::default()
            },
        };

        let endpoint = PrometheusEndpoint::new("https://metrics.example.com")
            .unwrap()
            .with_auth(PrometheusAuth::Bearer("secret-token".to_owned()))
            .with_targets(targets.clone());

        assert_eq!(
            endpoint.auth(),
            &PrometheusAuth::Bearer("secret-token".to_owned())
        );
        assert_eq!(
            InstantMetric::ServiceUpByJob.expression_for(&targets),
            "up{job=~\"billing-job|checkout-job\"}"
        );
        assert_eq!(
            InstantMetric::ProcessCpuByApplication.expression_for(&targets),
            "process_cpu_usage{application=~\"billing-api|checkout-api\"}"
        );
    }

    #[test]
    fn loads_example_targets_config_file() {
        let path = concat!(
            env!("CARGO_MANIFEST_DIR"),
            "/config/prometheus-targets.example.json"
        );
        let loaded = PrometheusTargetsConfig::from_file(path).expect("example config should load");
        assert_eq!(loaded.services.len(), 4);
        assert!(loaded.job_selector().contains("microservices-auth"));
    }

    #[test]
    fn instant_queries_match_the_existing_telemetry_contract() {
        assert_eq!(
            InstantMetric::ServiceUpByJob.expression(),
            "up{job=~\"aiops-app|microservices-auth|microservices-products|microservices-orders\"}"
        );
        assert_eq!(
            InstantMetric::LatencyByApplication(LatencyQuantile::P95).label_name(),
            "application"
        );
        assert!(
            InstantMetric::HeapUsedBytesByApplication
                .expression()
                .contains("aiops_jvm_heap_used_bytes")
        );
        assert_eq!(
            InstantMetric::ContainerRunningByApplication.expression(),
            "aiops_container_running{application=~\"microservices-auth|microservices-products|microservices-orders\"}"
        );
        assert_eq!(
            InstantMetric::ContainerObservedAtByApplication.expression(),
            "aiops_container_observed_at_seconds{application=~\"microservices-auth|microservices-products|microservices-orders\"}"
        );
    }

    #[test]
    fn server_error_query_prefers_measured_counters_and_falls_back_to_actuator() {
        let query = InstantMetric::ServerErrorsPerSecondByApplication.expression();
        assert!(query.contains(
            "sum by (application) (rate(aiops_model_http_requests_total{application=~\"aiops-app|microservices-auth|microservices-products|microservices-orders\",outcome=\"server_error\"}[1m]))"
        ));
        assert!(query.contains("or on (application)"));
        assert!(query.contains(
            "sum by (application) (rate(http_server_requests_seconds_count{application=~\"aiops-app|microservices-auth|microservices-products|microservices-orders\",status=~\"5..\"}[1m]))"
        ));
        assert!(!query.contains("vector(0)"));
        assert!(!query.contains("clamp_min"));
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
    fn dependency_ratio_keeps_missing_and_zero_traffic_unknown() {
        let query = InstantMetric::MicroservicesOrdersProductsFailureRatio.expression();
        assert!(query.contains("outcome=\"failure\""));
        assert!(query.contains("[30s]"));
        assert!(query.contains("> 0"));
        assert!(!query.contains("vector(0)"));
        assert!(!query.contains("clamp_min"));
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
