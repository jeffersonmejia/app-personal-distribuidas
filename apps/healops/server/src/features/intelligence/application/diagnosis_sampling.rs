use thiserror::Error;

use crate::features::{
    intelligence::application::diagnosis_features::DiagnosisSample,
    observability::domain::{STALE_AFTER_MS, ServiceNode},
};

use super::ports::telemetry_signals::{
    ContainerRuntimeSample, DatabasePoolOccupancy, DatabasePoolOccupancySource,
    DependencyFailureRatio,
};

const MICROSERVICES_ORDERS: &str = "microservices-orders";
const MICROSERVICES_PRODUCTS: &str = "microservices-products";
const CONTAINER_STALE_AFTER_MS: i64 = 3_000;

/// Explicit source for the numerator used to produce the HTTP 5xx fraction.
/// Its rate is in failures/second and is never inferred from `ServiceNode`'s
/// already-derived ratio, which may hide an unavailable numerator as zero.
#[derive(Clone, Debug, PartialEq)]
pub struct Http5xxFailuresPerSecond {
    pub application: String,
    pub observed_at_unix_ms: i64,
    pub failures_per_second: f64,
}

#[derive(Clone, Copy, Debug, Eq, PartialEq)]
pub enum SampleTemporalSemantics {
    /// Every supplied value is an observation for the same one-second bucket.
    PerSecondCountersAndHistogram,
    /// Rolling Prometheus rates/quantiles cannot stand in for one-second observations.
    RollingPrometheus {
        request_rate_window_seconds: u16,
        error_rate_window_seconds: u16,
        latency_histogram_window_seconds: u16,
    },
}

#[derive(Clone, Debug, Error, PartialEq)]
pub enum DiagnosisSamplingError {
    #[error("rolling Prometheus windows are not eligible as one-second model observations")]
    UnsupportedTemporalSemantics,
    #[error(
        "the current signal contract supports complete model rows only for microservices-orders"
    )]
    UnsupportedService,
    #[error("required diagnosis measurement `{0}` is missing")]
    Missing(&'static str),
    #[error("diagnosis measurement `{0}` is not finite or violates its unit/range")]
    InvalidMeasurement(&'static str),
    #[error("measurement `{0}` is stale")]
    Stale(&'static str),
    #[error("measurement `{0}` is from the future")]
    Future(&'static str),
    #[error("measurement `{0}` belongs to a different application or dependency")]
    SourceMismatch(&'static str),
    #[error("measurement `{0}` uses a source incompatible with the model feature")]
    IncompatibleSource(&'static str),
    #[error("diagnosis measurements do not belong to the same one-second bucket")]
    MisalignedTimestamps,
    #[error("HTTP error fraction is undefined when request rate is zero")]
    NoTraffic,
}

/// Build one complete model input row from explicitly typed source measurements.
///
/// The current 14-column artifact requires JVM heap and Hikari features, and the
/// only instrumented outbound dependency source is Orders → Products. Therefore
/// Rust-only services and microservices Auth/Products are intentionally ineligible.
/// The caller must state source temporal semantics; rolling 1m/5m Prometheus data
/// is rejected even when its timestamps appear aligned.
pub fn assemble_diagnosis_sample(
    service: &ServiceNode,
    server_errors: Option<&Http5xxFailuresPerSecond>,
    pool: Option<&DatabasePoolOccupancy>,
    dependency: Option<&DependencyFailureRatio>,
    container: Option<&ContainerRuntimeSample>,
    now_unix_ms: i64,
    temporal_semantics: SampleTemporalSemantics,
) -> Result<DiagnosisSample, DiagnosisSamplingError> {
    if !matches!(
        temporal_semantics,
        SampleTemporalSemantics::PerSecondCountersAndHistogram
    ) {
        return Err(DiagnosisSamplingError::UnsupportedTemporalSemantics);
    }
    if service.id != MICROSERVICES_ORDERS {
        return Err(DiagnosisSamplingError::UnsupportedService);
    }

    let service_at = service
        .observed_at_unix_ms
        .ok_or(DiagnosisSamplingError::Missing("service_observed_at"))?;
    validate_fresh("service", service_at, now_unix_ms, STALE_AFTER_MS)?;

    let requests_per_second = required(
        "requests_per_second",
        service.requests_per_second,
        0.0,
        f64::MAX,
    )?;
    let errors = server_errors.ok_or(DiagnosisSamplingError::Missing(
        "http_5xx_failures_per_second",
    ))?;
    if errors.application != service.id {
        return Err(DiagnosisSamplingError::SourceMismatch(
            "http_5xx_failures_per_second",
        ));
    }
    validate_aligned_fresh(
        "http_5xx_failures_per_second",
        errors.observed_at_unix_ms,
        service_at,
        now_unix_ms,
        STALE_AFTER_MS,
    )?;
    let failures_per_second =
        finite_non_negative("http_5xx_failures_per_second", errors.failures_per_second)?;
    if requests_per_second == 0.0 {
        return Err(DiagnosisSamplingError::NoTraffic);
    }
    let http_error_rate = failures_per_second / requests_per_second;
    ratio("http_error_rate", http_error_rate)?;

    let http_p50_ms = required("http_p50_ms", service.http_p50_milliseconds, 0.0, f64::MAX)?;
    let http_p95_ms = required("http_p95_ms", service.http_p95_milliseconds, 0.0, f64::MAX)?;
    let http_p99_ms = required("http_p99_ms", service.http_p99_milliseconds, 0.0, f64::MAX)?;
    if http_p50_ms > http_p95_ms || http_p95_ms > http_p99_ms {
        return Err(DiagnosisSamplingError::InvalidMeasurement(
            "latency_percentiles",
        ));
    }

    let cpu_usage_ratio = required("cpu_usage_ratio", service.process_cpu_usage_ratio, 0.0, 1.0)?;
    let memory_usage_ratio = required(
        "memory_usage_ratio",
        service.system_memory_usage_ratio,
        0.0,
        1.0,
    )?;
    let jvm_heap_usage_ratio = required(
        "jvm_heap_usage_ratio",
        service.jvm_heap_usage_ratio,
        0.0,
        1.0,
    )?;

    let pool = pool.ok_or(DiagnosisSamplingError::Missing("hikari_active_ratio"))?;
    if pool.application != service.id {
        return Err(DiagnosisSamplingError::SourceMismatch(
            "hikari_active_ratio",
        ));
    }
    if pool.source != DatabasePoolOccupancySource::Hikari {
        return Err(DiagnosisSamplingError::IncompatibleSource(
            "hikari_active_ratio",
        ));
    }
    validate_aligned_fresh(
        "hikari_active_ratio",
        pool.observed_at_unix_ms,
        service_at,
        now_unix_ms,
        STALE_AFTER_MS,
    )?;
    let active = finite_non_negative("hikari_active_connections", pool.active_connections)?;
    let maximum = finite_non_negative("hikari_maximum_connections", pool.maximum_connections)?;
    if maximum == 0.0 || active > maximum {
        return Err(DiagnosisSamplingError::InvalidMeasurement(
            "hikari_connections",
        ));
    }
    let hikari_active_ratio = ratio("hikari_active_ratio", pool.active_ratio)?;
    if (hikari_active_ratio - active / maximum).abs() > 1e-9 {
        return Err(DiagnosisSamplingError::InvalidMeasurement(
            "hikari_active_ratio",
        ));
    }

    let dependency =
        dependency.ok_or(DiagnosisSamplingError::Missing("dependency_failure_ratio"))?;
    if dependency.application != service.id || dependency.dependency != MICROSERVICES_PRODUCTS {
        return Err(DiagnosisSamplingError::SourceMismatch(
            "dependency_failure_ratio",
        ));
    }
    validate_aligned_fresh(
        "dependency_failure_ratio",
        dependency.observed_at_unix_ms,
        service_at,
        now_unix_ms,
        STALE_AFTER_MS,
    )?;
    let dependency_failure_ratio = ratio("dependency_failure_ratio", dependency.failure_ratio)?;

    let container = container.ok_or(DiagnosisSamplingError::Missing("container_running"))?;
    if container.application != service.id {
        return Err(DiagnosisSamplingError::SourceMismatch("container_running"));
    }
    validate_aligned_fresh(
        "container_running",
        container.observed_at_unix_ms,
        service_at,
        now_unix_ms,
        CONTAINER_STALE_AFTER_MS,
    )?;

    Ok(DiagnosisSample {
        service_id: service.id.clone(),
        timestamp_seconds: service_at.div_euclid(1_000),
        requests_per_second: Some(requests_per_second),
        http_error_rate: Some(http_error_rate),
        http_p50_ms: Some(http_p50_ms),
        http_p95_ms: Some(http_p95_ms),
        http_p99_ms: Some(http_p99_ms),
        cpu_usage_ratio: Some(cpu_usage_ratio),
        memory_usage_ratio: Some(memory_usage_ratio),
        jvm_heap_usage_ratio: Some(jvm_heap_usage_ratio),
        hikari_active_ratio: Some(hikari_active_ratio),
        dependency_failure_ratio: Some(dependency_failure_ratio),
        container_running_ratio: Some(if container.running { 1.0 } else { 0.0 }),
    })
}

fn required(
    name: &'static str,
    value: Option<f64>,
    min: f64,
    max: f64,
) -> Result<f64, DiagnosisSamplingError> {
    let value = value.ok_or(DiagnosisSamplingError::Missing(name))?;
    if !value.is_finite() || value < min || value > max {
        return Err(DiagnosisSamplingError::InvalidMeasurement(name));
    }
    Ok(value)
}

fn finite_non_negative(name: &'static str, value: f64) -> Result<f64, DiagnosisSamplingError> {
    if !value.is_finite() || value < 0.0 {
        return Err(DiagnosisSamplingError::InvalidMeasurement(name));
    }
    Ok(value)
}

fn ratio(name: &'static str, value: f64) -> Result<f64, DiagnosisSamplingError> {
    if !value.is_finite() || !(0.0..=1.0).contains(&value) {
        return Err(DiagnosisSamplingError::InvalidMeasurement(name));
    }
    Ok(value)
}

fn validate_aligned_fresh(
    name: &'static str,
    observed_at_unix_ms: i64,
    reference_unix_ms: i64,
    now_unix_ms: i64,
    max_age_ms: i64,
) -> Result<(), DiagnosisSamplingError> {
    validate_fresh(name, observed_at_unix_ms, now_unix_ms, max_age_ms)?;
    if observed_at_unix_ms.div_euclid(1_000) != reference_unix_ms.div_euclid(1_000) {
        return Err(DiagnosisSamplingError::MisalignedTimestamps);
    }
    Ok(())
}

fn validate_fresh(
    name: &'static str,
    observed_at_unix_ms: i64,
    now_unix_ms: i64,
    max_age_ms: i64,
) -> Result<(), DiagnosisSamplingError> {
    if now_unix_ms < 0 || observed_at_unix_ms < 0 {
        return Err(DiagnosisSamplingError::InvalidMeasurement(name));
    }
    if observed_at_unix_ms > now_unix_ms {
        return Err(DiagnosisSamplingError::Future(name));
    }
    if now_unix_ms.saturating_sub(observed_at_unix_ms) > max_age_ms {
        return Err(DiagnosisSamplingError::Stale(name));
    }
    Ok(())
}

#[cfg(test)]
mod tests {
    use crate::features::{
        intelligence::application::ports::telemetry_signals::{
            ContainerRuntimeSample, DatabasePoolOccupancy, DatabasePoolOccupancySource,
            DependencyFailureRatio,
        },
        observability::domain::{ObservationState, ServiceNode},
    };

    use super::{
        DiagnosisSamplingError, Http5xxFailuresPerSecond, SampleTemporalSemantics,
        assemble_diagnosis_sample,
    };

    const SAMPLE_AT: i64 = 1_700_000_000_200;
    const NOW: i64 = 1_700_000_001_500;

    fn node(id: &str) -> ServiceNode {
        let mut node = ServiceNode::new(id, id, "SERVICE");
        node.state = ObservationState::Up;
        node.observed_at_unix_ms = Some(SAMPLE_AT);
        node.requests_per_second = Some(10.0);
        node.http5xx_rate = Some(0.0);
        node.http_p50_milliseconds = Some(20.0);
        node.http_p95_milliseconds = Some(45.0);
        node.http_p99_milliseconds = Some(70.0);
        node.process_cpu_usage_ratio = Some(0.4);
        node.system_memory_usage_ratio = Some(0.5);
        node.jvm_heap_usage_ratio = Some(0.3);
        node
    }

    fn sources() -> (
        Http5xxFailuresPerSecond,
        DatabasePoolOccupancy,
        DependencyFailureRatio,
        ContainerRuntimeSample,
    ) {
        (
            Http5xxFailuresPerSecond {
                application: "microservices-orders".to_owned(),
                observed_at_unix_ms: SAMPLE_AT + 100,
                failures_per_second: 0.5,
            },
            DatabasePoolOccupancy {
                application: "microservices-orders".to_owned(),
                observed_at_unix_ms: SAMPLE_AT + 200,
                active_connections: 2.0,
                maximum_connections: 10.0,
                active_ratio: 0.2,
                source: DatabasePoolOccupancySource::Hikari,
            },
            DependencyFailureRatio {
                application: "microservices-orders".to_owned(),
                dependency: "microservices-products".to_owned(),
                observed_at_unix_ms: SAMPLE_AT + 300,
                failure_ratio: 0.1,
            },
            ContainerRuntimeSample {
                application: "microservices-orders".to_owned(),
                observed_at_unix_ms: SAMPLE_AT + 400,
                running: true,
            },
        )
    }

    fn per_second() -> SampleTemporalSemantics {
        SampleTemporalSemantics::PerSecondCountersAndHistogram
    }

    #[test]
    fn assembles_only_a_complete_orders_row_from_aligned_typed_measurements() {
        let (errors, pool, dependency, container) = sources();
        let sample = assemble_diagnosis_sample(
            &node("microservices-orders"),
            Some(&errors),
            Some(&pool),
            Some(&dependency),
            Some(&container),
            NOW,
            per_second(),
        )
        .unwrap();

        assert_eq!(sample.service_id, "microservices-orders");
        assert_eq!(sample.timestamp_seconds, SAMPLE_AT / 1_000);
        assert_eq!(sample.http_error_rate, Some(0.05));
        assert_eq!(sample.hikari_active_ratio, Some(0.2));
        assert_eq!(sample.dependency_failure_ratio, Some(0.1));
        assert_eq!(sample.container_running_ratio, Some(1.0));
        assert!(sample.requests_per_second.is_some());
        assert!(sample.http_p50_ms.is_some());
        assert!(sample.http_p95_ms.is_some());
        assert!(sample.http_p99_ms.is_some());
        assert!(sample.cpu_usage_ratio.is_some());
        assert!(sample.memory_usage_ratio.is_some());
        assert!(sample.jvm_heap_usage_ratio.is_some());
    }

    #[test]
    fn rejects_smoothed_prometheus_values_even_when_timestamps_align() {
        let (errors, pool, dependency, container) = sources();
        assert_eq!(
            assemble_diagnosis_sample(
                &node("microservices-orders"),
                Some(&errors),
                Some(&pool),
                Some(&dependency),
                Some(&container),
                NOW,
                SampleTemporalSemantics::RollingPrometheus {
                    request_rate_window_seconds: 60,
                    error_rate_window_seconds: 60,
                    latency_histogram_window_seconds: 300,
                },
            )
            .unwrap_err(),
            DiagnosisSamplingError::UnsupportedTemporalSemantics
        );
    }

    #[test]
    fn rejects_services_without_an_instrumented_dependency_instead_of_using_zero() {
        let (errors, pool, dependency, container) = sources();
        for service_id in ["microservices-auth", "microservices-products", "aiops-app"] {
            assert_eq!(
                assemble_diagnosis_sample(
                    &node(service_id),
                    Some(&errors),
                    Some(&pool),
                    Some(&dependency),
                    Some(&container),
                    NOW,
                    per_second(),
                )
                .unwrap_err(),
                DiagnosisSamplingError::UnsupportedService
            );
        }
    }

    #[test]
    fn rejects_missing_jvm_or_non_hikari_pool_measurements() {
        let (errors, mut pool, dependency, container) = sources();
        let mut java_node = node("microservices-orders");
        java_node.jvm_heap_usage_ratio = None;
        assert_eq!(
            assemble_diagnosis_sample(
                &java_node,
                Some(&errors),
                Some(&pool),
                Some(&dependency),
                Some(&container),
                NOW,
                per_second(),
            )
            .unwrap_err(),
            DiagnosisSamplingError::Missing("jvm_heap_usage_ratio")
        );

        pool.source = DatabasePoolOccupancySource::RustPool;
        assert_eq!(
            assemble_diagnosis_sample(
                &node("microservices-orders"),
                Some(&errors),
                Some(&pool),
                Some(&dependency),
                Some(&container),
                NOW,
                per_second(),
            )
            .unwrap_err(),
            DiagnosisSamplingError::IncompatibleSource("hikari_active_ratio")
        );
    }

    #[test]
    fn rejects_missing_error_numerator_zero_traffic_and_dependency_mismatch() {
        let (errors, pool, mut dependency, container) = sources();
        assert!(matches!(
            assemble_diagnosis_sample(
                &node("microservices-orders"),
                None,
                Some(&pool),
                Some(&dependency),
                Some(&container),
                NOW,
                per_second(),
            ),
            Err(DiagnosisSamplingError::Missing(
                "http_5xx_failures_per_second"
            ))
        ));

        let mut no_traffic = node("microservices-orders");
        no_traffic.requests_per_second = Some(0.0);
        assert_eq!(
            assemble_diagnosis_sample(
                &no_traffic,
                Some(&errors),
                Some(&pool),
                Some(&dependency),
                Some(&container),
                NOW,
                per_second(),
            )
            .unwrap_err(),
            DiagnosisSamplingError::NoTraffic
        );

        dependency.dependency = "microservices-auth".to_owned();
        assert_eq!(
            assemble_diagnosis_sample(
                &node("microservices-orders"),
                Some(&errors),
                Some(&pool),
                Some(&dependency),
                Some(&container),
                NOW,
                per_second(),
            )
            .unwrap_err(),
            DiagnosisSamplingError::SourceMismatch("dependency_failure_ratio")
        );
    }

    #[test]
    fn rejects_stale_future_or_cross_second_measurements() {
        let (errors, mut pool, dependency, container) = sources();
        pool.observed_at_unix_ms = SAMPLE_AT - 15_001;
        assert_eq!(
            assemble_diagnosis_sample(
                &node("microservices-orders"),
                Some(&errors),
                Some(&pool),
                Some(&dependency),
                Some(&container),
                NOW,
                per_second(),
            )
            .unwrap_err(),
            DiagnosisSamplingError::Stale("hikari_active_ratio")
        );

        let (errors, pool, dependency, mut container) = sources();
        container.observed_at_unix_ms = SAMPLE_AT + 1_000;
        assert_eq!(
            assemble_diagnosis_sample(
                &node("microservices-orders"),
                Some(&errors),
                Some(&pool),
                Some(&dependency),
                Some(&container),
                NOW,
                per_second(),
            )
            .unwrap_err(),
            DiagnosisSamplingError::MisalignedTimestamps
        );

        container.observed_at_unix_ms = NOW + 1;
        assert_eq!(
            assemble_diagnosis_sample(
                &node("microservices-orders"),
                Some(&errors),
                Some(&pool),
                Some(&dependency),
                Some(&container),
                NOW,
                per_second(),
            )
            .unwrap_err(),
            DiagnosisSamplingError::Future("container_running")
        );
    }
}
