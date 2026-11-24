use std::{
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
use prometheus::{Encoder, GaugeVec, HistogramOpts, HistogramVec, Opts, Registry, TextEncoder};
use sysinfo::{Pid, ProcessRefreshKind, ProcessesToUpdate, System};

const APPLICATION_LABEL: &str = "aiops-app";
const HTTP_LATENCY_BUCKETS_SECONDS: &[f64] = &[
    0.005, 0.01, 0.025, 0.05, 0.1, 0.25, 0.5, 1.0, 2.5, 5.0, 10.0,
];

#[derive(Clone)]
pub struct PrometheusMetrics {
    registry: Registry,
    request_duration_seconds: HistogramVec,
    process_cpu_usage: GaugeVec,
    system_memory_usage_ratio: GaugeVec,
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

        let process_cpu_usage = GaugeVec::new(
            Opts::new(
                "process_cpu_usage",
                "Fraction of total host CPU capacity consumed by the AIOps process.",
            ),
            &["application"],
        )?;
        registry.register(Box::new(process_cpu_usage.clone()))?;

        let system_memory_usage_ratio = GaugeVec::new(
            Opts::new(
                "system_memory_usage_ratio",
                "Fraction of host RAM currently used.",
            ),
            &["application"],
        )?;
        registry.register(Box::new(system_memory_usage_ratio.clone()))?;

        Ok(Self {
            registry,
            request_duration_seconds,
            process_cpu_usage,
            system_memory_usage_ratio,
        })
    }

    pub fn observe_request(&self, method: &Method, status: StatusCode, elapsed: Duration) {
        let method = bounded_method_label(method);
        let status = status.as_u16().to_string();
        self.request_duration_seconds
            .with_label_values(&[APPLICATION_LABEL, method, &status])
            .observe(elapsed.as_secs_f64());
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
            let mut has_cpu_baseline = false;

            loop {
                system.refresh_memory();
                system.refresh_processes_specifics(
                    ProcessesToUpdate::Some(&[pid]),
                    true,
                    ProcessRefreshKind::nothing().with_cpu().with_memory(),
                );

                if let Some(process) = system.process(pid) {
                    if has_cpu_baseline {
                        let logical_cpus = system.cpus().len().max(1) as f64;
                        let cpu_ratio =
                            (f64::from(process.cpu_usage()) / 100.0 / logical_cpus).clamp(0.0, 1.0);
                        metrics
                            .process_cpu_usage
                            .with_label_values(&[APPLICATION_LABEL])
                            .set(cpu_ratio);
                    }
                    has_cpu_baseline = true;
                }

                let total_memory = system.total_memory();
                if total_memory > 0 {
                    let memory_ratio =
                        (system.used_memory() as f64 / total_memory as f64).clamp(0.0, 1.0);
                    metrics
                        .system_memory_usage_ratio
                        .with_label_values(&[APPLICATION_LABEL])
                        .set(memory_ratio);
                }

                tokio::time::sleep(Duration::from_secs(1)).await;
            }
        });
    }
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

    use super::{PrometheusMetrics, bounded_method_label};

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
}
