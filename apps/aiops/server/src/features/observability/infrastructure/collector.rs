use std::{
    collections::{BTreeMap, HashMap},
    sync::{Arc, RwLock},
    time::{Duration, SystemTime, UNIX_EPOCH},
};

use serde::Deserialize;
use serde_json::Value;
use tokio::{sync::Semaphore, task::JoinHandle, time::MissedTickBehavior};

use crate::features::observability::{
    application::ports::{TelemetryReadError, TelemetrySnapshotSource},
    domain::{
        MetricPoint, ObservationState, ServiceNode, TelemetryOverview, TelemetrySnapshot,
        TelemetryValueError, collection_state, default_service_nodes, default_topology_edges,
        error_rate, heap_usage_ratio, latency_milliseconds, max_metric, service_state,
    },
};

use super::prometheus::{
    InstantMetric, LatencyQuantile, PrometheusEndpoint, PrometheusOperation, RangeAggregation,
    RangeMetric, RangeWindow,
};

const MAX_RESPONSE_BYTES: usize = 2 * 1024 * 1024;
const MAX_CONCURRENT_QUERIES: usize = 4;
const HISTORY_SECONDS: i64 = 30 * 60;
const HISTORY_STEP_SECONDS: u64 = 3;
const UNKNOWN_RECOVERY_STATUS: &str = "UNKNOWN";

#[derive(Clone, Debug)]
pub struct PrometheusHttpConfig {
    pub connect_timeout: Duration,
    pub request_timeout: Duration,
    pub poll_interval: Duration,
    pub max_response_bytes: usize,
}

impl Default for PrometheusHttpConfig {
    fn default() -> Self {
        Self {
            connect_timeout: Duration::from_secs(1),
            request_timeout: Duration::from_secs(3),
            poll_interval: Duration::from_secs(3),
            max_response_bytes: MAX_RESPONSE_BYTES,
        }
    }
}

#[derive(Clone, Copy, Debug, Eq, PartialEq)]
pub enum PrometheusHttpError {
    InvalidConfig,
    ClientConfiguration,
    RequestFailed,
    ResponseTooLarge,
    HttpStatus,
    PrometheusApiFailure,
    InvalidResponse,
    ClockUnavailable,
    SnapshotInvalid,
}

#[derive(Clone)]
pub struct PrometheusHttpAdapter {
    endpoint: PrometheusEndpoint,
    client: reqwest::Client,
    config: PrometheusHttpConfig,
    query_slots: Arc<Semaphore>,
    latest: Arc<RwLock<Option<TelemetrySnapshot>>>,
}

impl PrometheusHttpAdapter {
    pub fn new(
        endpoint: PrometheusEndpoint,
        config: PrometheusHttpConfig,
    ) -> Result<Self, PrometheusHttpError> {
        if config.connect_timeout.is_zero()
            || config.request_timeout.is_zero()
            || config.poll_interval.is_zero()
            || config.max_response_bytes == 0
            || config.max_response_bytes > MAX_RESPONSE_BYTES
        {
            return Err(PrometheusHttpError::InvalidConfig);
        }

        let client = reqwest::Client::builder()
            .connect_timeout(config.connect_timeout)
            .timeout(config.request_timeout)
            .redirect(reqwest::redirect::Policy::none())
            .build()
            .map_err(|_| PrometheusHttpError::ClientConfiguration)?;

        Ok(Self {
            endpoint,
            client,
            config,
            query_slots: Arc::new(Semaphore::new(MAX_CONCURRENT_QUERIES)),
            latest: Arc::new(RwLock::new(None)),
        })
    }

    /// Starts a bounded polling loop. The source serves the latest completed snapshot
    /// synchronously to application code while network I/O remains asynchronous.
    pub fn start_polling(&self) -> JoinHandle<()> {
        let adapter = self.clone();
        tokio::spawn(async move {
            let mut interval = tokio::time::interval(adapter.config.poll_interval);
            interval.set_missed_tick_behavior(MissedTickBehavior::Skip);
            loop {
                interval.tick().await;
                match adapter.collect_snapshot().await {
                    Ok(snapshot) => {
                        if let Ok(mut latest) = adapter.latest.write() {
                            *latest = Some(snapshot);
                        }
                    }
                    Err(error) => tracing::warn!(?error, "Prometheus snapshot collection failed"),
                }
            }
        })
    }

    pub async fn collect_snapshot(&self) -> Result<TelemetrySnapshot, PrometheusHttpError> {
        let now_unix_seconds = SystemTime::now()
            .duration_since(UNIX_EPOCH)
            .map_err(|_| PrometheusHttpError::ClockUnavailable)?
            .as_secs();
        let now_unix_seconds =
            i64::try_from(now_unix_seconds).map_err(|_| PrometheusHttpError::ClockUnavailable)?;
        let now_unix_ms = now_unix_seconds
            .checked_mul(1_000)
            .ok_or(PrometheusHttpError::ClockUnavailable)?;
        let start = now_unix_seconds
            .checked_sub(HISTORY_SECONDS)
            .ok_or(PrometheusHttpError::ClockUnavailable)?;
        let range = RangeWindow::new(start, now_unix_seconds, HISTORY_STEP_SECONDS)
            .map_err(|_| PrometheusHttpError::InvalidConfig)?;

        let (
            up,
            requests,
            server_errors,
            latency_p50,
            latency_p95,
            latency_p99,
            process_cpu,
            system_memory,
            heap_used,
            heap_max,
        ) = tokio::try_join!(
            self.query_vector(InstantMetric::ServiceUpByJob),
            self.query_vector(InstantMetric::RequestsPerSecondByApplication),
            self.query_vector(InstantMetric::ServerErrorsPerSecondByApplication),
            self.query_vector(InstantMetric::LatencyByApplication(LatencyQuantile::P50)),
            self.query_vector(InstantMetric::LatencyByApplication(LatencyQuantile::P95)),
            self.query_vector(InstantMetric::LatencyByApplication(LatencyQuantile::P99)),
            self.query_vector(InstantMetric::ProcessCpuByApplication),
            self.query_vector(InstantMetric::SystemMemoryRatioByApplication),
            self.query_vector(InstantMetric::HeapUsedBytesByApplication),
            self.query_vector(InstantMetric::HeapMaxBytesByApplication),
        )?;

        let (request_history, error_history, p50_history, p95_history, p99_history) = tokio::try_join!(
            self.query_range(RangeMetric::RequestsPerSecondByApplication, range),
            self.query_range(RangeMetric::ServerErrorRate, range),
            self.query_range(RangeMetric::Latency(LatencyQuantile::P50), range),
            self.query_range(RangeMetric::Latency(LatencyQuantile::P95), range),
            self.query_range(RangeMetric::Latency(LatencyQuantile::P99), range),
        )?;

        build_snapshot(
            now_unix_ms,
            up,
            requests,
            server_errors,
            latency_p50,
            latency_p95,
            latency_p99,
            process_cpu,
            system_memory,
            heap_used,
            heap_max,
            request_history,
            error_history,
            p50_history,
            p95_history,
            p99_history,
        )
    }

    async fn query_vector(
        &self,
        metric: InstantMetric,
    ) -> Result<Vec<MetricSample>, PrometheusHttpError> {
        let _permit = self
            .query_slots
            .acquire()
            .await
            .map_err(|_| PrometheusHttpError::RequestFailed)?;
        let response = self.send(PrometheusOperation::Instant(metric)).await?;
        parse_vector_response(&response)
    }

    async fn query_range(
        &self,
        metric: RangeMetric,
        window: RangeWindow,
    ) -> Result<Vec<RangeSeries>, PrometheusHttpError> {
        let _permit = self
            .query_slots
            .acquire()
            .await
            .map_err(|_| PrometheusHttpError::RequestFailed)?;
        let response = self
            .send(PrometheusOperation::Range(metric, window))
            .await?;
        parse_range_response(&response)
    }

    async fn send(&self, operation: PrometheusOperation) -> Result<Vec<u8>, PrometheusHttpError> {
        let response = self
            .client
            .get(self.endpoint.url_for(&operation))
            .header(reqwest::header::ACCEPT, "application/json")
            .send()
            .await
            .map_err(|_| PrometheusHttpError::RequestFailed)?;
        if !response.status().is_success() {
            return Err(PrometheusHttpError::HttpStatus);
        }
        if response
            .content_length()
            .is_some_and(|length| length > self.config.max_response_bytes as u64)
        {
            return Err(PrometheusHttpError::ResponseTooLarge);
        }

        let mut response = response;
        let mut bytes = Vec::new();
        while let Some(chunk) = response
            .chunk()
            .await
            .map_err(|_| PrometheusHttpError::RequestFailed)?
        {
            if bytes.len().saturating_add(chunk.len()) > self.config.max_response_bytes {
                return Err(PrometheusHttpError::ResponseTooLarge);
            }
            bytes.extend_from_slice(&chunk);
        }
        Ok(bytes)
    }
}

impl TelemetrySnapshotSource for PrometheusHttpAdapter {
    fn latest_snapshot(&self) -> Result<TelemetrySnapshot, TelemetryReadError> {
        let snapshot = self
            .latest
            .read()
            .map_err(|_| TelemetryReadError::Unavailable)?
            .clone()
            .ok_or(TelemetryReadError::Unavailable)?;
        refresh_snapshot_age(snapshot).map_err(|_| TelemetryReadError::InvalidSnapshot)
    }
}

fn refresh_snapshot_age(
    mut snapshot: TelemetrySnapshot,
) -> Result<TelemetrySnapshot, PrometheusHttpError> {
    let now_unix_ms = SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map_err(|_| PrometheusHttpError::ClockUnavailable)?
        .as_millis();
    let now_unix_ms =
        i64::try_from(now_unix_ms).map_err(|_| PrometheusHttpError::ClockUnavailable)?;
    let Some(observed_at) = snapshot.overview.observed_at_unix_ms else {
        snapshot.overview.collection_status = ObservationState::Unknown;
        snapshot.overview.metrics_age_seconds = None;
        for node in &mut snapshot.topology.nodes {
            node.state = ObservationState::Unknown;
        }
        return Ok(snapshot);
    };
    let age_ms = now_unix_ms.saturating_sub(observed_at).max(0);
    snapshot.overview.metrics_age_seconds = Some((age_ms / 1_000) as u64);
    if age_ms > 15_000 {
        for node in &mut snapshot.topology.nodes {
            if node
                .observed_at_unix_ms
                .is_none_or(|node_observed| now_unix_ms.saturating_sub(node_observed) > 15_000)
            {
                node.state = ObservationState::Unknown;
            }
        }
        snapshot.overview.collection_status = collection_state(&snapshot.topology.nodes);
    }
    Ok(snapshot)
}

#[derive(Clone, Debug, PartialEq)]
struct MetricSample {
    labels: HashMap<String, String>,
    timestamp_unix_ms: i64,
    value: f64,
}

#[derive(Clone, Debug, PartialEq)]
struct RangeSeries {
    labels: HashMap<String, String>,
    samples: Vec<MetricSample>,
}

#[derive(Deserialize)]
struct PrometheusResponse {
    status: String,
    #[serde(default)]
    data: Option<PrometheusData>,
    #[serde(rename = "errorType")]
    _error_type: Option<String>,
    #[serde(default)]
    error: Option<String>,
}

#[derive(Deserialize)]
struct PrometheusData {
    #[serde(rename = "resultType")]
    result_type: String,
    result: Vec<PrometheusResult>,
}

#[derive(Deserialize)]
struct PrometheusResult {
    #[serde(default)]
    metric: HashMap<String, String>,
    #[serde(default)]
    value: Option<[Value; 2]>,
    #[serde(default)]
    values: Option<Vec<[Value; 2]>>,
}

fn parse_response(body: &[u8], expected_type: &str) -> Result<PrometheusData, PrometheusHttpError> {
    let response: PrometheusResponse =
        serde_json::from_slice(body).map_err(|_| PrometheusHttpError::InvalidResponse)?;
    if response.status != "success" {
        let _ = response.error;
        return Err(PrometheusHttpError::PrometheusApiFailure);
    }
    let data = response.data.ok_or(PrometheusHttpError::InvalidResponse)?;
    if data.result_type != expected_type {
        return Err(PrometheusHttpError::InvalidResponse);
    }
    Ok(data)
}

fn parse_vector_response(body: &[u8]) -> Result<Vec<MetricSample>, PrometheusHttpError> {
    parse_response(body, "vector")?
        .result
        .into_iter()
        .map(|result| {
            let value = result.value.ok_or(PrometheusHttpError::InvalidResponse)?;
            parse_sample(result.metric, &value)
        })
        .collect()
}

fn parse_range_response(body: &[u8]) -> Result<Vec<RangeSeries>, PrometheusHttpError> {
    parse_response(body, "matrix")?
        .result
        .into_iter()
        .map(|result| {
            let values = result.values.ok_or(PrometheusHttpError::InvalidResponse)?;
            let samples = values
                .iter()
                .map(|value| parse_sample(result.metric.clone(), value))
                .collect::<Result<Vec<_>, _>>()?;
            Ok(RangeSeries {
                labels: result.metric,
                samples,
            })
        })
        .collect()
}

fn parse_sample(
    labels: HashMap<String, String>,
    value: &[Value; 2],
) -> Result<MetricSample, PrometheusHttpError> {
    let timestamp_seconds = value[0]
        .as_f64()
        .filter(|timestamp| timestamp.is_finite() && *timestamp >= 0.0)
        .ok_or(PrometheusHttpError::InvalidResponse)?;
    let timestamp_millis = timestamp_seconds * 1_000.0;
    if timestamp_millis > i64::MAX as f64 {
        return Err(PrometheusHttpError::InvalidResponse);
    }
    let raw_value = value[1]
        .as_str()
        .ok_or(PrometheusHttpError::InvalidResponse)?;
    let parsed_value = raw_value
        .parse::<f64>()
        .map_err(|_| PrometheusHttpError::InvalidResponse)?;
    if !parsed_value.is_finite() {
        return Err(PrometheusHttpError::InvalidResponse);
    }
    Ok(MetricSample {
        labels,
        timestamp_unix_ms: timestamp_millis.round() as i64,
        value: parsed_value,
    })
}

#[allow(clippy::too_many_arguments)]
fn build_snapshot(
    now_unix_ms: i64,
    up: Vec<MetricSample>,
    requests: Vec<MetricSample>,
    server_errors: Vec<MetricSample>,
    latency_p50: Vec<MetricSample>,
    latency_p95: Vec<MetricSample>,
    latency_p99: Vec<MetricSample>,
    process_cpu: Vec<MetricSample>,
    system_memory: Vec<MetricSample>,
    heap_used: Vec<MetricSample>,
    heap_max: Vec<MetricSample>,
    request_history: Vec<RangeSeries>,
    error_history: Vec<RangeSeries>,
    p50_history: Vec<RangeSeries>,
    p95_history: Vec<RangeSeries>,
    p99_history: Vec<RangeSeries>,
) -> Result<TelemetrySnapshot, PrometheusHttpError> {
    let mut nodes = default_service_nodes();
    for node in nodes.iter_mut().filter(|node| !node.is_database()) {
        let up_sample = latest_labeled(&up, "job", &node.id);
        let rps = latest_labeled(&requests, "application", &node.id);
        let errors = latest_labeled(&server_errors, "application", &node.id);
        let p50 = latest_labeled(&latency_p50, "application", &node.id);
        let p95 = latest_labeled(&latency_p95, "application", &node.id);
        let p99 = latest_labeled(&latency_p99, "application", &node.id);
        let cpu = latest_labeled(&process_cpu, "application", &node.id);
        let memory = latest_labeled(&system_memory, "application", &node.id);
        let used = latest_labeled(&heap_used, "application", &node.id);
        let max = latest_labeled(&heap_max, "application", &node.id);

        node.requests_per_second = rps.map(|sample| sample.value.max(0.0));
        node.http5xx_rate = error_rate(node.requests_per_second, errors.map(|s| s.value));
        node.http_p50_milliseconds =
            p50.and_then(|sample| latency_milliseconds(Some(sample.value)));
        node.http_p95_milliseconds =
            p95.and_then(|sample| latency_milliseconds(Some(sample.value)));
        node.http_p99_milliseconds =
            p99.and_then(|sample| latency_milliseconds(Some(sample.value)));
        node.process_cpu_usage_ratio = cpu.map(|sample| sample.value.clamp(0.0, 1.0));
        node.system_memory_usage_ratio = memory.map(|sample| sample.value.clamp(0.0, 1.0));
        node.jvm_heap_usage_ratio = heap_usage_ratio(used.map(|s| s.value), max.map(|s| s.value));
        node.observed_at_unix_ms = up_sample.map(|sample| sample.timestamp_unix_ms);
        node.state = service_state(
            up_sample.map(|sample| sample.value),
            node.observed_at_unix_ms,
            now_unix_ms,
            node.http5xx_rate,
            node.http_p95_milliseconds,
        );
        node.validate()
            .map_err(|_| PrometheusHttpError::SnapshotInvalid)?;
    }

    let total_requests = sum_values(&requests);
    let total_errors = sum_values(&server_errors);
    let observed_at = nodes
        .iter()
        .filter_map(|node| node.observed_at_unix_ms)
        .max();
    let metrics_age_seconds = observed_at.map(|timestamp| {
        now_unix_ms
            .saturating_sub(timestamp)
            .max(0)
            .saturating_div(1_000) as u64
    });
    let overview = TelemetryOverview {
        collection_status: collection_state(&nodes),
        observed_at_unix_ms: observed_at,
        metrics_age_seconds,
        requests_per_second: total_requests,
        http5xx_rate: error_rate(total_requests, total_errors),
        http_p50_milliseconds: max_metric(&nodes, |node| node.http_p50_milliseconds),
        http_p95_milliseconds: max_metric(&nodes, |node| node.http_p95_milliseconds),
        http_p99_milliseconds: max_metric(&nodes, |node| node.http_p99_milliseconds),
        process_cpu_usage_ratio: max_metric(&nodes, |node| node.process_cpu_usage_ratio),
        system_memory_usage_ratio: max_metric(&nodes, |node| node.system_memory_usage_ratio),
        jvm_heap_usage_ratio: max_metric(&nodes, |node| node.jvm_heap_usage_ratio),
        active_incident_count: None,
        resolved_incident_count_24h: None,
        recovery_count_24h: None,
        recovery_data_status: UNKNOWN_RECOVERY_STATUS.to_owned(),
        request_history: aggregate_history(
            request_history,
            RangeMetric::RequestsPerSecondByApplication.aggregation(),
        ),
        error_history: aggregate_history(error_history, RangeMetric::ServerErrorRate.aggregation()),
        latency_history: aggregate_history(
            p95_history,
            RangeMetric::Latency(LatencyQuantile::P95).aggregation(),
        ),
        latency_p50_history: aggregate_history(
            p50_history,
            RangeMetric::Latency(LatencyQuantile::P50).aggregation(),
        ),
        latency_p99_history: aggregate_history(
            p99_history,
            RangeMetric::Latency(LatencyQuantile::P99).aggregation(),
        ),
    };

    Ok(TelemetrySnapshot {
        topology: crate::features::observability::domain::ServiceTopology {
            observed_at_unix_ms: observed_at,
            nodes,
            edges: default_topology_edges(),
        },
        overview,
    })
}

fn latest_labeled<'a>(
    samples: &'a [MetricSample],
    label: &str,
    value: &str,
) -> Option<&'a MetricSample> {
    samples
        .iter()
        .filter(|sample| {
            sample
                .labels
                .get(label)
                .is_some_and(|label_value| label_value == value)
        })
        .max_by_key(|sample| sample.timestamp_unix_ms)
}

fn sum_values(samples: &[MetricSample]) -> Option<f64> {
    if samples.is_empty() {
        return None;
    }
    let total = samples.iter().map(|sample| sample.value).sum::<f64>();
    total.is_finite().then_some(total.max(0.0))
}

fn aggregate_history(series: Vec<RangeSeries>, aggregation: RangeAggregation) -> Vec<MetricPoint> {
    let mut values_by_timestamp: BTreeMap<i64, Vec<f64>> = BTreeMap::new();
    for sample in series.into_iter().flat_map(|series| series.samples) {
        values_by_timestamp
            .entry(sample.timestamp_unix_ms)
            .or_default()
            .push(sample.value);
    }
    values_by_timestamp
        .into_iter()
        .filter_map(|(timestamp, values)| {
            if values.is_empty() {
                return None;
            }
            let value = match aggregation {
                RangeAggregation::Sum => values.iter().sum::<f64>(),
                RangeAggregation::Max => values.iter().copied().reduce(f64::max)?,
                RangeAggregation::Mean => {
                    values.iter().sum::<f64>() / f64::from(u32::try_from(values.len()).ok()?)
                }
            };
            MetricPoint::new(timestamp, value).ok()
        })
        .collect()
}

#[cfg(test)]
mod tests {
    use super::{
        MetricSample, PrometheusHttpError, RangeSeries, aggregate_history, build_snapshot,
        parse_range_response, parse_vector_response,
    };
    use crate::features::observability::domain::{
        MetricPoint, ObservationState, default_service_nodes,
    };

    const VECTOR_RESPONSE: &[u8] = br#"{"status":"success","data":{"resultType":"vector","result":[{"metric":{"application":"aiops-app"},"value":[1700000000.125,"1.5"]}]}}"#;

    #[test]
    fn parses_real_prometheus_vector_shape_and_fractional_timestamps() {
        let parsed = parse_vector_response(VECTOR_RESPONSE).expect("valid vector");
        assert_eq!(parsed.len(), 1);
        assert_eq!(parsed[0].labels.get("application").unwrap(), "aiops-app");
        assert_eq!(parsed[0].timestamp_unix_ms, 1_700_000_000_125);
        assert_eq!(parsed[0].value, 1.5);
    }

    #[test]
    fn rejects_prometheus_errors_wrong_types_and_invalid_samples() {
        assert_eq!(
            parse_vector_response(
                br#"{"status":"error","errorType":"bad_data","error":"invalid query"}"#
            ),
            Err(PrometheusHttpError::PrometheusApiFailure)
        );
        assert_eq!(
            parse_vector_response(
                br#"{"status":"success","data":{"resultType":"matrix","result":[]}}"#
            ),
            Err(PrometheusHttpError::InvalidResponse)
        );
        assert_eq!(
            parse_vector_response(br#"{"status":"success","data":{"resultType":"vector","result":[{"metric":{},"value":[1,"NaN"]}]}}"#),
            Err(PrometheusHttpError::InvalidResponse)
        );
    }

    #[test]
    fn parses_range_samples_and_aggregates_by_timestamp() {
        let response = br#"{"status":"success","data":{"resultType":"matrix","result":[{"metric":{"application":"aiops-app"},"values":[[1700000000,"1"],[1700000003,"2"]]},{"metric":{"application":"laboratory-auth"},"values":[[1700000000,"3"],[1700000003,"4"]]}]}}"#;
        let parsed = parse_range_response(response).expect("valid range");
        assert_eq!(parsed.len(), 2);
        let aggregated = aggregate_history(parsed, super::RangeAggregation::Sum);
        assert_eq!(
            aggregated,
            vec![
                MetricPoint::new(1_700_000_000_000, 4.0).unwrap(),
                MetricPoint::new(1_700_000_003_000, 6.0).unwrap(),
            ]
        );
    }

    #[test]
    fn a_snapshot_without_prometheus_samples_does_not_invent_healthy_values() {
        let snapshot = build_snapshot(
            1_700_000_000_000,
            vec![],
            vec![],
            vec![],
            vec![],
            vec![],
            vec![],
            vec![],
            vec![],
            vec![],
            vec![],
            vec![],
            vec![],
            vec![],
            vec![],
            vec![],
        )
        .unwrap();
        assert_eq!(
            snapshot.overview.collection_status,
            ObservationState::Unknown
        );
        assert_eq!(snapshot.overview.requests_per_second, None);
        assert_eq!(snapshot.overview.http5xx_rate, None);
        assert_eq!(snapshot.overview.recovery_data_status, "UNKNOWN");
        assert!(snapshot.overview.request_history.is_empty());
        assert!(
            snapshot
                .topology
                .nodes
                .iter()
                .all(|node| node.state == ObservationState::Unknown)
        );
        assert_eq!(snapshot.topology.nodes.len(), default_service_nodes().len());
    }

    #[test]
    fn unknown_database_state_is_preserved_without_database_scrapes() {
        let sample = |labels: &[(&str, &str)], timestamp_unix_ms: i64, value: f64| MetricSample {
            labels: labels
                .iter()
                .map(|(key, value)| ((*key).to_owned(), (*value).to_owned()))
                .collect(),
            timestamp_unix_ms,
            value,
        };
        let snapshot = build_snapshot(
            1_700_000_000_000,
            vec![sample(&[("job", "aiops-app")], 1_700_000_000_000, 1.0)],
            vec![],
            vec![],
            vec![],
            vec![],
            vec![],
            vec![],
            vec![],
            vec![],
            vec![],
            vec![],
            vec![],
            vec![],
            vec![],
            vec![],
        )
        .unwrap();
        assert_eq!(snapshot.topology.nodes[0].state, ObservationState::Up);
        assert!(
            snapshot.topology.nodes[4..]
                .iter()
                .all(|node| node.state == ObservationState::Unknown)
        );
    }
}
