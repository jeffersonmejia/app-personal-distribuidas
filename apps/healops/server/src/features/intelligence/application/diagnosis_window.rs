use std::collections::{HashMap, VecDeque};

use thiserror::Error;

use super::diagnosis_features::{DiagnosisFeatureError, DiagnosisFeatureInput, DiagnosisSample};

pub const DIAGNOSIS_WINDOW_SAMPLES: usize = 30;

#[derive(Debug, Error, PartialEq)]
pub enum DiagnosisWindowBufferError {
    #[error("maximum number of services must be greater than zero")]
    InvalidServiceLimit,
    #[error("service identity must not be empty")]
    InvalidServiceId,
    #[error("diagnosis window buffer reached its configured limit of {max_services} services")]
    ServiceLimitReached { max_services: usize },
    #[error("duplicate diagnosis sample at second {timestamp_seconds}")]
    DuplicateSample { timestamp_seconds: i64 },
    #[error(
        "out-of-order diagnosis sample at second {timestamp_seconds}; latest is {latest_seconds}"
    )]
    OutOfOrderSample {
        timestamp_seconds: i64,
        latest_seconds: i64,
    },
    #[error(transparent)]
    InvalidFeatures(#[from] DiagnosisFeatureError),
}

/// A bounded rolling buffer of consecutive one-second telemetry samples per service.
///
/// The configured service limit is enforced by rejecting new identities; existing
/// histories are never evicted implicitly. Each identity retains at most the latest
/// 30 samples. Missing values are retained as missing and make a full window
/// unavailable until those samples roll out.
pub struct DiagnosisWindowBuffer {
    max_services: usize,
    services: HashMap<String, VecDeque<DiagnosisSample>>,
}

impl DiagnosisWindowBuffer {
    pub fn new(max_services: usize) -> Result<Self, DiagnosisWindowBufferError> {
        if max_services == 0 {
            return Err(DiagnosisWindowBufferError::InvalidServiceLimit);
        }
        Ok(Self {
            max_services,
            services: HashMap::with_capacity(max_services),
        })
    }

    /// Records a sample. Forward gaps discard the prior partial window and start
    /// a new one with this sample. Duplicate and older timestamps are rejected.
    pub fn record(&mut self, sample: DiagnosisSample) -> Result<(), DiagnosisWindowBufferError> {
        if sample.service_id.trim().is_empty() {
            return Err(DiagnosisWindowBufferError::InvalidServiceId);
        }

        if !self.services.contains_key(&sample.service_id)
            && self.services.len() >= self.max_services
        {
            return Err(DiagnosisWindowBufferError::ServiceLimitReached {
                max_services: self.max_services,
            });
        }

        let samples = self
            .services
            .entry(sample.service_id.clone())
            .or_insert_with(|| VecDeque::with_capacity(DIAGNOSIS_WINDOW_SAMPLES));

        if let Some(latest) = samples.back() {
            let latest_seconds = latest.timestamp_seconds;
            if sample.timestamp_seconds == latest_seconds {
                return Err(DiagnosisWindowBufferError::DuplicateSample {
                    timestamp_seconds: sample.timestamp_seconds,
                });
            }
            if sample.timestamp_seconds < latest_seconds {
                return Err(DiagnosisWindowBufferError::OutOfOrderSample {
                    timestamp_seconds: sample.timestamp_seconds,
                    latest_seconds,
                });
            }
            if latest_seconds.checked_add(1) != Some(sample.timestamp_seconds) {
                samples.clear();
            }
        }

        if samples.len() == DIAGNOSIS_WINDOW_SAMPLES {
            samples.pop_front();
        }
        samples.push_back(sample);
        Ok(())
    }

    /// Returns a validated feature row once this service has 30 consecutive
    /// samples. A complete window with missing or invalid telemetry returns the
    /// original feature validation error; no values are imputed.
    pub fn ready_window(
        &self,
        service_id: &str,
    ) -> Result<Option<DiagnosisFeatureInput>, DiagnosisWindowBufferError> {
        let Some(samples) = self.services.get(service_id) else {
            return Ok(None);
        };
        if samples.len() != DIAGNOSIS_WINDOW_SAMPLES {
            return Ok(None);
        }

        let ordered_samples: Vec<_> = samples.iter().cloned().collect();
        DiagnosisFeatureInput::from_window(&ordered_samples)
            .map(Some)
            .map_err(DiagnosisWindowBufferError::InvalidFeatures)
    }

    /// Removes one service explicitly, releasing its slot for a new identity.
    pub fn remove_service(&mut self, service_id: &str) -> bool {
        self.services.remove(service_id).is_some()
    }

    pub fn service_count(&self) -> usize {
        self.services.len()
    }

    pub fn sample_count(&self, service_id: &str) -> usize {
        self.services.get(service_id).map_or(0, VecDeque::len)
    }
}

#[cfg(test)]
mod tests {
    use super::{DIAGNOSIS_WINDOW_SAMPLES, DiagnosisWindowBuffer, DiagnosisWindowBufferError};
    use crate::features::intelligence::application::diagnosis_features::{
        DiagnosisFeatureError, DiagnosisSample,
    };

    fn sample(service_id: &str, timestamp_seconds: i64) -> DiagnosisSample {
        DiagnosisSample {
            service_id: service_id.to_owned(),
            timestamp_seconds,
            requests_per_second: Some(10.0),
            http_error_rate: Some(0.01),
            http_p50_ms: Some(20.0),
            http_p95_ms: Some(45.0),
            http_p99_ms: Some(60.0),
            cpu_usage_ratio: Some(0.5),
            memory_usage_ratio: Some(0.5),
            jvm_heap_usage_ratio: Some(0.3),
            hikari_active_ratio: Some(0.2),
            dependency_failure_ratio: Some(0.1),
            container_running_ratio: Some(0.95),
        }
    }

    #[test]
    fn builds_a_validated_window_after_thirty_consecutive_samples() {
        let mut buffer = DiagnosisWindowBuffer::new(2).expect("valid service limit");
        for second in 0..DIAGNOSIS_WINDOW_SAMPLES as i64 {
            buffer
                .record(sample("api", second))
                .expect("sample accepted");
        }

        let features = buffer
            .ready_window("api")
            .expect("valid feature window")
            .expect("window is ready");
        assert_eq!(features.requests_per_second_mean, Some(10.0));
        assert_eq!(buffer.sample_count("api"), DIAGNOSIS_WINDOW_SAMPLES);
    }

    #[test]
    fn keeps_service_windows_separate_instead_of_combining_them() {
        let mut buffer = DiagnosisWindowBuffer::new(2).expect("valid service limit");
        for second in 0..15 {
            buffer
                .record(sample("api", second))
                .expect("api sample accepted");
        }
        for second in 15..30 {
            buffer
                .record(sample("worker", second))
                .expect("worker sample accepted");
        }

        assert_eq!(buffer.ready_window("api").unwrap(), None);
        assert_eq!(buffer.ready_window("worker").unwrap(), None);
        assert_eq!(buffer.sample_count("api"), 15);
        assert_eq!(buffer.sample_count("worker"), 15);
    }

    #[test]
    fn a_gap_discards_the_partial_window_and_starts_from_the_new_sample() {
        let mut buffer = DiagnosisWindowBuffer::new(1).expect("valid service limit");
        for second in 0..29 {
            buffer
                .record(sample("api", second))
                .expect("sample accepted");
        }
        buffer
            .record(sample("api", 30))
            .expect("gap starts a new window");

        assert_eq!(buffer.sample_count("api"), 1);
        assert_eq!(buffer.ready_window("api").unwrap(), None);
    }

    #[test]
    fn rejects_duplicate_and_older_timestamps_without_mutating_the_window() {
        let mut buffer = DiagnosisWindowBuffer::new(1).expect("valid service limit");
        buffer.record(sample("api", 10)).unwrap();
        buffer.record(sample("api", 11)).unwrap();

        assert_eq!(
            buffer.record(sample("api", 11)),
            Err(DiagnosisWindowBufferError::DuplicateSample {
                timestamp_seconds: 11,
            })
        );
        assert_eq!(
            buffer.record(sample("api", 10)),
            Err(DiagnosisWindowBufferError::OutOfOrderSample {
                timestamp_seconds: 10,
                latest_seconds: 11,
            })
        );
        assert_eq!(buffer.sample_count("api"), 2);
    }

    #[test]
    fn enforces_a_configured_service_limit_until_a_slot_is_explicitly_removed() {
        let mut buffer = DiagnosisWindowBuffer::new(1).expect("valid service limit");
        buffer.record(sample("api", 1)).unwrap();

        assert_eq!(
            buffer.record(sample("worker", 1)),
            Err(DiagnosisWindowBufferError::ServiceLimitReached { max_services: 1 })
        );
        assert!(buffer.remove_service("api"));
        buffer.record(sample("worker", 1)).unwrap();
        assert_eq!(buffer.service_count(), 1);
    }

    #[test]
    fn missing_values_are_not_imputed_and_window_recovers_after_the_sample_rolls_out() {
        let mut buffer = DiagnosisWindowBuffer::new(1).expect("valid service limit");
        for second in 0..DIAGNOSIS_WINDOW_SAMPLES as i64 {
            let mut observation = sample("api", second);
            if second == 7 {
                observation.hikari_active_ratio = None;
            }
            buffer
                .record(observation)
                .expect("missing telemetry is retained");
        }

        assert_eq!(
            buffer.ready_window("api"),
            Err(DiagnosisWindowBufferError::InvalidFeatures(
                DiagnosisFeatureError::Missing("hikari_active_ratio_max")
            ))
        );

        for second in DIAGNOSIS_WINDOW_SAMPLES as i64..DIAGNOSIS_WINDOW_SAMPLES as i64 + 8 {
            buffer
                .record(sample("api", second))
                .expect("consecutive sample advances the bounded window");
        }
        assert_eq!(buffer.sample_count("api"), DIAGNOSIS_WINDOW_SAMPLES);
        assert!(
            buffer
                .ready_window("api")
                .expect("old missing sample has rolled out")
                .is_some()
        );
    }

    #[test]
    fn refuses_a_zero_service_limit_and_empty_service_id() {
        assert_eq!(
            DiagnosisWindowBuffer::new(0).err(),
            Some(DiagnosisWindowBufferError::InvalidServiceLimit)
        );
        let mut buffer = DiagnosisWindowBuffer::new(1).unwrap();
        assert_eq!(
            buffer.record(sample(" ", 0)),
            Err(DiagnosisWindowBufferError::InvalidServiceId)
        );
        assert_eq!(buffer.service_count(), 0);
    }
}
