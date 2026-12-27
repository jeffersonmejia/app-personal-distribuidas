use std::{
    collections::{BTreeMap, HashMap},
    sync::{Arc, RwLock},
    time::{Duration, SystemTime, UNIX_EPOCH},
};

use serde::Deserialize;
use serde_json::Value;
use tokio::{sync::Semaphore, task::JoinHandle, time::MissedTickBehavior};

use crate::features::incidents::application::ports::IncidentMetrics;
use crate::features::observability::{
    application::ports::{TelemetryReadError, TelemetrySnapshotSource},
    domain::{
        MetricPoint, ObservationState, STALE_AFTER_MS, ServiceTopology, TelemetryOverview,
        TelemetrySnapshot, collection_state, default_service_nodes, default_topology_edges,
        error_rate, heap_usage_ratio, latency_milliseconds, max_metric, service_state,
    },
};

use super::prometheus::{
    InstantMetric, LatencyQuantile, PrometheusAuth, PrometheusEndpoint, PrometheusOperation,
    RangeAggregation, RangeMetric, RangeWindow,
};

const MAX_RESPONSE_BYTES: usize = 2 * 1024 * 1024;
const MAX_CONCURRENT_QUERIES: usize = 4;
const HISTORY_SECONDS: i64 = 30 * 60;
const HISTORY_STEP_SECONDS: u64 = 3;
const RECOVERY_NOT_IMPLEMENTED: &str = "NOT_IMPLEMENTED";
const CONTAINER_RUNTIME_STALE_AFTER_MS: i64 = 3_000;

pub use crate::features::observability::domain::telemetry_signals::{
    ContainerRuntimeSample, DatabasePoolOccupancy, DatabasePoolOccupancySource,
    DependencyFailureRatio,
};

#[derive(Clone, Debug, Default)]
struct DatabasePoolOccupancyCache {
    available: bool,
    collected_at_unix_ms: Option<i64>,
    values: Vec<DatabasePoolOccupancy>,
}

impl DatabasePoolOccupancyCache {
    fn fresh_values(&self, now: i64) -> Result<Vec<DatabasePoolOccupancy>, TelemetryReadError> {
        if !self.available
            || self
                .collected_at_unix_ms
                .is_none_or(|at| at > now || now.saturating_sub(at) > STALE_AFTER_MS)
        {
            return Err(TelemetryReadError::Unavailable);
        }
        let fresh: Vec<_> = self
            .values
            .iter()
            .filter(|sample| {
                sample.observed_at_unix_ms <= now
                    && now.saturating_sub(sample.observed_at_unix_ms) <= STALE_AFTER_MS
            })
            .cloned()
            .collect();
        if !self.values.is_empty() && fresh.is_empty() {
            return Err(TelemetryReadError::Unavailable);
        }
        Ok(fresh)
    }
}

#[derive(Clone, Debug, Default)]
struct DependencyFailureRatioCache {
    available: bool,
    collected_at_unix_ms: Option<i64>,
    values: Vec<DependencyFailureRatio>,
}

impl DependencyFailureRatioCache {
    fn fresh_values(&self, now: i64) -> Result<Vec<DependencyFailureRatio>, TelemetryReadError> {
        if !self.available
            || self
                .collected_at_unix_ms
                .is_none_or(|at| at > now || now.saturating_sub(at) > STALE_AFTER_MS)
        {
            return Err(TelemetryReadError::Unavailable);
        }
        let fresh: Vec<_> = self
            .values
            .iter()
            .filter(|sample| {
                sample.observed_at_unix_ms <= now
                    && now.saturating_sub(sample.observed_at_unix_ms) <= STALE_AFTER_MS
            })
            .cloned()
            .collect();
        if !self.values.is_empty() && fresh.is_empty() {
            return Err(TelemetryReadError::Unavailable);
        }
        Ok(fresh)
    }
}

#[derive(Clone, Debug, Default)]
struct ContainerRuntimeCache {
    available: bool,
    collected_at_unix_ms: Option<i64>,
    values: Vec<ContainerRuntimeSample>,
}

impl ContainerRuntimeCache {
    fn fresh_values(&self, now: i64) -> Result<Vec<ContainerRuntimeSample>, TelemetryReadError> {
        if !self.available
            || self.collected_at_unix_ms.is_none_or(|at| {
                at > now || now.saturating_sub(at) > CONTAINER_RUNTIME_STALE_AFTER_MS
            })
        {
            return Err(TelemetryReadError::Unavailable);
        }
        let fresh: Vec<_> = self
            .values
            .iter()
            .filter(|sample| {
                sample.observed_at_unix_ms <= now
                    && now.saturating_sub(sample.observed_at_unix_ms)
                        <= CONTAINER_RUNTIME_STALE_AFTER_MS
            })
            .cloned()
            .collect();
        if !self.values.is_empty() && fresh.is_empty() {
            return Err(TelemetryReadError::Unavailable);
        }
        Ok(fresh)
    }
}

#[derive(Clone, Debug)]
pub struct PrometheusHttpConfig {
    pub connect_timeout: Duration,
    pub request_timeout: Duration,
    /// Snapshot sampling interval used by the diagnosis and prediction windows.
    pub snapshot_interval: Duration,
    /// Slower refresh interval for history and database counters.
    pub aggregate_interval: Duration,
    pub max_response_bytes: usize,
}

impl Default for PrometheusHttpConfig {
    fn default() -> Self {
        Self {
            connect_timeout: Duration::from_secs(1),
            request_timeout: Duration::from_secs(3),
            snapshot_interval: Duration::from_secs(1),
            aggregate_interval: Duration::from_secs(3),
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

#[derive(Clone, Copy, Debug, PartialEq)]
pub struct OrderCreateBusinessCounters {
    pub successes: f64,
    pub failures: f64,
    pub observed_at_unix_ms: i64,
}

#[derive(Clone)]
pub struct PrometheusHttpAdapter {
    endpoint: PrometheusEndpoint,
    client: reqwest::Client,
    config: PrometheusHttpConfig,
    query_slots: Arc<Semaphore>,
    latest: Arc<RwLock<Option<TelemetrySnapshot>>>,
    database_pool_occupancy: Arc<RwLock<DatabasePoolOccupancyCache>>,
    dependency_failure_ratios: Arc<RwLock<DependencyFailureRatioCache>>,
    container_runtime: Arc<RwLock<ContainerRuntimeCache>>,
    incident_metrics: Arc<dyn IncidentMetrics>,
}

impl PrometheusHttpAdapter {
    pub fn new(
        endpoint: PrometheusEndpoint,
        config: PrometheusHttpConfig,
        incident_metrics: Arc<dyn IncidentMetrics>,
    ) -> Result<Self, PrometheusHttpError> {
        if config.connect_timeout.is_zero()
            || config.request_timeout.is_zero()
            || config.snapshot_interval.is_zero()
            || config.aggregate_interval.is_zero()
            || config.max_response_bytes == 0
            || config.max_response_bytes > MAX_RESPONSE_BYTES
        {
            return Err(PrometheusHttpError::InvalidConfig);
        }

        let mut builder = reqwest::Client::builder()
            .connect_timeout(config.connect_timeout)
            .timeout(config.request_timeout)
            .redirect(reqwest::redirect::Policy::none());
        if let Some(ca_path) = endpoint.ca_cert_file() {
            let pem =
                std::fs::read(ca_path).map_err(|_| PrometheusHttpError::ClientConfiguration)?;
            let cert = reqwest::Certificate::from_pem(&pem)
                .map_err(|_| PrometheusHttpError::ClientConfiguration)?;
            builder = builder.add_root_certificate(cert);
        }
        let client = builder
            .build()
            .map_err(|_| PrometheusHttpError::ClientConfiguration)?;

        Ok(Self {
            endpoint,
            client,
            config,
            query_slots: Arc::new(Semaphore::new(MAX_CONCURRENT_QUERIES)),
            latest: Arc::new(RwLock::new(Some(unknown_snapshot()))),
            database_pool_occupancy: Arc::new(RwLock::new(DatabasePoolOccupancyCache::default())),
            dependency_failure_ratios: Arc::new(
                RwLock::new(DependencyFailureRatioCache::default()),
            ),
            container_runtime: Arc::new(RwLock::new(ContainerRuntimeCache::default())),
            incident_metrics,
        })
    }

    /// Returns only fresh, same-source active/max pool samples. A successful
    /// scrape with no pool metrics returns an empty vector; unavailable or stale
    /// source data returns `TelemetryReadError::Unavailable`.
    pub fn latest_database_pool_occupancy(
        &self,
    ) -> Result<Vec<DatabasePoolOccupancy>, TelemetryReadError> {
        let now_unix_ms = SystemTime::now()
            .duration_since(UNIX_EPOCH)
            .map_err(|_| TelemetryReadError::Unavailable)?
            .as_millis();
        let now_unix_ms =
            i64::try_from(now_unix_ms).map_err(|_| TelemetryReadError::Unavailable)?;
        let cache = self
            .database_pool_occupancy
            .read()
            .map_err(|_| TelemetryReadError::Unavailable)?;
        cache.fresh_values(now_unix_ms)
    }

    /// Returns fresh dependency failure ratios, preserving an empty successful
    /// Prometheus result as distinct from unavailable or stale telemetry.
    pub fn latest_dependency_failure_ratios(
        &self,
    ) -> Result<Vec<DependencyFailureRatio>, TelemetryReadError> {
        let now_unix_ms = SystemTime::now()
            .duration_since(UNIX_EPOCH)
            .map_err(|_| TelemetryReadError::Unavailable)?
            .as_millis();
        let now_unix_ms =
            i64::try_from(now_unix_ms).map_err(|_| TelemetryReadError::Unavailable)?;
        let cache = self
            .dependency_failure_ratios
            .read()
            .map_err(|_| TelemetryReadError::Unavailable)?;
        cache.fresh_values(now_unix_ms)
    }

    /// Reads the real, passive Orders create-operation counters and their scrape
    /// timestamps. Missing or partially scraped metrics stay unknown.
    pub async fn latest_order_create_business_counters(
        &self,
    ) -> Result<Option<OrderCreateBusinessCounters>, PrometheusHttpError> {
        let now_seconds = SystemTime::now()
            .duration_since(UNIX_EPOCH)
            .map_err(|_| PrometheusHttpError::ClockUnavailable)?
            .as_secs();
        let now_seconds =
            i64::try_from(now_seconds).map_err(|_| PrometheusHttpError::ClockUnavailable)?;
        let (successes, failures, success_observed_at, failure_observed_at) = tokio::join!(
            self.query_vector(
                InstantMetric::MicroservicesOrdersOrderCreateSuccessCount,
                now_seconds,
            ),
            self.query_vector(
                InstantMetric::MicroservicesOrdersOrderCreateFailureCount,
                now_seconds,
            ),
            self.query_vector(
                InstantMetric::MicroservicesOrdersOrderCreateSuccessObservedAt,
                now_seconds,
            ),
            self.query_vector(
                InstantMetric::MicroservicesOrdersOrderCreateFailureObservedAt,
                now_seconds,
            ),
        );
        let (successes, failures, success_observed_at, failure_observed_at) = match (
            successes,
            failures,
            success_observed_at,
            failure_observed_at,
        ) {
            (Ok(successes), Ok(failures), Ok(success_at), Ok(failure_at)) => {
                (successes, failures, success_at, failure_at)
            }
            _ => return Err(PrometheusHttpError::RequestFailed),
        };
        let (Some(successes), Some(failures), Some(success_at), Some(failure_at)) = (
            single_counter_value(&successes),
            single_counter_value(&failures),
            single_counter_value(&success_observed_at),
            single_counter_value(&failure_observed_at),
        ) else {
            return Ok(None);
        };
        if successes < 0.0 || failures < 0.0 || success_at < 0.0 || failure_at < 0.0 {
            return Err(PrometheusHttpError::InvalidResponse);
        }
        let success_at_ms = (success_at * 1_000.0) as i64;
        let failure_at_ms = (failure_at * 1_000.0) as i64;
        Ok(Some(OrderCreateBusinessCounters {
            successes,
            failures,
            observed_at_unix_ms: success_at_ms.min(failure_at_ms),
        }))
    }

    /// Returns container state reported by the allowlisted local observer only
    /// while the observer timestamp and collector cache are within three seconds.
    pub fn latest_container_runtime_samples(
        &self,
    ) -> Result<Vec<ContainerRuntimeSample>, TelemetryReadError> {
        let now_unix_ms = SystemTime::now()
            .duration_since(UNIX_EPOCH)
            .map_err(|_| TelemetryReadError::Unavailable)?
            .as_millis();
        let now_unix_ms =
            i64::try_from(now_unix_ms).map_err(|_| TelemetryReadError::Unavailable)?;
        let cache = self
            .container_runtime
            .read()
            .map_err(|_| TelemetryReadError::Unavailable)?;
        cache.fresh_values(now_unix_ms)
    }

    /// Starts a bounded polling loop. The source serves the latest completed snapshot
    /// synchronously to application code while network I/O remains asynchronous.
    pub fn start_polling(&self) -> JoinHandle<()> {
        let adapter = self.clone();
        let history_adapter = Self {
            query_slots: Arc::new(Semaphore::new(MAX_CONCURRENT_QUERIES)),
            ..self.clone()
        };
        let counts_adapter = self.clone();
        let dependency_adapter = self.clone();
        tokio::spawn(async move {
            let history_loop = async move {
                let mut interval = tokio::time::interval(history_adapter.config.aggregate_interval);
                interval.set_missed_tick_behavior(MissedTickBehavior::Skip);
                loop {
                    interval.tick().await;
                    if let Err(error) = history_adapter.refresh_history().await {
                        tracing::warn!(?error, "Prometheus history collection failed");
                    }
                }
            };
            let counts_loop = async move {
                let mut interval = tokio::time::interval(counts_adapter.config.aggregate_interval);
                interval.set_missed_tick_behavior(MissedTickBehavior::Skip);
                loop {
                    interval.tick().await;
                    let counts = tokio::time::timeout(
                        counts_adapter.config.request_timeout,
                        counts_adapter.incident_metrics.counts(),
                    )
                    .await
                    .ok()
                    .and_then(Result::ok);
                    if let Ok(mut latest) = counts_adapter.latest.write()
                        && let Some(snapshot) = latest.as_mut()
                    {
                        snapshot.overview.active_incident_count =
                            counts.as_ref().map(|value| value.active);
                        snapshot.overview.resolved_incident_count_24h =
                            counts.as_ref().map(|value| value.resolved_24h);
                    }
                }
            };
            let dependency_loop = async move {
                let mut interval =
                    tokio::time::interval(dependency_adapter.config.aggregate_interval);
                interval.set_missed_tick_behavior(MissedTickBehavior::Skip);
                loop {
                    interval.tick().await;
                    if let Err(error) = dependency_adapter.refresh_dependency_failure_ratios().await
                    {
                        tracing::warn!(?error, "Prometheus dependency ratio collection failed");
                    }
                }
            };
            let snapshot_loop = async move {
                let mut interval = tokio::time::interval(adapter.config.snapshot_interval);
                interval.set_missed_tick_behavior(MissedTickBehavior::Skip);
                loop {
                    interval.tick().await;
                    match adapter.collect_snapshot().await {
                        Ok(mut snapshot) => {
                            if let Ok(mut latest) = adapter.latest.write() {
                                if let Some(previous) = latest.as_ref() {
                                    snapshot.overview.active_incident_count =
                                        previous.overview.active_incident_count;
                                    snapshot.overview.resolved_incident_count_24h =
                                        previous.overview.resolved_incident_count_24h;
                                    snapshot.overview.request_history =
                                        previous.overview.request_history.clone();
                                    snapshot.overview.error_history =
                                        previous.overview.error_history.clone();
                                    snapshot.overview.latency_history =
                                        previous.overview.latency_history.clone();
                                    snapshot.overview.latency_p50_history =
                                        previous.overview.latency_p50_history.clone();
                                    snapshot.overview.latency_p99_history =
                                        previous.overview.latency_p99_history.clone();
                                }
                                *latest = Some(snapshot);
                            }
                        }
                        Err(error) => {
                            tracing::warn!(?error, "Prometheus snapshot collection failed")
                        }
                    }
                }
            };
            tokio::select! { _ = history_loop => {}, _ = counts_loop => {}, _ = dependency_loop => {}, _ = snapshot_loop => {} }
        })
    }

    async fn refresh_dependency_failure_ratios(&self) -> Result<(), PrometheusHttpError> {
        let now_seconds = SystemTime::now()
            .duration_since(UNIX_EPOCH)
            .map_err(|_| PrometheusHttpError::ClockUnavailable)?
            .as_secs();
        let now_seconds =
            i64::try_from(now_seconds).map_err(|_| PrometheusHttpError::ClockUnavailable)?;
        let (ratios, observed_at) = tokio::join!(
            self.query_vector(
                InstantMetric::MicroservicesOrdersProductsFailureRatio,
                now_seconds,
            ),
            self.query_vector(
                InstantMetric::MicroservicesOrdersProductsCounterObservedAt,
                now_seconds,
            ),
        );
        let now_unix_ms = now_seconds
            .checked_mul(1_000)
            .ok_or(PrometheusHttpError::ClockUnavailable)?;
        let available = ratios.is_ok() && observed_at.is_ok();
        let values = match (ratios, observed_at) {
            (Ok(ratios), Ok(observed_at)) => {
                dependency_failure_ratio_samples(&ratios, &observed_at, now_unix_ms)
            }
            _ => Vec::new(),
        };
        let mut cache = self
            .dependency_failure_ratios
            .write()
            .map_err(|_| PrometheusHttpError::SnapshotInvalid)?;
        *cache = DependencyFailureRatioCache {
            available,
            collected_at_unix_ms: Some(now_unix_ms),
            values,
        };
        Ok(())
    }

    async fn refresh_history(&self) -> Result<(), PrometheusHttpError> {
        let now = SystemTime::now()
            .duration_since(UNIX_EPOCH)
            .map_err(|_| PrometheusHttpError::ClockUnavailable)?
            .as_secs();
        let now = i64::try_from(now).map_err(|_| PrometheusHttpError::ClockUnavailable)?;
        let start = now
            .checked_sub(HISTORY_SECONDS)
            .ok_or(PrometheusHttpError::ClockUnavailable)?;
        let range = RangeWindow::new(start, now, HISTORY_STEP_SECONDS)
            .map_err(|_| PrometheusHttpError::InvalidConfig)?;
        let (requests, errors, p50, p95, p99) = tokio::join!(
            self.query_range(RangeMetric::RequestsPerSecondByApplication, range),
            self.query_range(RangeMetric::ServerErrorRate, range),
            self.query_range(RangeMetric::Latency(LatencyQuantile::P50), range),
            self.query_range(RangeMetric::Latency(LatencyQuantile::P95), range),
            self.query_range(RangeMetric::Latency(LatencyQuantile::P99), range),
        );
        let history_or_empty = |result: Result<Vec<RangeSeries>, PrometheusHttpError>| {
            result.unwrap_or_else(|error| {
                tracing::warn!(?error, "Prometheus history query failed");
                Vec::new()
            })
        };
        let mut latest = self
            .latest
            .write()
            .map_err(|_| PrometheusHttpError::SnapshotInvalid)?;
        if let Some(snapshot) = latest.as_mut() {
            snapshot.overview.request_history =
                aggregate_history(history_or_empty(requests), RangeAggregation::Sum);
            snapshot.overview.error_history =
                aggregate_history(history_or_empty(errors), RangeAggregation::Sum);
            snapshot.overview.latency_p50_history =
                latency_history_milliseconds(history_or_empty(p50), LatencyQuantile::P50);
            snapshot.overview.latency_history =
                latency_history_milliseconds(history_or_empty(p95), LatencyQuantile::P95);
            snapshot.overview.latency_p99_history =
                latency_history_milliseconds(history_or_empty(p99), LatencyQuantile::P99);
        }
        Ok(())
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
        let query_instant = |metric| self.query_vector(metric, now_unix_seconds);

        let (
            up,
            scrape_timestamps,
            requests,
            server_errors,
            latency_p50,
            latency_p95,
            latency_p99,
            process_cpu,
            system_memory,
            heap_used,
            heap_max,
            pool_active,
            pool_maximum,
            pool_active_observed_at,
            pool_maximum_observed_at,
            container_running,
            container_observed_at,
            storage_usage,
            unified_jvm_heap,
        ) = tokio::join!(
            query_instant(InstantMetric::ServiceUpByJob),
            query_instant(InstantMetric::ServiceScrapeTimestampByJob),
            query_instant(InstantMetric::RequestsPerSecondByApplication),
            query_instant(InstantMetric::ServerErrorsPerSecondByApplication),
            query_instant(InstantMetric::LatencyByApplication(LatencyQuantile::P50)),
            query_instant(InstantMetric::LatencyByApplication(LatencyQuantile::P95)),
            query_instant(InstantMetric::LatencyByApplication(LatencyQuantile::P99)),
            query_instant(InstantMetric::ProcessCpuByApplication),
            query_instant(InstantMetric::SystemMemoryRatioByApplication),
            query_instant(InstantMetric::HeapUsedBytesByApplication),
            query_instant(InstantMetric::HeapMaxBytesByApplication),
            query_instant(InstantMetric::DatabasePoolActiveByApplication),
            query_instant(InstantMetric::DatabasePoolMaximumByApplication),
            query_instant(InstantMetric::DatabasePoolActiveObservedAtByApplication),
            query_instant(InstantMetric::DatabasePoolMaximumObservedAtByApplication),
            query_instant(InstantMetric::ContainerRunningByApplication),
            query_instant(InstantMetric::ContainerObservedAtByApplication),
            query_instant(InstantMetric::StorageUsageRatio),
            query_instant(InstantMetric::UnifiedAppJvmHeapRatio),
        );
        let errors_available = server_errors.is_ok();
        let latency_available = latency_p95.is_ok();
        let pool_queries_available = pool_active.is_ok()
            && pool_maximum.is_ok()
            && pool_active_observed_at.is_ok()
            && pool_maximum_observed_at.is_ok();
        let pool_occupancy = match (
            pool_active,
            pool_maximum,
            pool_active_observed_at,
            pool_maximum_observed_at,
        ) {
            (Ok(active), Ok(maximum), Ok(active_at), Ok(maximum_at)) => {
                pool_occupancy_samples(&active, &maximum, &active_at, &maximum_at, now_unix_ms)
            }
            _ => Vec::new(),
        };
        if let Ok(mut cache) = self.database_pool_occupancy.write() {
            *cache = DatabasePoolOccupancyCache {
                available: pool_queries_available,
                collected_at_unix_ms: Some(now_unix_ms),
                values: pool_occupancy.clone(),
            };
        }
        let container_runtime_available =
            container_running.is_ok() && container_observed_at.is_ok();
        let container_runtime = match (container_running, container_observed_at) {
            (Ok(running), Ok(observed_at)) => {
                container_runtime_samples(&running, &observed_at, now_unix_ms)
            }
            _ => Vec::new(),
        };
        if let Ok(mut cache) = self.container_runtime.write() {
            *cache = ContainerRuntimeCache {
                available: container_runtime_available,
                collected_at_unix_ms: Some(now_unix_ms),
                values: container_runtime,
            };
        }
        let up = up?;
        let scrape_timestamps = scrape_timestamps?;
        let metric_or_empty = |result: Result<Vec<MetricSample>, PrometheusHttpError>| {
            result.unwrap_or_else(|error| {
                tracing::warn!(?error, "Prometheus instant metric query failed");
                Vec::new()
            })
        };

        let mut snapshot = build_snapshot(
            now_unix_ms,
            use_scrape_timestamps(up, &scrape_timestamps),
            metric_or_empty(requests),
            metric_or_empty(server_errors),
            metric_or_empty(latency_p50),
            metric_or_empty(latency_p95),
            metric_or_empty(latency_p99),
            metric_or_empty(process_cpu),
            metric_or_empty(system_memory),
            metric_or_empty(heap_used),
            metric_or_empty(heap_max),
            Vec::new(),
            Vec::new(),
            Vec::new(),
            Vec::new(),
            Vec::new(),
        )?;
        if !errors_available {
            snapshot.overview.http5xx_rate = None;
            for node in &mut snapshot.topology.nodes {
                node.http5xx_rate = None;
            }
        }
        snapshot.overview.storage_usage_ratio = metric_or_empty(storage_usage)
            .into_iter()
            .next()
            .filter(|sample| sample.value.is_finite())
            .map(|sample| sample.value.clamp(0.0, 1.0));
        if let Some(unified_heap) = metric_or_empty(unified_jvm_heap)
            .into_iter()
            .next()
            .filter(|sample| sample.value.is_finite())
            .map(|sample| sample.value.clamp(0.0, 1.0))
        {
            snapshot.overview.jvm_heap_usage_ratio = Some(unified_heap);
        }
        if !errors_available || !latency_available {
            for node in &mut snapshot.topology.nodes {
                if node.state == ObservationState::Up {
                    node.state = ObservationState::Unknown;
                }
            }
        }
        for node in snapshot
            .topology
            .nodes
            .iter_mut()
            .filter(|n| n.is_database())
        {
            let owner_app = match node.id.as_str() {
                "auth_db" => Some("microservices-auth"),
                "products_db" => Some("microservices-products"),
                "orders_db" => Some("microservices-orders"),
                _ => None,
            };
            if let Some(app_id) = owner_app
                && let Some(sample) = pool_occupancy
                    .iter()
                    .find(|item| item.application == app_id && item.maximum_connections > 0.0)
            {
                let occupancy = sample.active_connections / sample.maximum_connections;
                node.observed_at_unix_ms = Some(sample.observed_at_unix_ms);
                node.state = if occupancy >= 0.85 {
                    ObservationState::Degraded
                } else {
                    ObservationState::Up
                };
            }
        }
        snapshot.overview.collection_status = collection_state(&snapshot.topology.nodes);
        Ok(snapshot)
    }

    async fn query_vector(
        &self,
        metric: InstantMetric,
        evaluated_at: i64,
    ) -> Result<Vec<MetricSample>, PrometheusHttpError> {
        let _permit = self
            .query_slots
            .acquire()
            .await
            .map_err(|_| PrometheusHttpError::RequestFailed)?;
        let response = self
            .send(PrometheusOperation::Instant(metric, evaluated_at))
            .await?;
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
        let mut req = self
            .client
            .get(self.endpoint.url_for(&operation))
            .header(reqwest::header::ACCEPT, "application/json");
        req = match self.endpoint.auth() {
            PrometheusAuth::None => req,
            PrometheusAuth::Bearer(token) => req.bearer_auth(token),
            PrometheusAuth::Basic { username, password } => {
                req.basic_auth(username, Some(password))
            }
        };
        let response = req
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

fn unknown_snapshot() -> TelemetrySnapshot {
    let nodes = default_service_nodes();
    TelemetrySnapshot {
        overview: TelemetryOverview {
            collection_status: collection_state(&nodes),
            observed_at_unix_ms: None,
            metrics_age_seconds: None,
            requests_per_second: None,
            http5xx_rate: None,
            http_p50_milliseconds: None,
            http_p95_milliseconds: None,
            http_p99_milliseconds: None,
            process_cpu_usage_ratio: None,
            system_memory_usage_ratio: None,
            jvm_heap_usage_ratio: None,
            storage_usage_ratio: None,
            active_incident_count: None,
            resolved_incident_count_24h: None,
            recovery_count_24h: None,
            recovery_data_status: RECOVERY_NOT_IMPLEMENTED.to_owned(),
            request_history: Vec::new(),
            error_history: Vec::new(),
            latency_history: Vec::new(),
            latency_p50_history: Vec::new(),
            latency_p99_history: Vec::new(),
        },
        topology: ServiceTopology {
            observed_at_unix_ms: None,
            nodes,
            edges: default_topology_edges(),
        },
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
    snapshot.overview.metrics_age_seconds = snapshot
        .overview
        .observed_at_unix_ms
        .map(|observed_at| (now_unix_ms.saturating_sub(observed_at).max(0) / 1_000) as u64);
    let snapshot_stale = snapshot
        .overview
        .observed_at_unix_ms
        .is_none_or(|observed_at| now_unix_ms.saturating_sub(observed_at) > STALE_AFTER_MS);
    let service_stale = snapshot.topology.nodes.iter().any(|node| {
        !node.is_database()
            && node
                .observed_at_unix_ms
                .is_none_or(|observed_at| now_unix_ms.saturating_sub(observed_at) > STALE_AFTER_MS)
    });
    if snapshot_stale || service_stale {
        snapshot.overview.requests_per_second = None;
        snapshot.overview.http5xx_rate = None;
        snapshot.overview.http_p50_milliseconds = None;
        snapshot.overview.http_p95_milliseconds = None;
        snapshot.overview.http_p99_milliseconds = None;
        snapshot.overview.process_cpu_usage_ratio = None;
        snapshot.overview.system_memory_usage_ratio = None;
        snapshot.overview.jvm_heap_usage_ratio = None;
        if snapshot_stale {
            snapshot.overview.active_incident_count = None;
            snapshot.overview.resolved_incident_count_24h = None;
        }
    }
    for node in &mut snapshot.topology.nodes {
        if node
            .observed_at_unix_ms
            .is_none_or(|observed_at| now_unix_ms.saturating_sub(observed_at) > STALE_AFTER_MS)
        {
            node.state = ObservationState::Unknown;
            node.requests_per_second = None;
            node.http5xx_rate = None;
            node.http_p50_milliseconds = None;
            node.http_p95_milliseconds = None;
            node.http_p99_milliseconds = None;
            node.process_cpu_usage_ratio = None;
            node.system_memory_usage_ratio = None;
            node.jvm_heap_usage_ratio = None;
        }
    }
    snapshot.overview.collection_status = collection_state(&snapshot.topology.nodes);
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
        .filter_map(|result| {
            let Some(value) = result.value else {
                return Some(Err(PrometheusHttpError::InvalidResponse));
            };
            parse_sample(result.metric, &value).transpose()
        })
        .collect()
}

fn single_counter_value(samples: &[MetricSample]) -> Option<f64> {
    let [sample] = samples else {
        return None;
    };
    sample.value.is_finite().then_some(sample.value)
}

fn parse_range_response(body: &[u8]) -> Result<Vec<RangeSeries>, PrometheusHttpError> {
    parse_response(body, "matrix")?
        .result
        .into_iter()
        .map(|result| {
            let values = result.values.ok_or(PrometheusHttpError::InvalidResponse)?;
            let samples = values
                .iter()
                .filter_map(|value| parse_sample(result.metric.clone(), value).transpose())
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
) -> Result<Option<MetricSample>, PrometheusHttpError> {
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
        // PromQL uses NaN for histogram quantiles with no observations.
        return Ok(None);
    }
    Ok(Some(MetricSample {
        labels,
        timestamp_unix_ms: timestamp_millis.round() as i64,
        value: parsed_value,
    }))
}

fn container_runtime_samples(
    running: &[MetricSample],
    observed_at: &[MetricSample],
    now_unix_ms: i64,
) -> Vec<ContainerRuntimeSample> {
    const ALLOWED_APPLICATIONS: [&str; 3] = [
        "microservices-auth",
        "microservices-products",
        "microservices-orders",
    ];

    running
        .iter()
        .filter_map(|status| {
            let application = status.labels.get("application")?.as_str();
            if !ALLOWED_APPLICATIONS.contains(&application)
                || (status.value != 0.0 && status.value != 1.0)
                || running
                    .iter()
                    .filter(|sample| {
                        sample.labels.get("application").map(String::as_str) == Some(application)
                    })
                    .count()
                    != 1
            {
                return None;
            }
            let source_timestamp = observed_at.iter().find(|sample| {
                sample.labels.get("application").map(String::as_str) == Some(application)
            })?;
            if observed_at
                .iter()
                .filter(|sample| {
                    sample.labels.get("application").map(String::as_str) == Some(application)
                })
                .count()
                != 1
            {
                return None;
            }
            let observed_at_unix_ms = prometheus_timestamp_ms(source_timestamp.value)?;
            if observed_at_unix_ms > now_unix_ms {
                return None;
            }
            Some(ContainerRuntimeSample {
                application: application.to_owned(),
                observed_at_unix_ms,
                running: status.value == 1.0,
            })
        })
        .collect()
}

fn dependency_failure_ratio_samples(
    ratios: &[MetricSample],
    observed_at: &[MetricSample],
    now_unix_ms: i64,
) -> Vec<DependencyFailureRatio> {
    const APPLICATION: &str = "microservices-orders";
    const DEPENDENCY: &str = "microservices-products";

    ratios
        .iter()
        .filter_map(|ratio| {
            if ratio.labels.get("application").map(String::as_str) != Some(APPLICATION)
                || ratio.labels.get("dependency").map(String::as_str) != Some(DEPENDENCY)
                || !(0.0..=1.0).contains(&ratio.value)
            {
                return None;
            }
            let raw_counter_timestamp = observed_at.iter().find(|sample| {
                sample.labels.get("application").map(String::as_str) == Some(APPLICATION)
                    && sample.labels.get("dependency").map(String::as_str) == Some(DEPENDENCY)
            })?;
            // The value comes from PromQL timestamp(raw_counter), not the query
            // evaluation timestamp carried by MetricSample::timestamp_unix_ms.
            let observed_at_millis = raw_counter_timestamp.value * 1_000.0;
            if !observed_at_millis.is_finite()
                || observed_at_millis < 0.0
                || observed_at_millis > i64::MAX as f64
            {
                return None;
            }
            let observed_at_unix_ms = observed_at_millis.round() as i64;
            if observed_at_unix_ms > now_unix_ms {
                return None;
            }
            Some(DependencyFailureRatio {
                application: APPLICATION.to_owned(),
                dependency: DEPENDENCY.to_owned(),
                observed_at_unix_ms,
                failure_ratio: ratio.value,
            })
        })
        .collect()
}

fn pool_occupancy_samples(
    active: &[MetricSample],
    maximum: &[MetricSample],
    active_observed_at: &[MetricSample],
    maximum_observed_at: &[MetricSample],
    now_unix_ms: i64,
) -> Vec<DatabasePoolOccupancy> {
    let mut result = Vec::new();
    for active_sample in active {
        let Some(application) = active_sample.labels.get("application") else {
            continue;
        };
        let Some((source_name, source)) =
            active_sample
                .labels
                .get("pool_source")
                .and_then(|value| match value.as_str() {
                    "rust" => Some(("rust", DatabasePoolOccupancySource::RustPool)),
                    "hikari" => Some(("hikari", DatabasePoolOccupancySource::Hikari)),
                    _ => None,
                })
        else {
            continue;
        };
        let (Some(maximum_sample), Some(active_at_sample), Some(maximum_at_sample)) = (
            find_pool_source_sample(maximum, application, source_name),
            find_pool_source_sample(active_observed_at, application, source_name),
            find_pool_source_sample(maximum_observed_at, application, source_name),
        ) else {
            continue;
        };
        let Some(active_observed_at_ms) = prometheus_timestamp_ms(active_at_sample.value) else {
            continue;
        };
        let Some(maximum_observed_at_ms) = prometheus_timestamp_ms(maximum_at_sample.value) else {
            continue;
        };
        if active_observed_at_ms != maximum_observed_at_ms
            || active_observed_at_ms > now_unix_ms
            || now_unix_ms.saturating_sub(active_observed_at_ms) > STALE_AFTER_MS
        {
            continue;
        }
        let active_connections = active_sample.value;
        let maximum_connections = maximum_sample.value;
        if !active_connections.is_finite()
            || !maximum_connections.is_finite()
            || active_connections < 0.0
            || maximum_connections <= 0.0
            || active_connections > maximum_connections
        {
            continue;
        }
        result.push(DatabasePoolOccupancy {
            application: application.clone(),
            observed_at_unix_ms: active_observed_at_ms,
            active_connections,
            maximum_connections,
            active_ratio: active_connections / maximum_connections,
            source,
        });
    }
    result.sort_by(|left, right| left.application.cmp(&right.application));
    result
}

fn find_pool_source_sample<'a>(
    samples: &'a [MetricSample],
    application: &str,
    source: &str,
) -> Option<&'a MetricSample> {
    samples.iter().find(|sample| {
        sample.labels.get("application").map(String::as_str) == Some(application)
            && sample.labels.get("pool_source").map(String::as_str) == Some(source)
    })
}

fn prometheus_timestamp_ms(seconds: f64) -> Option<i64> {
    if !seconds.is_finite() || seconds < 0.0 || seconds > i64::MAX as f64 / 1_000.0 {
        return None;
    }
    Some((seconds * 1_000.0).round() as i64)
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
        http5xx_rate: error_rate(
            total_requests.filter(|requests| *requests > 0.0),
            total_errors,
        ),
        http_p50_milliseconds: max_metric(&nodes, |node| node.http_p50_milliseconds),
        http_p95_milliseconds: max_metric(&nodes, |node| node.http_p95_milliseconds),
        http_p99_milliseconds: max_metric(&nodes, |node| node.http_p99_milliseconds),
        process_cpu_usage_ratio: max_metric(&nodes, |node| node.process_cpu_usage_ratio),
        system_memory_usage_ratio: max_metric(&nodes, |node| node.system_memory_usage_ratio),
        jvm_heap_usage_ratio: max_metric(&nodes, |node| node.jvm_heap_usage_ratio),
        storage_usage_ratio: None,
        active_incident_count: None,
        resolved_incident_count_24h: None,
        recovery_count_24h: None,
        recovery_data_status: RECOVERY_NOT_IMPLEMENTED.to_owned(),
        request_history: aggregate_history(
            request_history,
            RangeMetric::RequestsPerSecondByApplication.aggregation(),
        ),
        error_history: aggregate_history(error_history, RangeMetric::ServerErrorRate.aggregation()),
        latency_history: latency_history_milliseconds(p95_history, LatencyQuantile::P95),
        latency_p50_history: latency_history_milliseconds(p50_history, LatencyQuantile::P50),
        latency_p99_history: latency_history_milliseconds(p99_history, LatencyQuantile::P99),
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

fn use_scrape_timestamps(
    up: Vec<MetricSample>,
    scrape_timestamps: &[MetricSample],
) -> Vec<MetricSample> {
    up.into_iter()
        .filter_map(|mut scrape| {
            let job = scrape.labels.get("job")?;
            let instance = scrape.labels.get("instance")?;
            let timestamp = scrape_timestamps.iter().find(|sample| {
                sample.labels.get("job") == Some(job)
                    && sample.labels.get("instance") == Some(instance)
            })?;
            let millis = (timestamp.value * 1_000.0).round();
            if !(0.0..i64::MAX as f64).contains(&millis) {
                return None;
            }
            scrape.timestamp_unix_ms = millis as i64;
            Some(scrape)
        })
        .collect()
}

fn sum_values(samples: &[MetricSample]) -> Option<f64> {
    if samples.is_empty() {
        return None;
    }
    let total = samples.iter().map(|sample| sample.value).sum::<f64>();
    total.is_finite().then_some(total.max(0.0))
}

fn latency_history_milliseconds(
    series: Vec<RangeSeries>,
    quantile: LatencyQuantile,
) -> Vec<MetricPoint> {
    aggregate_history(series, RangeMetric::Latency(quantile).aggregation())
        .into_iter()
        .filter_map(|point| {
            let milliseconds = latency_milliseconds(Some(point.value))?;
            MetricPoint::new(point.timestamp_unix_ms, milliseconds).ok()
        })
        .collect()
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
    use std::collections::HashMap;

    use super::{
        DatabasePoolOccupancySource, MetricSample, PrometheusHttpError, aggregate_history,
        build_snapshot, container_runtime_samples, parse_range_response, parse_vector_response,
        pool_occupancy_samples,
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
    fn container_runtime_uses_observer_timestamp_and_only_exact_allowlisted_states() {
        let now = 1_700_000_000_000_i64;
        let running = parse_vector_response(
            br#"{"status":"success","data":{"resultType":"vector","result":[{"metric":{"application":"microservices-auth"},"value":[1700000000,"1"]},{"metric":{"application":"microservices-products"},"value":[1700000000,"0"]},{"metric":{"application":"microservices-orders"},"value":[1700000000,"0.5"]},{"metric":{"application":"aiops-app"},"value":[1700000000,"1"]}]}}"#,
        )
        .unwrap();
        let observed_at = parse_vector_response(
            br#"{"status":"success","data":{"resultType":"vector","result":[{"metric":{"application":"microservices-auth"},"value":[1700000000,"1699999999.250"]},{"metric":{"application":"microservices-products"},"value":[1700000000,"1699999999.500"]},{"metric":{"application":"microservices-orders"},"value":[1700000000,"1700000000"]},{"metric":{"application":"aiops-app"},"value":[1700000000,"1700000000"]}]}}"#,
        )
        .unwrap();

        let samples = container_runtime_samples(&running, &observed_at, now);
        assert_eq!(samples.len(), 2);
        assert_eq!(samples[0].application, "microservices-auth");
        assert!(samples[0].running);
        assert_eq!(samples[0].observed_at_unix_ms, now - 750);
        assert_eq!(samples[1].application, "microservices-products");
        assert!(!samples[1].running);
        assert_eq!(samples[1].observed_at_unix_ms, now - 500);
    }

    #[test]
    fn container_runtime_does_not_impute_missing_or_mismatched_observations() {
        let now = 1_700_000_000_000_i64;
        let make = |application: &str, value: f64| MetricSample {
            labels: HashMap::from([("application".to_owned(), application.to_owned())]),
            timestamp_unix_ms: now,
            value,
        };
        let samples = container_runtime_samples(
            &[
                make("microservices-auth", 1.0),
                make("microservices-products", 2.0),
            ],
            &[make("microservices-orders", (now / 1_000) as f64)],
            now,
        );
        assert!(samples.is_empty());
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
        let samples = parse_vector_response(br#"{"status":"success","data":{"resultType":"vector","result":[{"metric":{},"value":[1,"NaN"]}]}}"#)
            .expect("a missing PromQL value does not invalidate the response");
        assert!(samples.is_empty());
    }

    #[test]
    fn parses_range_samples_and_aggregates_by_timestamp() {
        let response = br#"{"status":"success","data":{"resultType":"matrix","result":[{"metric":{"application":"aiops-app"},"values":[[1700000000,"1"],[1700000003,"2"]]},{"metric":{"application":"microservices-auth"},"values":[[1700000000,"3"],[1700000003,"4"]]}]}}"#;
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
    fn pool_occupancy_requires_matching_source_and_fresh_equal_sample_times() {
        let now = 1_700_000_000_000_i64;
        let make = |application: &str, source: &str, value: f64| MetricSample {
            labels: HashMap::from([
                ("application".to_owned(), application.to_owned()),
                ("pool_source".to_owned(), source.to_owned()),
            ]),
            timestamp_unix_ms: now,
            value,
        };
        let fresh = (now / 1_000) as f64;
        let occupancy = pool_occupancy_samples(
            &[make("aiops-app", "rust", 3.0)],
            &[make("aiops-app", "rust", 10.0)],
            &[make("aiops-app", "rust", fresh)],
            &[make("aiops-app", "rust", fresh)],
            now,
        );
        assert_eq!(occupancy.len(), 1);
        assert_eq!(occupancy[0].application, "aiops-app");
        assert_eq!(occupancy[0].active_ratio, 0.3);
        assert_eq!(occupancy[0].source, DatabasePoolOccupancySource::RustPool);
        assert_eq!(occupancy[0].observed_at_unix_ms, now);

        assert!(
            pool_occupancy_samples(
                &[make("aiops-app", "rust", 3.0)],
                &[make("aiops-app", "hikari", 10.0)],
                &[make("aiops-app", "rust", fresh)],
                &[make("aiops-app", "hikari", fresh)],
                now,
            )
            .is_empty()
        );
        assert!(
            pool_occupancy_samples(
                &[make("aiops-app", "rust", 3.0)],
                &[make("aiops-app", "rust", 10.0)],
                &[make("aiops-app", "rust", fresh)],
                &[make("aiops-app", "rust", fresh - 1.0)],
                now,
            )
            .is_empty()
        );
        assert!(
            pool_occupancy_samples(
                &[make("aiops-app", "rust", 3.0)],
                &[make("aiops-app", "rust", 0.0)],
                &[make("aiops-app", "rust", fresh)],
                &[make("aiops-app", "rust", fresh)],
                now,
            )
            .is_empty()
        );
        assert!(
            pool_occupancy_samples(
                &[make("aiops-app", "rust", 3.0)],
                &[make("aiops-app", "rust", 10.0)],
                &[make("aiops-app", "rust", fresh - 60.0)],
                &[make("aiops-app", "rust", fresh - 60.0)],
                now,
            )
            .is_empty()
        );
    }

    #[test]
    fn empty_pool_cache_expires_and_failed_queries_are_unavailable() {
        let mut cache = super::DatabasePoolOccupancyCache {
            available: true,
            collected_at_unix_ms: Some(1_000),
            values: Vec::new(),
        };
        assert!(cache.fresh_values(1_001).unwrap().is_empty());
        assert!(
            cache
                .fresh_values(1_000 + super::STALE_AFTER_MS + 1)
                .is_err()
        );
        cache.available = false;
        assert!(cache.fresh_values(1_001).is_err());
    }

    #[test]
    fn container_runtime_cache_distinguishes_fresh_empty_from_unavailable_and_stale() {
        let empty = super::ContainerRuntimeCache {
            available: true,
            collected_at_unix_ms: Some(1_000),
            values: Vec::new(),
        };
        assert!(empty.fresh_values(1_001).unwrap().is_empty());
        assert!(empty.fresh_values(4_001).is_err());

        let unavailable = super::ContainerRuntimeCache {
            available: false,
            ..empty.clone()
        };
        assert!(unavailable.fresh_values(1_001).is_err());

        let stale_sample = super::ContainerRuntimeCache {
            available: true,
            collected_at_unix_ms: Some(3_000),
            values: vec![super::ContainerRuntimeSample {
                application: "microservices-auth".to_owned(),
                observed_at_unix_ms: 0,
                running: true,
            }],
        };
        assert!(stale_sample.fresh_values(3_001).is_err());

        let boundary_sample = super::ContainerRuntimeCache {
            available: true,
            collected_at_unix_ms: Some(4_000),
            values: vec![super::ContainerRuntimeSample {
                application: "microservices-products".to_owned(),
                observed_at_unix_ms: 1_000,
                running: false,
            }],
        };
        assert_eq!(boundary_sample.fresh_values(4_000).unwrap().len(), 1);
        assert!(boundary_sample.fresh_values(4_001).is_err());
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
        assert_eq!(snapshot.overview.recovery_data_status, "NOT_IMPLEMENTED");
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
            vec![sample(
                &[("application", "aiops-app")],
                1_700_000_000_000,
                1.0,
            )],
            vec![sample(
                &[("application", "aiops-app")],
                1_700_000_000_000,
                0.0,
            )],
            vec![],
            vec![sample(
                &[("application", "aiops-app")],
                1_700_000_000_000,
                0.05,
            )],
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
