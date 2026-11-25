use thiserror::Error;

/// Ordered input columns required by the development diagnosis ONNX artifact.
pub const DIAGNOSIS_FEATURE_COLUMNS: [&str; 14] = [
    "requests_per_second_mean",
    "http_error_rate_mean",
    "http_p50_ms_mean",
    "http_p95_ms_mean",
    "http_p95_ms_max",
    "http_p99_ms_mean",
    "cpu_usage_ratio_mean",
    "cpu_usage_ratio_max",
    "memory_usage_ratio_mean",
    "memory_usage_ratio_max",
    "jvm_heap_usage_ratio_max",
    "hikari_active_ratio_max",
    "dependency_failure_ratio",
    "container_running_ratio_min",
];

/// One observed diagnosis feature row. `None` means telemetry was unavailable;
/// it is never imputed with a default value.
#[derive(Clone, Debug, Default, PartialEq)]
pub struct DiagnosisFeatureInput {
    pub requests_per_second_mean: Option<f64>,
    pub http_error_rate_mean: Option<f64>,
    pub http_p50_ms_mean: Option<f64>,
    pub http_p95_ms_mean: Option<f64>,
    pub http_p95_ms_max: Option<f64>,
    pub http_p99_ms_mean: Option<f64>,
    pub cpu_usage_ratio_mean: Option<f64>,
    pub cpu_usage_ratio_max: Option<f64>,
    pub memory_usage_ratio_mean: Option<f64>,
    pub memory_usage_ratio_max: Option<f64>,
    pub jvm_heap_usage_ratio_max: Option<f64>,
    pub hikari_active_ratio_max: Option<f64>,
    pub dependency_failure_ratio: Option<f64>,
    pub container_running_ratio_min: Option<f64>,
}

/// One second of observed telemetry for a single service.
#[derive(Clone, Debug)]
pub struct DiagnosisSample {
    pub service_id: String,
    pub timestamp_seconds: i64,
    pub requests_per_second: Option<f64>,
    pub http_error_rate: Option<f64>,
    pub http_p50_ms: Option<f64>,
    pub http_p95_ms: Option<f64>,
    pub http_p99_ms: Option<f64>,
    pub cpu_usage_ratio: Option<f64>,
    pub memory_usage_ratio: Option<f64>,
    pub jvm_heap_usage_ratio: Option<f64>,
    pub hikari_active_ratio: Option<f64>,
    pub dependency_failure_ratio: Option<f64>,
    pub container_running_ratio: Option<f64>,
}

#[derive(Clone, Debug, Error, PartialEq)]
pub enum DiagnosisFeatureError {
    #[error("diagnosis window must contain 30 consecutive one-second samples")]
    InvalidWindow,
    #[error("diagnosis window must contain observations of one identified service")]
    InvalidService,
    #[error("required diagnosis telemetry feature `{0}` is missing")]
    Missing(&'static str),
    #[error("diagnosis telemetry feature `{0}` is not finite")]
    NotFinite(&'static str),
    #[error("diagnosis telemetry feature `{feature}` is outside [{min}, {max}]: {value}")]
    OutOfRange {
        feature: &'static str,
        value: f64,
        min: f64,
        max: f64,
    },
    #[error("diagnosis telemetry percentile `{lower}` exceeds `{upper}`")]
    PercentileOrder {
        lower: &'static str,
        upper: &'static str,
    },
    #[error("diagnosis telemetry maximum `{maximum}` is below its mean `{mean}`")]
    MaximumBelowMean {
        mean: &'static str,
        maximum: &'static str,
    },
    #[error("diagnosis feature `{0}` cannot be represented as ONNX float32")]
    Float32Overflow(&'static str),
}

impl DiagnosisFeatureInput {
    /// Aggregates the same 30 one-second samples used by the model's training pipeline.
    /// Missing or invalid input is returned as an error, never filled with zero.
    pub fn from_window(samples: &[DiagnosisSample]) -> Result<Self, DiagnosisFeatureError> {
        if samples.len() != 30
            || samples.windows(2).any(|pair| {
                pair[0].timestamp_seconds.checked_add(1) != Some(pair[1].timestamp_seconds)
            })
        {
            return Err(DiagnosisFeatureError::InvalidWindow);
        }
        let service_id = samples[0].service_id.as_str();
        if service_id.trim().is_empty()
            || samples.iter().any(|sample| sample.service_id != service_id)
        {
            return Err(DiagnosisFeatureError::InvalidService);
        }
        let values = |name, get: fn(&DiagnosisSample) -> Option<f64>| {
            samples
                .iter()
                .map(|sample| required(name, get(sample)))
                .collect::<Result<Vec<_>, _>>()
        };
        // Incremental averaging preserves a constant observation exactly and
        // avoids a rounded sum making its mean exceed its observed maximum.
        let mean = |values: &[f64]| {
            values
                .iter()
                .enumerate()
                .fold(0.0, |average, (index, value)| {
                    average + (value - average) / (index + 1) as f64
                })
        };
        let max = |values: &[f64]| values.iter().copied().fold(f64::NEG_INFINITY, f64::max);
        let min = |values: &[f64]| values.iter().copied().fold(f64::INFINITY, f64::min);
        let rps = values("requests_per_second_mean", |s| s.requests_per_second)?;
        let errors = values("http_error_rate_mean", |s| s.http_error_rate)?;
        let p50 = values("http_p50_ms_mean", |s| s.http_p50_ms)?;
        let p95 = values("http_p95_ms_mean", |s| s.http_p95_ms)?;
        let p99 = values("http_p99_ms_mean", |s| s.http_p99_ms)?;
        let cpu = values("cpu_usage_ratio_mean", |s| s.cpu_usage_ratio)?;
        let memory = values("memory_usage_ratio_mean", |s| s.memory_usage_ratio)?;
        let heap = values("jvm_heap_usage_ratio_max", |s| s.jvm_heap_usage_ratio)?;
        let hikari = values("hikari_active_ratio_max", |s| s.hikari_active_ratio)?;
        let dependency = values("dependency_failure_ratio", |s| s.dependency_failure_ratio)?;
        let container = values("container_running_ratio_min", |s| s.container_running_ratio)?;
        // Validate each observation as well as the aggregate so a NaN cannot be
        // hidden by the min/max operations.
        for column in [
            &rps,
            &errors,
            &p50,
            &p95,
            &p99,
            &cpu,
            &memory,
            &heap,
            &hikari,
            &dependency,
            &container,
        ] {
            if column.iter().any(|value| !value.is_finite()) {
                return Err(DiagnosisFeatureError::InvalidWindow);
            }
        }
        for sample in samples {
            let single = Self {
                requests_per_second_mean: sample.requests_per_second,
                http_error_rate_mean: sample.http_error_rate,
                http_p50_ms_mean: sample.http_p50_ms,
                http_p95_ms_mean: sample.http_p95_ms,
                http_p95_ms_max: sample.http_p95_ms,
                http_p99_ms_mean: sample.http_p99_ms,
                cpu_usage_ratio_mean: sample.cpu_usage_ratio,
                cpu_usage_ratio_max: sample.cpu_usage_ratio,
                memory_usage_ratio_mean: sample.memory_usage_ratio,
                memory_usage_ratio_max: sample.memory_usage_ratio,
                jvm_heap_usage_ratio_max: sample.jvm_heap_usage_ratio,
                hikari_active_ratio_max: sample.hikari_active_ratio,
                dependency_failure_ratio: sample.dependency_failure_ratio,
                container_running_ratio_min: sample.container_running_ratio,
            };
            single.into_onnx_values()?;
        }
        let row = Self {
            requests_per_second_mean: Some(mean(&rps)),
            http_error_rate_mean: Some(mean(&errors)),
            http_p50_ms_mean: Some(mean(&p50)),
            http_p95_ms_mean: Some(mean(&p95)),
            http_p95_ms_max: Some(max(&p95)),
            http_p99_ms_mean: Some(mean(&p99)),
            cpu_usage_ratio_mean: Some(mean(&cpu)),
            cpu_usage_ratio_max: Some(max(&cpu)),
            memory_usage_ratio_mean: Some(mean(&memory)),
            memory_usage_ratio_max: Some(max(&memory)),
            jvm_heap_usage_ratio_max: Some(max(&heap)),
            hikari_active_ratio_max: Some(max(&hikari)),
            dependency_failure_ratio: Some(mean(&dependency)),
            container_running_ratio_min: Some(min(&container)),
        };
        row.clone().into_onnx_values()?;
        Ok(row)
    }
    /// Validates the complete row and returns the exact manifest feature order.
    ///
    /// This validates inputs only. It does not infer a diagnosis, approve a
    /// model, or authorize any automated action.
    pub fn into_onnx_values(self) -> Result<[f32; 14], DiagnosisFeatureError> {
        let ordered = [
            required("requests_per_second_mean", self.requests_per_second_mean)?,
            required("http_error_rate_mean", self.http_error_rate_mean)?,
            required("http_p50_ms_mean", self.http_p50_ms_mean)?,
            required("http_p95_ms_mean", self.http_p95_ms_mean)?,
            required("http_p95_ms_max", self.http_p95_ms_max)?,
            required("http_p99_ms_mean", self.http_p99_ms_mean)?,
            required("cpu_usage_ratio_mean", self.cpu_usage_ratio_mean)?,
            required("cpu_usage_ratio_max", self.cpu_usage_ratio_max)?,
            required("memory_usage_ratio_mean", self.memory_usage_ratio_mean)?,
            required("memory_usage_ratio_max", self.memory_usage_ratio_max)?,
            required("jvm_heap_usage_ratio_max", self.jvm_heap_usage_ratio_max)?,
            required("hikari_active_ratio_max", self.hikari_active_ratio_max)?,
            required("dependency_failure_ratio", self.dependency_failure_ratio)?,
            required(
                "container_running_ratio_min",
                self.container_running_ratio_min,
            )?,
        ];

        for (index, value) in ordered.iter().copied().enumerate() {
            if !value.is_finite() {
                return Err(DiagnosisFeatureError::NotFinite(
                    DIAGNOSIS_FEATURE_COLUMNS[index],
                ));
            }
        }

        for (index, value) in [
            (0, ordered[0]),
            (2, ordered[2]),
            (3, ordered[3]),
            (4, ordered[4]),
            (5, ordered[5]),
        ] {
            within(index, value, 0.0, f64::MAX)?;
        }
        for (index, value) in [
            (1, ordered[1]),
            (6, ordered[6]),
            (7, ordered[7]),
            (8, ordered[8]),
            (9, ordered[9]),
            (10, ordered[10]),
            (11, ordered[11]),
            (12, ordered[12]),
            (13, ordered[13]),
        ] {
            within(index, value, 0.0, 1.0)?;
        }

        ordered_le(2, 3, ordered[2], ordered[3])?;
        ordered_le(3, 5, ordered[3], ordered[5])?;
        maximum_at_least_mean(3, 4, ordered[3], ordered[4])?;
        maximum_at_least_mean(6, 7, ordered[6], ordered[7])?;
        maximum_at_least_mean(8, 9, ordered[8], ordered[9])?;

        let values = ordered
            .into_iter()
            .enumerate()
            .map(|(index, value)| {
                let converted = value as f32;
                if converted.is_finite() {
                    Ok(converted)
                } else {
                    Err(DiagnosisFeatureError::Float32Overflow(
                        DIAGNOSIS_FEATURE_COLUMNS[index],
                    ))
                }
            })
            .collect::<Result<Vec<_>, _>>()?;

        values
            .try_into()
            .map_err(|_| DiagnosisFeatureError::Float32Overflow("feature_count"))
    }
}

fn required(feature: &'static str, value: Option<f64>) -> Result<f64, DiagnosisFeatureError> {
    value.ok_or(DiagnosisFeatureError::Missing(feature))
}

fn within(index: usize, value: f64, min: f64, max: f64) -> Result<(), DiagnosisFeatureError> {
    if value < min || value > max {
        return Err(DiagnosisFeatureError::OutOfRange {
            feature: DIAGNOSIS_FEATURE_COLUMNS[index],
            value,
            min,
            max,
        });
    }
    Ok(())
}

fn ordered_le(
    lower_index: usize,
    upper_index: usize,
    lower_value: f64,
    upper_value: f64,
) -> Result<(), DiagnosisFeatureError> {
    if lower_value <= upper_value {
        return Ok(());
    }
    Err(DiagnosisFeatureError::PercentileOrder {
        lower: DIAGNOSIS_FEATURE_COLUMNS[lower_index],
        upper: DIAGNOSIS_FEATURE_COLUMNS[upper_index],
    })
}

fn maximum_at_least_mean(
    mean_index: usize,
    max_index: usize,
    mean: f64,
    maximum: f64,
) -> Result<(), DiagnosisFeatureError> {
    if maximum < mean {
        return Err(DiagnosisFeatureError::MaximumBelowMean {
            mean: DIAGNOSIS_FEATURE_COLUMNS[mean_index],
            maximum: DIAGNOSIS_FEATURE_COLUMNS[max_index],
        });
    }
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::{DIAGNOSIS_FEATURE_COLUMNS, DiagnosisFeatureError, DiagnosisFeatureInput};

    fn valid_input() -> DiagnosisFeatureInput {
        DiagnosisFeatureInput {
            requests_per_second_mean: Some(10.0),
            http_error_rate_mean: Some(0.01),
            http_p50_ms_mean: Some(20.0),
            http_p95_ms_mean: Some(45.0),
            http_p95_ms_max: Some(55.0),
            http_p99_ms_mean: Some(60.0),
            cpu_usage_ratio_mean: Some(0.4),
            cpu_usage_ratio_max: Some(0.6),
            memory_usage_ratio_mean: Some(0.5),
            memory_usage_ratio_max: Some(0.7),
            jvm_heap_usage_ratio_max: Some(0.3),
            hikari_active_ratio_max: Some(0.2),
            dependency_failure_ratio: Some(0.1),
            container_running_ratio_min: Some(0.95),
        }
    }

    #[test]
    fn complete_values_preserve_manifest_order() {
        let values = valid_input()
            .into_onnx_values()
            .expect("complete valid feature row");

        assert_eq!(DIAGNOSIS_FEATURE_COLUMNS.len(), values.len());
        assert_eq!(
            values,
            [
                10.0, 0.01, 20.0, 45.0, 55.0, 60.0, 0.4, 0.6, 0.5, 0.7, 0.3, 0.2, 0.1, 0.95,
            ]
        );
    }

    #[test]
    fn missing_values_are_not_imputed() {
        let mut input = valid_input();
        input.hikari_active_ratio_max = None;

        assert_eq!(
            input.into_onnx_values(),
            Err(DiagnosisFeatureError::Missing("hikari_active_ratio_max"))
        );
    }

    #[test]
    fn rejects_non_finite_and_out_of_range_ratios() {
        let mut input = valid_input();
        input.http_p95_ms_mean = Some(f64::NAN);
        assert_eq!(
            input.clone().into_onnx_values(),
            Err(DiagnosisFeatureError::NotFinite("http_p95_ms_mean"))
        );

        input.http_p95_ms_mean = Some(45.0);
        input.cpu_usage_ratio_max = Some(1.1);
        assert!(matches!(
            input.into_onnx_values(),
            Err(DiagnosisFeatureError::OutOfRange {
                feature: "cpu_usage_ratio_max",
                ..
            })
        ));
    }

    #[test]
    fn rejects_inconsistent_percentiles_and_maxima() {
        let mut input = valid_input();
        input.http_p99_ms_mean = Some(40.0);
        assert!(matches!(
            input.into_onnx_values(),
            Err(DiagnosisFeatureError::PercentileOrder { .. })
        ));

        let mut input = valid_input();
        input.memory_usage_ratio_max = Some(0.4);
        assert!(matches!(
            input.into_onnx_values(),
            Err(DiagnosisFeatureError::MaximumBelowMean { .. })
        ));
    }
}
