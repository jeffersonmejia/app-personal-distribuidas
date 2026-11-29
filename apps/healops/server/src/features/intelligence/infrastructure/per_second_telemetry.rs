use std::{
    collections::{BTreeMap, HashMap},
    time::Duration,
};

use thiserror::Error;

use crate::features::{
    intelligence::application::{
        diagnosis_sampling::{Http5xxFailuresPerSecond, SampleTemporalSemantics},
        ports::telemetry_signals::{
            DatabasePoolOccupancy, DatabasePoolOccupancySource, DependencyFailureRatio,
        },
    },
    observability::domain::{ObservationState, ServiceNode},
};

const PROMETHEUS_QUERY_URL: &str = "http://127.0.0.1:9090/api/v1/query";
const MAX_RESPONSE_BYTES: usize = 2 * 1024 * 1024;
const REQUEST_TIMEOUT: Duration = Duration::from_secs(3);
const CONNECT_TIMEOUT: Duration = Duration::from_secs(1);

const MODEL_HTTP_DURATION_COUNT: &str = "aiops_model_http_request_duration_seconds_count";
const MODEL_HTTP_DURATION_BUCKET: &str = "aiops_model_http_request_duration_seconds_bucket";
const MODEL_HTTP_REQUESTS: &str = "aiops_model_http_requests_total";
const PROCESS_CPU: &str = "process_cpu_usage";
const SYSTEM_MEMORY: &str = "system_memory_usage_ratio";
const SYSTEM_MEMORY_CGROUP_LIMITED: &str = "system_memory_cgroup_limited";
const HEAP_USED: &str = "aiops_jvm_heap_used_bytes";
const HEAP_MAX: &str = "aiops_jvm_heap_max_bytes";
const HIKARI_ACTIVE: &str = "hikaricp_connections_active";
const HIKARI_MAX: &str = "hikaricp_connections_max";
const DEPENDENCY_REQUESTS: &str = "aiops_dependency_requests_total";
const ORDERS: &str = "microservices-orders";
const PRODUCTS: &str = "microservices-products";
// Five seconds retains raw samples for caller-selected buckets; it is not an aggregation.
const RAW_ORDERS_QUERY: &str = r#"{__name__=~"aiops_model_http_request_duration_seconds_count|aiops_model_http_request_duration_seconds_bucket|aiops_model_http_requests_total|process_cpu_usage|system_memory_usage_ratio|system_memory_cgroup_limited|aiops_jvm_heap_used_bytes|aiops_jvm_heap_max_bytes|hikaricp_connections_active|hikaricp_connections_max|aiops_dependency_requests_total",application="microservices-orders"}[5s]"#;

const METRIC_NAMES: [&str; 11] = [
    MODEL_HTTP_DURATION_COUNT,
    MODEL_HTTP_DURATION_BUCKET,
    MODEL_HTTP_REQUESTS,
    PROCESS_CPU,
    SYSTEM_MEMORY,
    SYSTEM_MEMORY_CGROUP_LIMITED,
    HEAP_USED,
    HEAP_MAX,
    HIKARI_ACTIVE,
    HIKARI_MAX,
    DEPENDENCY_REQUESTS,
];

#[derive(Clone, Debug, Error, PartialEq)]
pub enum PerSecondTelemetryError {
    #[error("Prometheus client configuration failed")]
    ClientConfiguration,
    #[error("Prometheus request failed")]
    RequestFailed,
    #[error("Prometheus returned an unsuccessful HTTP status")]
    HttpStatus,
    #[error("Prometheus response exceeded the 2 MiB limit")]
    ResponseTooLarge,
    #[error("Prometheus API reported a query error")]
    PrometheusApiFailure,
    #[error("Prometheus matrix response is invalid")]
    InvalidResponse,
    #[error("required Prometheus metric family `{0}` is missing")]
    MissingFamily(&'static str),
    #[error("Prometheus series has an incompatible label schema for `{0}`")]
    InvalidLabelSchema(&'static str),
    #[error("two complete, adjacent UTC scrape buckets are not available")]
    MissingAdjacentScrapes,
    #[error("the raw metric families do not share the same two scrape timestamps")]
    IncompleteScrape,
    #[error("a cumulative counter reset was observed in `{0}`")]
    CounterReset(&'static str),
    #[error("HTTP request counters and histogram buckets are inconsistent")]
    InconsistentHttpMetrics,
    #[error("histogram bucket series are incomplete, reset, or non-monotonic")]
    InconsistentHistogram,
    #[error("the scrape reports no HTTP traffic; error ratio is unknown")]
    NoHttpTraffic,
    #[error("the scrape reports no Orders-to-Products attempts; dependency ratio is unknown")]
    NoDependencyAttempts,
    #[error("whole-heap maximum is absent or not positive")]
    NoKnownHeapMax,
    #[error("gauge `{0}` is missing, non-finite, or outside its unit range")]
    InvalidGauge(&'static str),
    #[error("the measured interval is not a positive finite duration")]
    InvalidInterval,
}

#[derive(Clone, Debug, PartialEq)]
pub struct RawMatrixSample {
    pub timestamp_seconds: f64,
    pub value: f64,
}

#[derive(Clone, Debug, PartialEq)]
pub struct RawMatrixSeries {
    pub labels: BTreeMap<String, String>,
    pub samples: Vec<RawMatrixSample>,
}

#[derive(Clone, Copy, Debug, PartialEq)]
pub struct ObservedScrapeInterval {
    pub start_timestamp_seconds: f64,
    pub end_timestamp_seconds: f64,
    pub elapsed_seconds: f64,
    pub start_utc_bucket: i64,
    pub end_utc_bucket: i64,
}

#[derive(Clone, Debug, PartialEq)]
pub struct PerSecondTelemetryBundle {
    pub service: ServiceNode,
    pub http5xx_failures: Http5xxFailuresPerSecond,
    pub pool: DatabasePoolOccupancy,
    pub dependency: DependencyFailureRatio,
    pub interval: ObservedScrapeInterval,
    pub temporal_semantics: SampleTemporalSemantics,
    /// Provenance for `system_memory_usage_ratio`; this remains metadata and is
    /// not inserted into the fixed fourteen-column model schema.
    pub system_memory_cgroup_limited: bool,
}

/// A read-only query client restricted to the local Prometheus listener.
#[derive(Clone)]
pub struct PerSecondTelemetrySource {
    client: reqwest::Client,
}

impl PerSecondTelemetrySource {
    pub fn new() -> Result<Self, PerSecondTelemetryError> {
        let client = reqwest::Client::builder()
            .connect_timeout(CONNECT_TIMEOUT)
            .timeout(REQUEST_TIMEOUT)
            .no_proxy()
            .redirect(reqwest::redirect::Policy::none())
            .build()
            .map_err(|_| PerSecondTelemetryError::ClientConfiguration)?;
        Ok(Self { client })
    }

    /// Fetches one raw five-second matrix and derives an Orders-only sample
    /// from its latest two complete, adjacent scrape buckets.
    pub async fn latest_orders_sample(
        &self,
    ) -> Result<PerSecondTelemetryBundle, PerSecondTelemetryError> {
        let series = self.fetch_raw_matrix().await?;
        build_orders_bundle(&series)
    }

    /// Collects samples ending in a specific UTC bucket, paired with the preceding bucket.
    pub async fn collect_for_second(
        &self,
        second: i64,
    ) -> Result<PerSecondTelemetryBundle, PerSecondTelemetryError> {
        if second <= 0 {
            return Err(PerSecondTelemetryError::InvalidInterval);
        }
        let series = self.fetch_raw_matrix().await?;
        build_orders_bundle_for_second(&series, second)
    }

    async fn fetch_raw_matrix(&self) -> Result<Vec<RawMatrixSeries>, PerSecondTelemetryError> {
        let mut url = reqwest::Url::parse(PROMETHEUS_QUERY_URL)
            .map_err(|_| PerSecondTelemetryError::ClientConfiguration)?;
        url.query_pairs_mut().append_pair("query", RAW_ORDERS_QUERY);
        let response = self
            .client
            .get(url)
            .header(reqwest::header::ACCEPT, "application/json")
            .send()
            .await
            .map_err(|_| PerSecondTelemetryError::RequestFailed)?;
        if !response.status().is_success() {
            return Err(PerSecondTelemetryError::HttpStatus);
        }
        if response
            .content_length()
            .is_some_and(|length| length > MAX_RESPONSE_BYTES as u64)
        {
            return Err(PerSecondTelemetryError::ResponseTooLarge);
        }
        let mut response = response;
        let mut body = Vec::new();
        while let Some(chunk) = response
            .chunk()
            .await
            .map_err(|_| PerSecondTelemetryError::RequestFailed)?
        {
            if body.len().saturating_add(chunk.len()) > MAX_RESPONSE_BYTES {
                return Err(PerSecondTelemetryError::ResponseTooLarge);
            }
            body.extend_from_slice(&chunk);
        }
        parse_prometheus_matrix(&body)
    }
}

/// Parses the Prometheus instant-query response for a range-vector expression.
/// Non-finite values and malformed timestamps invalidate the whole response.
pub fn parse_prometheus_matrix(
    body: &[u8],
) -> Result<Vec<RawMatrixSeries>, PerSecondTelemetryError> {
    let response: PrometheusResponse =
        serde_json::from_slice(body).map_err(|_| PerSecondTelemetryError::InvalidResponse)?;
    if response.status != "success" {
        return Err(PerSecondTelemetryError::PrometheusApiFailure);
    }
    let data = response
        .data
        .ok_or(PerSecondTelemetryError::InvalidResponse)?;
    if data.result_type != "matrix" {
        return Err(PerSecondTelemetryError::InvalidResponse);
    }

    let mut series = Vec::with_capacity(data.result.len());
    for result in data.result {
        validate_series_labels(&result.metric)?;
        let mut samples = Vec::with_capacity(result.values.len());
        let mut previous_timestamp = None;
        for pair in result.values {
            let timestamp_seconds = pair[0]
                .as_f64()
                .filter(|timestamp| timestamp.is_finite() && *timestamp >= 0.0)
                .ok_or(PerSecondTelemetryError::InvalidResponse)?;
            if previous_timestamp.is_some_and(|previous| timestamp_seconds <= previous) {
                return Err(PerSecondTelemetryError::InvalidResponse);
            }
            let value = pair[1]
                .as_str()
                .ok_or(PerSecondTelemetryError::InvalidResponse)?
                .parse::<f64>()
                .map_err(|_| PerSecondTelemetryError::InvalidResponse)?;
            if !value.is_finite() {
                return Err(PerSecondTelemetryError::InvalidResponse);
            }
            previous_timestamp = Some(timestamp_seconds);
            samples.push(RawMatrixSample {
                timestamp_seconds,
                value,
            });
        }
        if samples.is_empty() {
            return Err(PerSecondTelemetryError::InvalidResponse);
        }
        series.push(RawMatrixSeries {
            labels: result.metric,
            samples,
        });
    }
    Ok(series)
}

/// Pure assembler for a validated Orders telemetry matrix. The interval is
/// calculated from actual Prometheus sample timestamps; no assumed 1.000 s
/// duration, rolling average, missing-metric zero, or alternate pool source is used.
pub fn build_orders_bundle(
    series: &[RawMatrixSeries],
) -> Result<PerSecondTelemetryBundle, PerSecondTelemetryError> {
    let end_bucket = latest_utc_bucket(series)?;
    build_orders_bundle_for_second(series, end_bucket)
}

pub fn build_orders_bundle_for_second(
    series: &[RawMatrixSeries],
    end_bucket: i64,
) -> Result<PerSecondTelemetryBundle, PerSecondTelemetryError> {
    validate_series_set(series)?;
    let interval = adjacent_scrape_interval(series, end_bucket)?;
    let start = interval.start_timestamp_seconds;
    let end = interval.end_timestamp_seconds;

    let (request_count, http5xx_count) = http_request_deltas(series, start, end)?;
    if request_count <= 0.0 {
        return Err(PerSecondTelemetryError::NoHttpTraffic);
    }
    let histograms = http_latency_quantiles(series, start, end, request_count)?;
    let dependency_ratio = dependency_failure_ratio(series, start, end)?;
    let process_cpu = single_gauge(series, PROCESS_CPU, end, 0.0, 1.0)?;
    let memory_ratio = single_gauge(series, SYSTEM_MEMORY, end, 0.0, 1.0)?;
    let memory_cgroup_limited = single_gauge(series, SYSTEM_MEMORY_CGROUP_LIMITED, end, 0.0, 1.0)?;
    if memory_cgroup_limited != 0.0 && memory_cgroup_limited != 1.0 {
        return Err(PerSecondTelemetryError::InvalidGauge(
            SYSTEM_MEMORY_CGROUP_LIMITED,
        ));
    }
    let heap_used = single_gauge(series, HEAP_USED, end, 0.0, f64::MAX)?;
    // Negative Micrometer pool sentinels are not heap limits; preserve the
    // distinction as unavailable rather than coercing them into a value.
    let heap_max = single_gauge(series, HEAP_MAX, end, f64::MIN, f64::MAX)?;
    if heap_max <= 0.0 || heap_used > heap_max {
        return Err(PerSecondTelemetryError::NoKnownHeapMax);
    }
    let heap_ratio = heap_used / heap_max;
    if !heap_ratio.is_finite() || !(0.0..=1.0).contains(&heap_ratio) {
        return Err(PerSecondTelemetryError::InvalidGauge(HEAP_USED));
    }
    let (pool_active, pool_maximum) = hikari_pool_counts(series, end)?;
    let dependency = dependency_ratio;
    let timestamp_unix_ms = timestamp_millis(end)?;
    let requests_per_second = request_count / interval.elapsed_seconds;
    let failures_per_second = http5xx_count / interval.elapsed_seconds;
    let http_error_ratio = http5xx_count / request_count;
    if !requests_per_second.is_finite()
        || !failures_per_second.is_finite()
        || !http_error_ratio.is_finite()
        || !(0.0..=1.0).contains(&http_error_ratio)
    {
        return Err(PerSecondTelemetryError::InvalidGauge(
            MODEL_HTTP_DURATION_COUNT,
        ));
    }

    let mut service = ServiceNode::new(ORDERS, "Pedidos", "SERVICE");
    service.state = ObservationState::Up;
    service.observed_at_unix_ms = Some(timestamp_unix_ms);
    service.requests_per_second = Some(requests_per_second);
    service.http5xx_rate = Some(http_error_ratio);
    service.http_p50_milliseconds = Some(histograms.p50_seconds * 1_000.0);
    service.http_p95_milliseconds = Some(histograms.p95_seconds * 1_000.0);
    service.http_p99_milliseconds = Some(histograms.p99_seconds * 1_000.0);
    service.process_cpu_usage_ratio = Some(process_cpu);
    service.system_memory_usage_ratio = Some(memory_ratio);
    service.jvm_heap_usage_ratio = Some(heap_ratio);
    service
        .validate()
        .map_err(|_| PerSecondTelemetryError::InvalidGauge("microservices-orders"))?;

    Ok(PerSecondTelemetryBundle {
        service,
        http5xx_failures: Http5xxFailuresPerSecond {
            application: ORDERS.to_owned(),
            observed_at_unix_ms: timestamp_unix_ms,
            failures_per_second,
        },
        pool: DatabasePoolOccupancy {
            application: ORDERS.to_owned(),
            observed_at_unix_ms: timestamp_unix_ms,
            active_connections: pool_active,
            maximum_connections: pool_maximum,
            active_ratio: pool_active / pool_maximum,
            source: DatabasePoolOccupancySource::Hikari,
        },
        dependency: DependencyFailureRatio {
            application: ORDERS.to_owned(),
            dependency: PRODUCTS.to_owned(),
            observed_at_unix_ms: timestamp_unix_ms,
            failure_ratio: dependency,
        },
        interval,
        temporal_semantics: SampleTemporalSemantics::PerSecondCountersAndHistogram,
        system_memory_cgroup_limited: memory_cgroup_limited == 1.0,
    })
}

#[derive(Clone, Copy, Debug)]
struct HistogramQuantiles {
    p50_seconds: f64,
    p95_seconds: f64,
    p99_seconds: f64,
}

fn validate_series_set(series: &[RawMatrixSeries]) -> Result<(), PerSecondTelemetryError> {
    if series.is_empty() {
        return Err(PerSecondTelemetryError::InvalidResponse);
    }
    let mut identities = std::collections::HashSet::with_capacity(series.len());
    let target = (
        series[0].labels.get("job"),
        series[0].labels.get("instance"),
    );
    for entry in series {
        validate_series_labels(&entry.labels)?;
        // Transport labels are part of the observed target identity. Accept
        // them without combining measurements from different scrape targets.
        if (entry.labels.get("job"), entry.labels.get("instance")) != target {
            return Err(PerSecondTelemetryError::InvalidResponse);
        }
        let metric = entry
            .labels
            .get("__name__")
            .ok_or(PerSecondTelemetryError::InvalidResponse)?;
        let identity: Vec<_> = entry
            .labels
            .iter()
            .map(|(name, value)| (name.clone(), value.clone()))
            .collect();
        if !identities.insert(identity) {
            return Err(PerSecondTelemetryError::InvalidResponse);
        }
        if entry.samples.is_empty() {
            return Err(PerSecondTelemetryError::InvalidResponse);
        }
        if !METRIC_NAMES.contains(&metric.as_str()) {
            return Err(PerSecondTelemetryError::InvalidResponse);
        }
    }
    for metric in [
        MODEL_HTTP_DURATION_COUNT,
        MODEL_HTTP_DURATION_BUCKET,
        MODEL_HTTP_REQUESTS,
        PROCESS_CPU,
        SYSTEM_MEMORY,
        SYSTEM_MEMORY_CGROUP_LIMITED,
        HEAP_USED,
        HEAP_MAX,
        HIKARI_ACTIVE,
        HIKARI_MAX,
        DEPENDENCY_REQUESTS,
    ] {
        if !series
            .iter()
            .any(|entry| entry.labels.get("__name__").map(String::as_str) == Some(metric))
        {
            return Err(PerSecondTelemetryError::MissingFamily(metric));
        }
    }
    Ok(())
}

fn validate_series_labels(
    labels: &BTreeMap<String, String>,
) -> Result<(), PerSecondTelemetryError> {
    if labels.get("application").map(String::as_str) != Some(ORDERS)
        || labels.get("job").map(String::as_str) != Some(ORDERS)
        || !labels
            .get("instance")
            .is_some_and(|value| !value.trim().is_empty())
        || !labels
            .get("__name__")
            .is_some_and(|name| METRIC_NAMES.contains(&name.as_str()))
    {
        return Err(PerSecondTelemetryError::InvalidResponse);
    }
    Ok(())
}

fn latest_utc_bucket(series: &[RawMatrixSeries]) -> Result<i64, PerSecondTelemetryError> {
    series
        .iter()
        .flat_map(|entry| entry.samples.iter().map(|sample| sample.timestamp_seconds))
        .map(utc_bucket)
        .collect::<Result<Vec<_>, _>>()?
        .into_iter()
        .max()
        .ok_or(PerSecondTelemetryError::MissingAdjacentScrapes)
}

fn adjacent_scrape_interval(
    series: &[RawMatrixSeries],
    end_bucket: i64,
) -> Result<ObservedScrapeInterval, PerSecondTelemetryError> {
    if end_bucket <= 0 {
        return Err(PerSecondTelemetryError::InvalidInterval);
    }
    let cpu = series_by_name(series, PROCESS_CPU);
    if cpu.len() != 1 {
        return Err(PerSecondTelemetryError::InvalidLabelSchema(PROCESS_CPU));
    }
    let end_timestamp = cpu[0]
        .samples
        .iter()
        .filter(|sample| utc_bucket(sample.timestamp_seconds).ok() == Some(end_bucket))
        .max_by(|left, right| left.timestamp_seconds.total_cmp(&right.timestamp_seconds))
        .map(|sample| sample.timestamp_seconds)
        .ok_or(PerSecondTelemetryError::MissingAdjacentScrapes)?;
    let start_timestamp = cpu[0]
        .samples
        .iter()
        .filter(|sample| utc_bucket(sample.timestamp_seconds).ok() == Some(end_bucket - 1))
        .max_by(|left, right| left.timestamp_seconds.total_cmp(&right.timestamp_seconds))
        .map(|sample| sample.timestamp_seconds)
        .ok_or(PerSecondTelemetryError::MissingAdjacentScrapes)?;
    let elapsed_seconds = end_timestamp - start_timestamp;
    if !elapsed_seconds.is_finite() || elapsed_seconds <= 0.0 {
        return Err(PerSecondTelemetryError::InvalidInterval);
    }
    for entry in series {
        if !entry
            .samples
            .iter()
            .any(|sample| sample.timestamp_seconds == start_timestamp)
            || !entry
                .samples
                .iter()
                .any(|sample| sample.timestamp_seconds == end_timestamp)
        {
            return Err(PerSecondTelemetryError::IncompleteScrape);
        }
    }
    Ok(ObservedScrapeInterval {
        start_timestamp_seconds: start_timestamp,
        end_timestamp_seconds: end_timestamp,
        elapsed_seconds,
        start_utc_bucket: end_bucket - 1,
        end_utc_bucket: end_bucket,
    })
}

fn utc_bucket(timestamp_seconds: f64) -> Result<i64, PerSecondTelemetryError> {
    let bucket = timestamp_seconds.floor();
    if !bucket.is_finite() || bucket < 0.0 || bucket > i64::MAX as f64 {
        return Err(PerSecondTelemetryError::InvalidInterval);
    }
    Ok(bucket as i64)
}

fn timestamp_millis(timestamp_seconds: f64) -> Result<i64, PerSecondTelemetryError> {
    let millis = timestamp_seconds * 1_000.0;
    if !millis.is_finite() || millis < 0.0 || millis > i64::MAX as f64 {
        return Err(PerSecondTelemetryError::InvalidInterval);
    }
    Ok(millis.round() as i64)
}

fn series_by_name<'a>(series: &'a [RawMatrixSeries], name: &str) -> Vec<&'a RawMatrixSeries> {
    series
        .iter()
        .filter(|entry| entry.labels.get("__name__").map(String::as_str) == Some(name))
        .collect()
}

fn value_at(series: &RawMatrixSeries, timestamp: f64) -> Result<f64, PerSecondTelemetryError> {
    series
        .samples
        .iter()
        .find(|sample| sample.timestamp_seconds == timestamp)
        .map(|sample| sample.value)
        .ok_or(PerSecondTelemetryError::IncompleteScrape)
}

fn label_key_without(labels: &BTreeMap<String, String>, excluded: &[&str]) -> SeriesKey {
    SeriesKey(
        labels
            .iter()
            .filter(|(name, _)| !excluded.contains(&name.as_str()))
            .map(|(name, value)| (name.clone(), value.clone()))
            .collect(),
    )
}

#[derive(Clone, Debug, Eq, Hash, Ord, PartialEq, PartialOrd)]
struct SeriesKey(Vec<(String, String)>);

fn http_request_deltas(
    series: &[RawMatrixSeries],
    start: f64,
    end: f64,
) -> Result<(f64, f64), PerSecondTelemetryError> {
    let timer_counts = series_by_name(series, MODEL_HTTP_DURATION_COUNT);
    if timer_counts.len() != 1 {
        return Err(PerSecondTelemetryError::InvalidLabelSchema(
            MODEL_HTTP_DURATION_COUNT,
        ));
    }
    validate_model_http_labels(&timer_counts[0].labels, MODEL_HTTP_DURATION_COUNT, None)?;
    let timer_before =
        non_negative_counter(MODEL_HTTP_DURATION_COUNT, value_at(timer_counts[0], start)?)?;
    let timer_after =
        non_negative_counter(MODEL_HTTP_DURATION_COUNT, value_at(timer_counts[0], end)?)?;
    let request_count = counter_delta(MODEL_HTTP_DURATION_COUNT, timer_before, timer_after)?;

    let request_counters = series_by_name(series, MODEL_HTTP_REQUESTS);
    if request_counters.len() != 2 {
        return Err(PerSecondTelemetryError::InvalidLabelSchema(
            MODEL_HTTP_REQUESTS,
        ));
    }
    let mut outcome_deltas = HashMap::with_capacity(2);
    for counter in request_counters {
        validate_model_http_labels(&counter.labels, MODEL_HTTP_REQUESTS, Some("outcome"))?;
        let outcome =
            counter
                .labels
                .get("outcome")
                .ok_or(PerSecondTelemetryError::InvalidLabelSchema(
                    MODEL_HTTP_REQUESTS,
                ))?;
        if !matches!(outcome.as_str(), "non_5xx" | "server_error") {
            return Err(PerSecondTelemetryError::InvalidLabelSchema(
                MODEL_HTTP_REQUESTS,
            ));
        }
        let before = non_negative_counter(MODEL_HTTP_REQUESTS, value_at(counter, start)?)?;
        let after = non_negative_counter(MODEL_HTTP_REQUESTS, value_at(counter, end)?)?;
        let delta = counter_delta(MODEL_HTTP_REQUESTS, before, after)?;
        if outcome_deltas.insert(outcome.as_str(), delta).is_some() {
            return Err(PerSecondTelemetryError::InvalidLabelSchema(
                MODEL_HTTP_REQUESTS,
            ));
        }
    }
    let non_5xx = outcome_deltas.get("non_5xx").copied().ok_or(
        PerSecondTelemetryError::InvalidLabelSchema(MODEL_HTTP_REQUESTS),
    )?;
    let server_error = outcome_deltas.get("server_error").copied().ok_or(
        PerSecondTelemetryError::InvalidLabelSchema(MODEL_HTTP_REQUESTS),
    )?;
    let counted_requests = non_5xx + server_error;
    if !counted_requests.is_finite() || counted_requests != request_count {
        return Err(PerSecondTelemetryError::InconsistentHttpMetrics);
    }
    Ok((request_count, server_error))
}

fn validate_model_http_labels(
    labels: &BTreeMap<String, String>,
    expected_metric: &'static str,
    additional_label: Option<&'static str>,
) -> Result<(), PerSecondTelemetryError> {
    let metric = labels
        .get("__name__")
        .map(String::as_str)
        .ok_or(PerSecondTelemetryError::InvalidResponse)?;
    let expected_len = 4 + usize::from(additional_label.is_some());
    if metric != expected_metric
        || labels.len() != expected_len
        || labels.get("application").map(String::as_str) != Some(ORDERS)
        || additional_label.is_some_and(|label| !labels.contains_key(label))
    {
        return Err(PerSecondTelemetryError::InvalidLabelSchema(expected_metric));
    }
    Ok(())
}

fn parse_bucket_boundary(value: &str) -> Result<f64, PerSecondTelemetryError> {
    if value == "+Inf" {
        return Ok(f64::INFINITY);
    }
    let value = value
        .parse::<f64>()
        .map_err(|_| PerSecondTelemetryError::InconsistentHistogram)?;
    if !value.is_finite() || value < 0.0 {
        return Err(PerSecondTelemetryError::InconsistentHistogram);
    }
    Ok(value)
}

fn histogram_quantile(
    quantile: f64,
    buckets: &[(f64, f64)],
) -> Result<f64, PerSecondTelemetryError> {
    let Some((last_upper, total_count)) = buckets.last().copied() else {
        return Err(PerSecondTelemetryError::InconsistentHistogram);
    };
    if buckets.len() < 2
        || !last_upper.is_infinite()
        || !total_count.is_finite()
        || total_count <= 0.0
    {
        return Err(PerSecondTelemetryError::NoHttpTraffic);
    }
    if buckets
        .windows(2)
        .any(|pair| pair[0].0 >= pair[1].0 || pair[0].1 > pair[1].1)
    {
        return Err(PerSecondTelemetryError::InconsistentHistogram);
    }
    let target = total_count * quantile;
    let mut lower_bound = 0.0;
    let mut lower_count = 0.0;
    for (upper_bound, cumulative_count) in buckets.iter().copied() {
        if target <= cumulative_count {
            if upper_bound.is_infinite() {
                return Ok(lower_bound);
            }
            let observations_in_bucket = cumulative_count - lower_count;
            if observations_in_bucket <= 0.0 {
                return Err(PerSecondTelemetryError::InconsistentHistogram);
            }
            let fraction = (target - lower_count) / observations_in_bucket;
            return Ok(lower_bound + (upper_bound - lower_bound) * fraction.clamp(0.0, 1.0));
        }
        lower_bound = upper_bound;
        lower_count = cumulative_count;
    }
    Err(PerSecondTelemetryError::InconsistentHistogram)
}

fn http_latency_quantiles(
    series: &[RawMatrixSeries],
    start: f64,
    end: f64,
    request_count: f64,
) -> Result<HistogramQuantiles, PerSecondTelemetryError> {
    let timer_count_series = series_by_name(series, MODEL_HTTP_DURATION_COUNT);
    if timer_count_series.len() != 1 {
        return Err(PerSecondTelemetryError::InvalidLabelSchema(
            MODEL_HTTP_DURATION_COUNT,
        ));
    }
    validate_model_http_labels(
        &timer_count_series[0].labels,
        MODEL_HTTP_DURATION_COUNT,
        None,
    )?;
    let timer_count_before = non_negative_counter(
        MODEL_HTTP_DURATION_COUNT,
        value_at(timer_count_series[0], start)?,
    )?;
    let timer_count_after = non_negative_counter(
        MODEL_HTTP_DURATION_COUNT,
        value_at(timer_count_series[0], end)?,
    )?;
    let mut buckets: BTreeMap<SeriesKey, Vec<(f64, f64)>> = BTreeMap::new();
    for bucket in series_by_name(series, MODEL_HTTP_DURATION_BUCKET) {
        validate_model_http_labels(&bucket.labels, MODEL_HTTP_DURATION_BUCKET, Some("le"))?;
        let route = label_key_without(&bucket.labels, &["__name__", "le"]);
        let bound = parse_bucket_boundary(bucket.labels.get("le").ok_or(
            PerSecondTelemetryError::InvalidLabelSchema(MODEL_HTTP_DURATION_BUCKET),
        )?)?;
        let previous = non_negative_counter(MODEL_HTTP_DURATION_BUCKET, value_at(bucket, start)?)?;
        let current = non_negative_counter(MODEL_HTTP_DURATION_BUCKET, value_at(bucket, end)?)?;
        if bound.is_infinite() && (previous != timer_count_before || current != timer_count_after) {
            return Err(PerSecondTelemetryError::InconsistentHistogram);
        }
        let delta = counter_delta(MODEL_HTTP_DURATION_BUCKET, previous, current)?;
        buckets.entry(route).or_default().push((bound, delta));
    }
    let mut combined: Vec<(f64, f64)> = Vec::new();
    for mut route_buckets in buckets.into_values() {
        route_buckets.sort_by(|left, right| left.0.total_cmp(&right.0));
        if route_buckets
            .windows(2)
            .any(|pair| pair[0].0 == pair[1].0 || pair[0].1 > pair[1].1)
            || !route_buckets
                .last()
                .is_some_and(|bucket| bucket.0.is_infinite())
        {
            return Err(PerSecondTelemetryError::InconsistentHistogram);
        }
        if combined.is_empty() {
            combined = route_buckets;
        } else {
            if combined.len() != route_buckets.len()
                || combined
                    .iter()
                    .zip(&route_buckets)
                    .any(|(left, right)| left.0 != right.0)
            {
                return Err(PerSecondTelemetryError::InconsistentHistogram);
            }
            for (left, right) in combined.iter_mut().zip(route_buckets) {
                left.1 += right.1;
            }
        }
    }
    if combined.last().map(|bucket| bucket.1) != Some(request_count) {
        return Err(PerSecondTelemetryError::InconsistentHistogram);
    }
    let p50_seconds = histogram_quantile(0.50, &combined)?;
    let p95_seconds = histogram_quantile(0.95, &combined)?;
    let p99_seconds = histogram_quantile(0.99, &combined)?;
    if p50_seconds > p95_seconds || p95_seconds > p99_seconds {
        return Err(PerSecondTelemetryError::InconsistentHistogram);
    }
    Ok(HistogramQuantiles {
        p50_seconds,
        p95_seconds,
        p99_seconds,
    })
}

fn dependency_failure_ratio(
    series: &[RawMatrixSeries],
    start: f64,
    end: f64,
) -> Result<f64, PerSecondTelemetryError> {
    let dependency_series = series_by_name(series, DEPENDENCY_REQUESTS);
    if dependency_series.len() != 2 {
        return Err(PerSecondTelemetryError::InvalidLabelSchema(
            DEPENDENCY_REQUESTS,
        ));
    }
    let mut deltas = HashMap::new();
    for counter in dependency_series {
        let allowed_labels = [
            "__name__",
            "application",
            "job",
            "instance",
            "dependency",
            "outcome",
        ];
        if counter.labels.len() != allowed_labels.len()
            || allowed_labels
                .iter()
                .any(|label| !counter.labels.contains_key(*label))
            || counter.labels.get("application").map(String::as_str) != Some(ORDERS)
            || counter.labels.get("dependency").map(String::as_str) != Some(PRODUCTS)
        {
            return Err(PerSecondTelemetryError::InvalidLabelSchema(
                DEPENDENCY_REQUESTS,
            ));
        }
        let outcome =
            counter
                .labels
                .get("outcome")
                .ok_or(PerSecondTelemetryError::InvalidLabelSchema(
                    DEPENDENCY_REQUESTS,
                ))?;
        if !matches!(outcome.as_str(), "success" | "failure") {
            return Err(PerSecondTelemetryError::InvalidLabelSchema(
                DEPENDENCY_REQUESTS,
            ));
        }
        let previous = non_negative_counter(DEPENDENCY_REQUESTS, value_at(counter, start)?)?;
        let current = non_negative_counter(DEPENDENCY_REQUESTS, value_at(counter, end)?)?;
        deltas.insert(
            outcome.as_str(),
            counter_delta(DEPENDENCY_REQUESTS, previous, current)?,
        );
    }
    let successes =
        deltas
            .get("success")
            .copied()
            .ok_or(PerSecondTelemetryError::InvalidLabelSchema(
                DEPENDENCY_REQUESTS,
            ))?;
    let failures =
        deltas
            .get("failure")
            .copied()
            .ok_or(PerSecondTelemetryError::InvalidLabelSchema(
                DEPENDENCY_REQUESTS,
            ))?;
    let attempts = successes + failures;
    if !attempts.is_finite() {
        return Err(PerSecondTelemetryError::InvalidLabelSchema(
            DEPENDENCY_REQUESTS,
        ));
    }
    if attempts <= 0.0 {
        return Err(PerSecondTelemetryError::NoDependencyAttempts);
    }
    Ok(failures / attempts)
}

fn single_gauge(
    series: &[RawMatrixSeries],
    name: &'static str,
    timestamp: f64,
    min: f64,
    max: f64,
) -> Result<f64, PerSecondTelemetryError> {
    let matching = series_by_name(series, name);
    if matching.len() != 1 {
        return Err(PerSecondTelemetryError::InvalidLabelSchema(name));
    }
    let entry = matching[0];
    if entry.labels.len() != 4 || !entry.labels.contains_key("application") {
        return Err(PerSecondTelemetryError::InvalidLabelSchema(name));
    }
    let value = value_at(entry, timestamp)?;
    if !value.is_finite() || value < min || value > max {
        return Err(PerSecondTelemetryError::InvalidGauge(name));
    }
    Ok(value)
}

fn hikari_pool_counts(
    series: &[RawMatrixSeries],
    timestamp: f64,
) -> Result<(f64, f64), PerSecondTelemetryError> {
    let active_series = series_by_name(series, HIKARI_ACTIVE);
    let maximum_series = series_by_name(series, HIKARI_MAX);
    if active_series.is_empty() || maximum_series.is_empty() {
        return Err(PerSecondTelemetryError::MissingFamily(HIKARI_ACTIVE));
    }
    let active: HashMap<_, _> = active_series
        .iter()
        .map(|entry| {
            let key = pool_label_key(entry, HIKARI_ACTIVE)?;
            let value = non_negative_counter(HIKARI_ACTIVE, value_at(entry, timestamp)?)?;
            Ok((key, value))
        })
        .collect::<Result<_, PerSecondTelemetryError>>()?;
    let maximum: HashMap<_, _> = maximum_series
        .iter()
        .map(|entry| {
            let key = pool_label_key(entry, HIKARI_MAX)?;
            let value = non_negative_counter(HIKARI_MAX, value_at(entry, timestamp)?)?;
            if value <= 0.0 {
                return Err(PerSecondTelemetryError::InvalidGauge(HIKARI_MAX));
            }
            Ok((key, value))
        })
        .collect::<Result<_, PerSecondTelemetryError>>()?;
    if active.len() != active_series.len()
        || maximum.len() != maximum_series.len()
        || active.len() != maximum.len()
        || active.keys().any(|key| !maximum.contains_key(key))
    {
        return Err(PerSecondTelemetryError::InvalidLabelSchema(HIKARI_ACTIVE));
    }
    let active_total = active.values().sum::<f64>();
    let maximum_total = maximum.values().sum::<f64>();
    if !active_total.is_finite()
        || !maximum_total.is_finite()
        || maximum_total <= 0.0
        || active_total > maximum_total
    {
        return Err(PerSecondTelemetryError::InvalidGauge(HIKARI_ACTIVE));
    }
    Ok((active_total, maximum_total))
}

fn pool_label_key(
    entry: &RawMatrixSeries,
    metric: &'static str,
) -> Result<SeriesKey, PerSecondTelemetryError> {
    if entry.labels.len() != 5
        || !entry.labels.contains_key("application")
        || !entry.labels.contains_key("pool")
        || entry.labels.get("__name__").map(String::as_str) != Some(metric)
    {
        return Err(PerSecondTelemetryError::InvalidLabelSchema(metric));
    }
    Ok(label_key_without(&entry.labels, &["__name__"]))
}

fn non_negative_counter(name: &'static str, value: f64) -> Result<f64, PerSecondTelemetryError> {
    if !value.is_finite() || value < 0.0 {
        return Err(PerSecondTelemetryError::CounterReset(name));
    }
    Ok(value)
}

fn counter_delta(
    name: &'static str,
    previous: f64,
    current: f64,
) -> Result<f64, PerSecondTelemetryError> {
    if current < previous {
        return Err(PerSecondTelemetryError::CounterReset(name));
    }
    Ok(current - previous)
}

#[derive(serde::Deserialize)]
struct PrometheusResponse {
    status: String,
    #[serde(default)]
    data: Option<PrometheusData>,
}

#[derive(serde::Deserialize)]
struct PrometheusData {
    #[serde(rename = "resultType")]
    result_type: String,
    result: Vec<PrometheusResult>,
}

#[derive(serde::Deserialize)]
struct PrometheusResult {
    #[serde(default)]
    metric: BTreeMap<String, String>,
    values: Vec<[serde_json::Value; 2]>,
}

#[cfg(test)]
mod tests {
    use std::collections::BTreeMap;

    use super::{
        DEPENDENCY_REQUESTS, DatabasePoolOccupancySource, HEAP_MAX, HEAP_USED, HIKARI_ACTIVE,
        HIKARI_MAX, MODEL_HTTP_DURATION_BUCKET, MODEL_HTTP_DURATION_COUNT, MODEL_HTTP_REQUESTS,
        PROCESS_CPU, PerSecondTelemetryError, RawMatrixSample, SYSTEM_MEMORY as MEMORY_RATIO,
        SYSTEM_MEMORY_CGROUP_LIMITED as MEMORY_PROVENANCE, build_orders_bundle,
        build_orders_bundle_for_second, parse_prometheus_matrix,
    };

    const START: f64 = 1_700_000_000.1;
    const END: f64 = 1_700_000_001.1;

    fn metric_name(name: &str) -> BTreeMap<String, String> {
        BTreeMap::from([
            ("__name__".to_owned(), name.to_owned()),
            ("application".to_owned(), "microservices-orders".to_owned()),
            ("job".to_owned(), "microservices-orders".to_owned()),
            ("instance".to_owned(), "127.0.0.1:18083".to_owned()),
        ])
    }

    fn series(
        name: &str,
        mut labels: BTreeMap<String, String>,
        before: f64,
        after: f64,
    ) -> serde_json::Value {
        labels.extend(metric_name(name));
        serde_json::json!({
            "metric": labels,
            "values": [[START, before.to_string()], [END, after.to_string()]],
        })
    }

    fn model_http_outcome_labels(outcome: &str) -> BTreeMap<String, String> {
        BTreeMap::from([("outcome".to_owned(), outcome.to_owned())])
    }

    fn matrix_body(include_5xx: bool) -> Vec<u8> {
        let mut result = vec![
            series(PROCESS_CPU, BTreeMap::new(), 0.4, 0.6),
            series(MEMORY_RATIO, BTreeMap::new(), 0.5, 0.7),
            series(MEMORY_PROVENANCE, BTreeMap::new(), 1.0, 1.0),
            series(HEAP_USED, BTreeMap::new(), 100.0, 150.0),
            series(HEAP_MAX, BTreeMap::new(), 1_000.0, 1_000.0),
            series(
                HIKARI_ACTIVE,
                BTreeMap::from([("pool".to_owned(), "orders".to_owned())]),
                1.0,
                2.0,
            ),
            series(
                HIKARI_MAX,
                BTreeMap::from([("pool".to_owned(), "orders".to_owned())]),
                10.0,
                10.0,
            ),
            series(
                DEPENDENCY_REQUESTS,
                BTreeMap::from([
                    ("dependency".to_owned(), "microservices-products".to_owned()),
                    ("outcome".to_owned(), "success".to_owned()),
                ]),
                100.0,
                104.0,
            ),
            series(
                DEPENDENCY_REQUESTS,
                BTreeMap::from([
                    ("dependency".to_owned(), "microservices-products".to_owned()),
                    ("outcome".to_owned(), "failure".to_owned()),
                ]),
                5.0,
                6.0,
            ),
        ];
        let server_errors = if include_5xx { 2.0 } else { 0.0 };
        let total = 110.0 + server_errors;
        result.push(series(
            MODEL_HTTP_DURATION_COUNT,
            BTreeMap::new(),
            100.0,
            total,
        ));
        result.push(series(
            MODEL_HTTP_REQUESTS,
            model_http_outcome_labels("non_5xx"),
            100.0,
            110.0,
        ));
        result.push(series(
            MODEL_HTTP_REQUESTS,
            model_http_outcome_labels("server_error"),
            0.0,
            server_errors,
        ));
        for (le, before, after) in [
            ("0.1", 60.0, if include_5xx { 67.0 } else { 66.0 }),
            ("0.5", 90.0, if include_5xx { 101.0 } else { 99.0 }),
            ("+Inf", 100.0, total),
        ] {
            result.push(series(
                MODEL_HTTP_DURATION_BUCKET,
                BTreeMap::from([("le".to_owned(), le.to_owned())]),
                before,
                after,
            ));
        }
        serde_json::to_vec(&serde_json::json!({
            "status": "success",
            "data": {"resultType": "matrix", "result": result},
        }))
        .unwrap()
    }

    fn append_third_scrape(series: &mut [super::RawMatrixSeries]) {
        let third_timestamp = END + 1.0;
        for entry in series {
            let name = entry.labels.get("__name__").map(String::as_str);
            let value = match name {
                Some(PROCESS_CPU) => 0.8,
                Some(MEMORY_RATIO) => 0.8,
                Some(MEMORY_PROVENANCE) => 1.0,
                Some(HEAP_USED) => 200.0,
                Some(HEAP_MAX) => 1_000.0,
                Some(HIKARI_ACTIVE) => 3.0,
                Some(HIKARI_MAX) => 10.0,
                Some(DEPENDENCY_REQUESTS) => {
                    match entry.labels.get("outcome").map(String::as_str) {
                        Some("success") => 108.0,
                        Some("failure") => 7.0,
                        _ => unreachable!(),
                    }
                }
                Some(MODEL_HTTP_DURATION_COUNT) => 124.0,
                Some(MODEL_HTTP_REQUESTS) => {
                    match entry.labels.get("outcome").map(String::as_str) {
                        Some("non_5xx") => 120.0,
                        Some("server_error") => 4.0,
                        _ => unreachable!(),
                    }
                }
                Some(MODEL_HTTP_DURATION_BUCKET) => {
                    match entry.labels.get("le").map(String::as_str) {
                        Some("0.1") => 74.0,
                        Some("0.5") => 112.0,
                        Some("+Inf") => 124.0,
                        _ => unreachable!(),
                    }
                }
                _ => unreachable!(),
            };
            entry.samples.push(RawMatrixSample {
                timestamp_seconds: third_timestamp,
                value,
            });
        }
    }

    #[test]
    fn parses_raw_prometheus_matrix_timestamps_and_rejects_non_finite_values() {
        let series = parse_prometheus_matrix(&matrix_body(true)).unwrap();
        assert_eq!(series.len(), 15);
        assert_eq!(series[0].samples[0].timestamp_seconds, START);
        assert_eq!(series[0].samples[1].timestamp_seconds, END);

        let invalid = br#"{"status":"success","data":{"resultType":"matrix","result":[{"metric":{"__name__":"process_cpu_usage","application":"microservices-orders","job":"microservices-orders","instance":"127.0.0.1:18083"},"values":[[1700000000,"NaN"]]}]}}"#;
        assert_eq!(
            parse_prometheus_matrix(invalid),
            Err(PerSecondTelemetryError::InvalidResponse)
        );
    }

    #[test]
    fn accepts_real_scrape_transport_labels_without_combining_targets() {
        let bytes = include_bytes!(concat!(
            env!("CARGO_MANIFEST_DIR"),
            "/tests/fixtures/stage003-orders-real-matrix.json"
        ));
        let mut series = parse_prometheus_matrix(bytes).expect("recorded Prometheus matrix");
        let bundle = build_orders_bundle_for_second(&series, 1_795_574_401)
            .expect("real target metadata is accepted");
        assert_eq!(bundle.service.requests_per_second, Some(2.0));
        assert_eq!(bundle.service.http5xx_rate, Some(0.0));
        assert_eq!(bundle.pool.source, DatabasePoolOccupancySource::Hikari);
        assert_eq!(bundle.interval.elapsed_seconds, 1.0);

        series[0]
            .labels
            .insert("instance".into(), "127.0.0.1:18084".into());
        assert_eq!(
            build_orders_bundle_for_second(&series, 1_795_574_401),
            Err(PerSecondTelemetryError::InvalidResponse)
        );
    }

    #[test]
    fn derives_orders_rates_quantiles_and_ratios_from_adjacent_real_scrapes() {
        let series = parse_prometheus_matrix(&matrix_body(true)).unwrap();
        let bundle = build_orders_bundle(&series).unwrap();
        assert_eq!(bundle.interval.elapsed_seconds, END - START);
        assert_eq!(
            bundle.interval.start_utc_bucket + 1,
            bundle.interval.end_utc_bucket
        );
        assert!(
            (bundle.service.requests_per_second.unwrap() - 12.0 / bundle.interval.elapsed_seconds)
                .abs()
                < 1e-9
        );
        assert!((bundle.service.http5xx_rate.unwrap() - (2.0 / 12.0)).abs() < 1e-9);
        assert!((bundle.http5xx_failures.failures_per_second - 2.0 / (END - START)).abs() < 1e-9);
        assert!((bundle.service.jvm_heap_usage_ratio.unwrap() - 0.15).abs() < 1e-9);
        assert_eq!(bundle.pool.source, DatabasePoolOccupancySource::Hikari);
        assert_eq!(bundle.pool.active_ratio, 0.2);
        assert_eq!(bundle.dependency.failure_ratio, 0.2);
        assert!(bundle.system_memory_cgroup_limited);
    }

    #[test]
    fn absent_5xx_is_zero_only_when_complete_count_and_bucket_families_show_only_success() {
        let series = parse_prometheus_matrix(&matrix_body(false)).unwrap();
        let server_errors = series
            .iter()
            .find(|entry| {
                entry.labels.get("__name__").map(String::as_str) == Some(MODEL_HTTP_REQUESTS)
                    && entry.labels.get("outcome").map(String::as_str) == Some("server_error")
            })
            .unwrap();
        assert_eq!(server_errors.samples[0].value, 0.0);
        assert_eq!(server_errors.samples[1].value, 0.0);
        let bundle = build_orders_bundle(&series).unwrap();
        assert_eq!(bundle.http5xx_failures.failures_per_second, 0.0);
        assert_eq!(bundle.service.http5xx_rate, Some(0.0));
    }

    #[test]
    fn first_503_uses_preinitialized_counter_and_retains_the_prior_scrape_window() {
        let mut series = parse_prometheus_matrix(&matrix_body(false)).unwrap();
        let server_errors = series
            .iter_mut()
            .find(|entry| {
                entry.labels.get("__name__").map(String::as_str) == Some(MODEL_HTTP_REQUESTS)
                    && entry.labels.get("outcome").map(String::as_str) == Some("server_error")
            })
            .unwrap();
        assert_eq!(server_errors.samples[0].value, 0.0);
        server_errors.samples[1].value = 1.0;

        let timer_count = series
            .iter_mut()
            .find(|entry| {
                entry.labels.get("__name__").map(String::as_str) == Some(MODEL_HTTP_DURATION_COUNT)
            })
            .unwrap();
        timer_count.samples[0].value = 0.0;
        timer_count.samples[1].value = 1.0;

        let non_5xx = series
            .iter_mut()
            .find(|entry| {
                entry.labels.get("__name__").map(String::as_str) == Some(MODEL_HTTP_REQUESTS)
                    && entry.labels.get("outcome").map(String::as_str) == Some("non_5xx")
            })
            .unwrap();
        non_5xx.samples[0].value = 0.0;
        non_5xx.samples[1].value = 0.0;

        let infinity_bucket = series
            .iter_mut()
            .find(|entry| {
                entry.labels.get("__name__").map(String::as_str) == Some(MODEL_HTTP_DURATION_BUCKET)
                    && entry.labels.get("le").map(String::as_str) == Some("+Inf")
            })
            .unwrap();
        infinity_bucket.samples[0].value = 0.0;
        infinity_bucket.samples[1].value = 1.0;
        for finite_bucket in series.iter_mut().filter(|entry| {
            entry.labels.get("__name__").map(String::as_str) == Some(MODEL_HTTP_DURATION_BUCKET)
                && entry.labels.get("le").map(String::as_str) != Some("+Inf")
        }) {
            finite_bucket.samples[0].value = 0.0;
            finite_bucket.samples[1].value = finite_bucket.samples[0].value;
        }

        let bundle = build_orders_bundle(&series).unwrap();
        assert_eq!(bundle.interval.start_timestamp_seconds, START);
        assert_eq!(bundle.interval.end_timestamp_seconds, END);
        assert!((bundle.service.requests_per_second.unwrap() - 1.0 / (END - START)).abs() < 1e-9);
        assert_eq!(bundle.service.http5xx_rate, Some(1.0));
    }

    #[test]
    fn rejects_zero_http_denominator_and_incompatible_model_outcome() {
        let mut no_traffic = parse_prometheus_matrix(&matrix_body(true)).unwrap();
        for entry in &mut no_traffic {
            if entry.labels.get("__name__").is_some_and(|name| {
                name == MODEL_HTTP_DURATION_COUNT
                    || name == MODEL_HTTP_DURATION_BUCKET
                    || name == MODEL_HTTP_REQUESTS
            }) {
                entry.samples[1].value = entry.samples[0].value;
            }
        }
        assert_eq!(
            build_orders_bundle(&no_traffic),
            Err(PerSecondTelemetryError::NoHttpTraffic)
        );

        let mut invalid_outcome = parse_prometheus_matrix(&matrix_body(true)).unwrap();
        invalid_outcome
            .iter_mut()
            .find(|entry| {
                entry.labels.get("__name__").map(String::as_str) == Some(MODEL_HTTP_REQUESTS)
                    && entry.labels.get("outcome").map(String::as_str) == Some("non_5xx")
            })
            .unwrap()
            .labels
            .insert("outcome".to_owned(), "other".to_owned());
        assert!(matches!(
            build_orders_bundle(&invalid_outcome),
            Err(PerSecondTelemetryError::InvalidLabelSchema(
                MODEL_HTTP_REQUESTS
            ))
        ));
    }

    #[test]
    fn requested_utc_bucket_is_used_without_substituting_a_newer_bucket() {
        let mut series = parse_prometheus_matrix(&matrix_body(true)).unwrap();
        append_third_scrape(&mut series);
        let end_bucket = END.floor() as i64;
        let bundle = build_orders_bundle_for_second(&series, end_bucket).unwrap();
        assert_eq!(bundle.interval.end_utc_bucket, end_bucket);
        assert_eq!(bundle.interval.end_timestamp_seconds, END);
        let newer = build_orders_bundle_for_second(&series, end_bucket + 1).unwrap();
        assert_eq!(newer.interval.end_timestamp_seconds, END + 1.0);
        assert_eq!(
            build_orders_bundle_for_second(&series, end_bucket + 2),
            Err(PerSecondTelemetryError::MissingAdjacentScrapes)
        );
        assert_eq!(
            build_orders_bundle_for_second(&series, end_bucket - 1),
            Err(PerSecondTelemetryError::MissingAdjacentScrapes)
        );
    }

    #[test]
    fn rejects_unknown_whole_heap_maximum_instead_of_using_a_pool_sentinel() {
        let mut series = parse_prometheus_matrix(&matrix_body(true)).unwrap();
        let heap_max = series
            .iter_mut()
            .find(|entry| entry.labels.get("__name__").map(String::as_str) == Some(HEAP_MAX))
            .unwrap();
        heap_max
            .samples
            .iter_mut()
            .for_each(|sample| sample.value = -1.0);
        assert_eq!(
            build_orders_bundle(&series),
            Err(PerSecondTelemetryError::NoKnownHeapMax)
        );
    }

    #[test]
    fn rejects_zero_denominators_counter_resets_and_non_adjacent_scrapes() {
        let mut series = parse_prometheus_matrix(&matrix_body(true)).unwrap();
        let dependency_failure = series
            .iter_mut()
            .find(|entry| {
                entry.labels.get("__name__").map(String::as_str) == Some(DEPENDENCY_REQUESTS)
                    && entry.labels.get("outcome").map(String::as_str) == Some("failure")
            })
            .unwrap();
        dependency_failure.samples[1].value = dependency_failure.samples[0].value;
        let dependency_success = series
            .iter_mut()
            .find(|entry| {
                entry.labels.get("__name__").map(String::as_str) == Some(DEPENDENCY_REQUESTS)
                    && entry.labels.get("outcome").map(String::as_str) == Some("success")
            })
            .unwrap();
        dependency_success.samples[1].value = dependency_success.samples[0].value;
        assert_eq!(
            build_orders_bundle(&series),
            Err(PerSecondTelemetryError::NoDependencyAttempts)
        );

        let mut reset = parse_prometheus_matrix(&matrix_body(true)).unwrap();
        reset
            .iter_mut()
            .find(|entry| {
                entry.labels.get("__name__").map(String::as_str) == Some(MODEL_HTTP_REQUESTS)
                    && entry.labels.get("outcome").map(String::as_str) == Some("non_5xx")
            })
            .unwrap()
            .samples[1]
            .value = 1.0;
        assert!(matches!(
            build_orders_bundle(&reset),
            Err(PerSecondTelemetryError::CounterReset(MODEL_HTTP_REQUESTS))
        ));

        let mut gap = parse_prometheus_matrix(&matrix_body(true)).unwrap();
        for entry in &mut gap {
            entry.samples[1].timestamp_seconds += 1.0;
        }
        assert!(matches!(
            build_orders_bundle(&gap),
            Err(PerSecondTelemetryError::MissingAdjacentScrapes)
        ));
    }
}
