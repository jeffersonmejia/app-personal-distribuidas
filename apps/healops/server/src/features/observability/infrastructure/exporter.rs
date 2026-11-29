use std::{
    fs,
    path::Path,
    sync::Arc,
    time::{Duration, Instant},
};

use axum::{
    Router,
    extract::{Request, State},
    http::{HeaderValue, Method, StatusCode, header},
    middleware::Next,
    response::{IntoResponse, Response},
    routing::get,
};
use prometheus::{
    CounterVec, Encoder, GaugeVec, HistogramOpts, HistogramVec, Opts, Registry, TextEncoder,
};
use sysinfo::{CpuRefreshKind, Pid, ProcessRefreshKind, ProcessesToUpdate, System};

const APPLICATION_LABEL: &str = "aiops-app";
const ORDERS_SERVICE_LABEL: &str = "microservices-orders";
const HTTP_LATENCY_BUCKETS_SECONDS: &[f64] = &[
    0.005, 0.01, 0.025, 0.05, 0.1, 0.25, 0.5, 1.0, 2.5, 5.0, 10.0,
];

#[derive(Clone)]
pub struct PrometheusMetrics {
    registry: Registry,
    request_duration_seconds: HistogramVec,
    model_http_requests: CounterVec,
    process_cpu_usage: GaugeVec,
    system_memory_total_bytes: GaugeVec,
    system_memory_used_bytes: GaugeVec,
    system_memory_usage_ratio: GaugeVec,
    system_memory_cgroup_limited: GaugeVec,
    database_pool_connections_active: GaugeVec,
    database_pool_connections_idle: GaugeVec,
    database_pool_connections_waiting: GaugeVec,
    database_pool_connections_max: GaugeVec,
    development_inference_available: GaugeVec,
    development_inference_window_end_seconds: GaugeVec,
    development_prediction_probability_60s: GaugeVec,
    development_inference_eligible_for_decision: GaugeVec,
}

impl PrometheusMetrics {
    pub fn new() -> Result<Self, prometheus::Error> {
        let registry = Registry::new();

        let mut request_options = HistogramOpts::new(
            "http_server_requests_seconds",
            "HTTP request duration in seconds, grouped by bounded method and status labels.",
        );
        request_options.buckets = HTTP_LATENCY_BUCKETS_SECONDS.to_vec();
        let request_duration_seconds =
            HistogramVec::new(request_options, &["application", "method", "status"])?;
        registry.register(Box::new(request_duration_seconds.clone()))?;

        let model_http_requests = CounterVec::new(
            Opts::new(
                "aiops_model_http_requests_total",
                "Measured AIOps HTTP requests grouped into server errors (5xx) and non-5xx responses.",
            ),
            &["application", "outcome"],
        )?;
        registry.register(Box::new(model_http_requests.clone()))?;
        model_http_requests.with_label_values(&[APPLICATION_LABEL, "non_5xx"]);
        model_http_requests.with_label_values(&[APPLICATION_LABEL, "server_error"]);

        let process_cpu_usage = GaugeVec::new(
            Opts::new(
                "process_cpu_usage",
                "Fraction of total host CPU capacity consumed by the AIOps process.",
            ),
            &["application"],
        )?;
        registry.register(Box::new(process_cpu_usage.clone()))?;

        let system_memory_total_bytes = system_memory_gauge(
            "system_memory_total_bytes",
            "Total memory available to the AIOps service in bytes, respecting a finite cgroup limit.",
        )?;
        registry.register(Box::new(system_memory_total_bytes.clone()))?;

        let system_memory_used_bytes = system_memory_gauge(
            "system_memory_used_bytes",
            "Memory used by the AIOps service environment in bytes.",
        )?;
        registry.register(Box::new(system_memory_used_bytes.clone()))?;

        let system_memory_usage_ratio = GaugeVec::new(
            Opts::new(
                "system_memory_usage_ratio",
                "Fraction of memory available to the AIOps service currently used.",
            ),
            &["application"],
        )?;
        registry.register(Box::new(system_memory_usage_ratio.clone()))?;

        let system_memory_cgroup_limited = GaugeVec::new(
            Opts::new(
                "system_memory_cgroup_limited",
                "Whether memory metrics use a finite cgroup v2 limit (1) or host memory (0).",
            ),
            &["application"],
        )?;
        registry.register(Box::new(system_memory_cgroup_limited.clone()))?;

        let database_pool_connections_active = pool_gauge(
            "db_pool_connections_active",
            "PostgreSQL connections currently checked out from the AIOps pool.",
        )?;
        registry.register(Box::new(database_pool_connections_active.clone()))?;

        let database_pool_connections_idle = pool_gauge(
            "db_pool_connections_idle",
            "PostgreSQL connections currently available in the AIOps pool.",
        )?;
        registry.register(Box::new(database_pool_connections_idle.clone()))?;

        let database_pool_connections_waiting = pool_gauge(
            "db_pool_connections_waiting",
            "Requests currently waiting for a PostgreSQL connection from the AIOps pool.",
        )?;
        registry.register(Box::new(database_pool_connections_waiting.clone()))?;

        let database_pool_connections_max = pool_gauge(
            "db_pool_connections_max",
            "Configured maximum number of PostgreSQL connections in the AIOps pool.",
        )?;
        registry.register(Box::new(database_pool_connections_max.clone()))?;

        let development_inference_available = GaugeVec::new(
            Opts::new(
                "aiops_development_inference_available",
                "Whether a development-only ONNX inference sample is currently available; it is not validated for operational use.",
            ),
            &["application", "service"],
        )?;
        registry.register(Box::new(development_inference_available.clone()))?;

        let development_inference_window_end_seconds = GaugeVec::new(
            Opts::new(
                "aiops_development_inference_window_end_seconds",
                "Unix timestamp in seconds for the end of the development-only inference window; not accepted for recovery decisions.",
            ),
            &["application", "service"],
        )?;
        registry.register(Box::new(development_inference_window_end_seconds.clone()))?;

        let development_prediction_probability_60s = GaugeVec::new(
            Opts::new(
                "aiops_development_prediction_probability_60s",
                "Development-only ONNX prediction probability for the next 60 seconds; not validated or accepted for operational actions.",
            ),
            &["application", "service"],
        )?;
        registry.register(Box::new(development_prediction_probability_60s.clone()))?;

        let development_inference_eligible_for_decision = GaugeVec::new(
            Opts::new(
                "aiops_development_inference_eligible_for_decision",
                "Always zero: development-only inference is never eligible for operational decisions or recovery actions.",
            ),
            &["application", "service"],
        )?;
        registry.register(Box::new(
            development_inference_eligible_for_decision.clone(),
        ))?;

        Ok(Self {
            registry,
            request_duration_seconds,
            model_http_requests,
            process_cpu_usage,
            system_memory_total_bytes,
            system_memory_used_bytes,
            system_memory_usage_ratio,
            system_memory_cgroup_limited,
            database_pool_connections_active,
            database_pool_connections_idle,
            database_pool_connections_waiting,
            database_pool_connections_max,
            development_inference_available,
            development_inference_window_end_seconds,
            development_prediction_probability_60s,
            development_inference_eligible_for_decision,
        })
    }

    pub fn start_database_pool_metrics(self: &Arc<Self>, pool: deadpool_postgres::Pool) {
        let metrics = Arc::clone(self);
        tokio::spawn(async move {
            let mut interval = tokio::time::interval(Duration::from_secs(1));
            interval.set_missed_tick_behavior(tokio::time::MissedTickBehavior::Skip);
            loop {
                interval.tick().await;
                let status = pool.status();
                let labels = [APPLICATION_LABEL];
                metrics
                    .database_pool_connections_active
                    .with_label_values(&labels)
                    .set(status.size.saturating_sub(status.available) as f64);
                metrics
                    .database_pool_connections_idle
                    .with_label_values(&labels)
                    .set(status.available as f64);
                metrics
                    .database_pool_connections_waiting
                    .with_label_values(&labels)
                    .set(status.waiting as f64);
                metrics
                    .database_pool_connections_max
                    .with_label_values(&labels)
                    .set(status.max_size as f64);
            }
        });
    }

    pub fn observe_request(&self, method: &Method, status: StatusCode, elapsed: Duration) {
        let outcome = if status.is_server_error() {
            "server_error"
        } else {
            "non_5xx"
        };
        let method = bounded_method_label(method);
        let status = status.as_u16().to_string();
        self.request_duration_seconds
            .with_label_values(&[APPLICATION_LABEL, method, &status])
            .observe(elapsed.as_secs_f64());
        self.model_http_requests
            .with_label_values(&[APPLICATION_LABEL, outcome])
            .inc();
    }

    /// Records a development-only model result. These gauges never grant
    /// eligibility for an operational decision or recovery action.
    pub fn record_development_inference(&self, inference: Option<(i64, f64)>) {
        let labels = [APPLICATION_LABEL, ORDERS_SERVICE_LABEL];
        match inference.filter(|(window_end_seconds, probability)| {
            *window_end_seconds > 0 && probability.is_finite() && (0.0..=1.0).contains(probability)
        }) {
            Some((window_end_seconds, probability)) => {
                self.development_inference_available
                    .with_label_values(&labels)
                    .set(1.0);
                self.development_inference_window_end_seconds
                    .with_label_values(&labels)
                    .set(window_end_seconds as f64);
                self.development_prediction_probability_60s
                    .with_label_values(&labels)
                    .set(probability);
                self.development_inference_eligible_for_decision
                    .with_label_values(&labels)
                    .set(0.0);
            }
            None => {
                self.development_inference_available
                    .with_label_values(&labels)
                    .set(0.0);
                let _ = self
                    .development_inference_window_end_seconds
                    .remove_label_values(&labels);
                let _ = self
                    .development_prediction_probability_60s
                    .remove_label_values(&labels);
                self.development_inference_eligible_for_decision
                    .with_label_values(&labels)
                    .set(0.0);
            }
        }
    }

    pub fn encode(&self) -> Result<Vec<u8>, prometheus::Error> {
        let mut encoded = Vec::new();
        TextEncoder::new().encode(&self.registry.gather(), &mut encoded)?;
        Ok(encoded)
    }

    pub fn start_system_metrics(self: &Arc<Self>) {
        let metrics = Arc::clone(self);
        tokio::spawn(async move {
            let pid = Pid::from_u32(std::process::id());
            let mut system = System::new();
            system.refresh_cpu_list(CpuRefreshKind::nothing());
            let mut has_cpu_baseline = false;

            loop {
                system.refresh_memory();
                system.refresh_processes_specifics(
                    ProcessesToUpdate::Some(&[pid]),
                    true,
                    ProcessRefreshKind::nothing().with_cpu().with_memory(),
                );

                if let Some(process) = system.process(pid) {
                    if has_cpu_baseline && !system.cpus().is_empty() {
                        let logical_cpus = system.cpus().len() as f64;
                        let cpu_ratio =
                            (f64::from(process.cpu_usage()) / 100.0 / logical_cpus).clamp(0.0, 1.0);
                        metrics
                            .process_cpu_usage
                            .with_label_values(&[APPLICATION_LABEL])
                            .set(cpu_ratio);
                    }
                    has_cpu_baseline = true;
                }

                if let Some((total_memory, used_memory, cgroup_limited)) = memory_sample(&system) {
                    let memory_ratio = (used_memory as f64 / total_memory as f64).clamp(0.0, 1.0);
                    metrics
                        .system_memory_total_bytes
                        .with_label_values(&[APPLICATION_LABEL])
                        .set(total_memory as f64);
                    metrics
                        .system_memory_used_bytes
                        .with_label_values(&[APPLICATION_LABEL])
                        .set(used_memory as f64);
                    metrics
                        .system_memory_usage_ratio
                        .with_label_values(&[APPLICATION_LABEL])
                        .set(memory_ratio);
                    metrics
                        .system_memory_cgroup_limited
                        .with_label_values(&[APPLICATION_LABEL])
                        .set(if cgroup_limited { 1.0 } else { 0.0 });
                }

                tokio::time::sleep(Duration::from_secs(1)).await;
            }
        });
    }
}

fn pool_gauge(name: &str, help: &str) -> Result<GaugeVec, prometheus::Error> {
    GaugeVec::new(Opts::new(name, help), &["application"])
}

fn system_memory_gauge(name: &str, help: &str) -> Result<GaugeVec, prometheus::Error> {
    GaugeVec::new(Opts::new(name, help), &["application"])
}

fn memory_sample(system: &System) -> Option<(u64, u64, bool)> {
    if let Some((used, limit)) = read_cgroup_memory() {
        return Some((limit, used.min(limit), true));
    }

    let total = system.total_memory();
    (total > 0).then(|| (total, system.used_memory().min(total), false))
}

fn read_cgroup_memory() -> Option<(u64, u64)> {
    const CURRENT: &str = "/sys/fs/cgroup/memory.current";
    const MAX: &str = "/sys/fs/cgroup/memory.max";

    let current = fs::read_to_string(Path::new(CURRENT))
        .ok()?
        .trim()
        .parse()
        .ok()?;
    let max_raw = fs::read_to_string(Path::new(MAX)).ok()?;
    let max_raw = max_raw.trim();
    if max_raw == "max" {
        return None;
    }
    let limit = max_raw.parse::<u64>().ok()?;
    (limit > 0).then_some((current, limit))
}

pub fn router(metrics: Arc<PrometheusMetrics>) -> Router {
    Router::new()
        .route("/actuator/prometheus", get(scrape))
        .with_state(metrics)
}

pub async fn observe_request(
    State(metrics): State<Arc<PrometheusMetrics>>,
    request: Request,
    next: Next,
) -> Response {
    let is_prometheus_scrape = request.uri().path() == "/actuator/prometheus";
    let method = request.method().clone();
    let started = Instant::now();
    let response = next.run(request).await;
    if !is_prometheus_scrape {
        metrics.observe_request(&method, response.status(), started.elapsed());
    }
    response
}

async fn scrape(State(metrics): State<Arc<PrometheusMetrics>>) -> Response {
    match metrics.encode() {
        Ok(body) => (
            [(
                header::CONTENT_TYPE,
                HeaderValue::from_static("text/plain; version=0.0.4; charset=utf-8"),
            )],
            body,
        )
            .into_response(),
        Err(_) => StatusCode::INTERNAL_SERVER_ERROR.into_response(),
    }
}

fn bounded_method_label(method: &Method) -> &'static str {
    match *method {
        Method::GET => "GET",
        Method::POST => "POST",
        Method::PUT => "PUT",
        Method::PATCH => "PATCH",
        Method::DELETE => "DELETE",
        Method::HEAD => "HEAD",
        Method::OPTIONS => "OPTIONS",
        _ => "OTHER",
    }
}

#[cfg(test)]
mod tests {
    use axum::{http::Method, http::StatusCode};
    use std::time::Duration;

    use super::{APPLICATION_LABEL, ORDERS_SERVICE_LABEL, PrometheusMetrics, bounded_method_label};

    fn development_metric_value<'a>(output: &'a str, name: &str) -> Option<&'a str> {
        output.lines().find_map(|line| {
            line.strip_prefix(name)
                .filter(|rest| {
                    rest.contains(&format!("application=\"{APPLICATION_LABEL}\""))
                        && rest.contains(&format!("service=\"{ORDERS_SERVICE_LABEL}\""))
                })
                .and_then(|_| line.split_whitespace().last())
        })
    }

    fn model_http_request_count(output: &str, outcome: &str) -> Option<f64> {
        output.lines().find_map(|line| {
            line.strip_prefix("aiops_model_http_requests_total")
                .filter(|rest| {
                    rest.contains(&format!("application=\"{APPLICATION_LABEL}\""))
                        && rest.contains(&format!("outcome=\"{outcome}\""))
                })
                .and_then(|_| line.split_whitespace().last())
                .and_then(|value| value.parse::<f64>().ok())
        })
    }

    #[test]
    fn request_metrics_use_bounded_labels_and_prometheus_histogram_names() {
        let metrics = PrometheusMetrics::new().expect("metrics registry should initialize");
        metrics.observe_request(&Method::GET, StatusCode::OK, Duration::from_millis(42));
        metrics.observe_request(
            &Method::from_bytes(b"CUSTOM-VERB").expect("valid extension method"),
            StatusCode::INTERNAL_SERVER_ERROR,
            Duration::from_millis(91),
        );

        let output = String::from_utf8(metrics.encode().expect("metrics should encode"))
            .expect("prometheus text is utf-8");
        assert!(output.contains("http_server_requests_seconds_bucket"));
        assert!(output.contains("application=\"aiops-app\""));
        assert!(output.contains("method=\"OTHER\""));
        assert!(output.contains("status=\"500\""));
        assert!(!output.contains("jvm_memory_used_bytes"));
    }

    #[test]
    fn custom_http_methods_are_collapsed_to_other() {
        let method = Method::from_bytes(b"CUSTOM-VERB").expect("valid extension method");
        assert_eq!(bounded_method_label(&method), "OTHER");
    }

    #[test]
    fn model_http_counters_start_at_zero_and_count_only_5xx_as_server_errors() {
        let metrics = PrometheusMetrics::new().expect("metrics registry should initialize");
        let initial = String::from_utf8(metrics.encode().expect("metrics should encode"))
            .expect("prometheus text is utf-8");
        assert_eq!(
            model_http_request_count(&initial, "non_5xx"),
            Some(0.0),
            "initial Prometheus exposition:\n{initial}"
        );
        assert_eq!(
            model_http_request_count(&initial, "server_error"),
            Some(0.0)
        );

        metrics.observe_request(
            &Method::GET,
            StatusCode::SERVICE_UNAVAILABLE,
            Duration::from_millis(14),
        );
        metrics.observe_request(
            &Method::GET,
            StatusCode::BAD_REQUEST,
            Duration::from_millis(14),
        );
        metrics.observe_request(&Method::GET, StatusCode::OK, Duration::from_millis(14));
        let observed = String::from_utf8(metrics.encode().expect("metrics should encode"))
            .expect("prometheus text is utf-8");
        assert_eq!(
            model_http_request_count(&observed, "server_error"),
            Some(1.0)
        );
        assert_eq!(model_http_request_count(&observed, "non_5xx"), Some(2.0));
    }

    #[test]
    fn development_inference_metrics_are_optional_and_never_decision_eligible() {
        let metrics = PrometheusMetrics::new().expect("metrics registry should initialize");
        let initial = String::from_utf8(metrics.encode().expect("metrics should encode"))
            .expect("prometheus text is utf-8");
        assert!(!initial.contains("aiops_development_inference_available{"));
        assert!(!initial.contains("aiops_development_prediction_probability_60s{"));

        metrics.record_development_inference(None);
        let missing = String::from_utf8(metrics.encode().expect("metrics should encode"))
            .expect("prometheus text is utf-8");
        assert_eq!(
            development_metric_value(&missing, "aiops_development_inference_available"),
            Some("0")
        );
        assert_eq!(
            development_metric_value(
                &missing,
                "aiops_development_inference_eligible_for_decision"
            ),
            Some("0")
        );
        assert!(
            development_metric_value(&missing, "aiops_development_inference_window_end_seconds")
                .is_none()
        );
        assert!(
            development_metric_value(&missing, "aiops_development_prediction_probability_60s")
                .is_none()
        );

        metrics.record_development_inference(Some((1_800_000_000, 0.75)));
        let valid = String::from_utf8(metrics.encode().expect("metrics should encode"))
            .expect("prometheus text is utf-8");
        assert_eq!(
            development_metric_value(&valid, "aiops_development_inference_available"),
            Some("1")
        );
        assert_eq!(
            development_metric_value(&valid, "aiops_development_inference_window_end_seconds"),
            Some("1800000000")
        );
        assert_eq!(
            development_metric_value(&valid, "aiops_development_prediction_probability_60s"),
            Some("0.75")
        );
        assert_eq!(
            development_metric_value(&valid, "aiops_development_inference_eligible_for_decision"),
            Some("0")
        );

        metrics.record_development_inference(Some((1_800_000_001, f64::NAN)));
        let invalid = String::from_utf8(metrics.encode().expect("metrics should encode"))
            .expect("prometheus text is utf-8");
        assert_eq!(
            development_metric_value(&invalid, "aiops_development_inference_available"),
            Some("0")
        );
        assert_eq!(
            development_metric_value(
                &invalid,
                "aiops_development_inference_eligible_for_decision"
            ),
            Some("0")
        );
        assert!(
            development_metric_value(&invalid, "aiops_development_inference_window_end_seconds")
                .is_none()
        );
        assert!(
            development_metric_value(&invalid, "aiops_development_prediction_probability_60s")
                .is_none()
        );

        metrics.record_development_inference(Some((1_800_000_002, 0.25)));
        metrics.record_development_inference(None);
        let cleared = String::from_utf8(metrics.encode().expect("metrics should encode"))
            .expect("prometheus text is utf-8");
        assert_eq!(
            development_metric_value(&cleared, "aiops_development_inference_available"),
            Some("0")
        );
        assert_eq!(
            development_metric_value(
                &cleared,
                "aiops_development_inference_eligible_for_decision"
            ),
            Some("0")
        );
        assert!(
            development_metric_value(&cleared, "aiops_development_inference_window_end_seconds")
                .is_none()
        );
        assert!(
            development_metric_value(&cleared, "aiops_development_prediction_probability_60s")
                .is_none()
        );
    }
}
