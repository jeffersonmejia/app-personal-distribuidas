//! CPU-only development inference over validated, per-service rolling windows.
//! Callers run this synchronous adapter on a blocking worker, never an HTTP task.

use std::path::Path;

use thiserror::Error;

use super::onnx_diagnosis::{
    DevelopmentDiagnosisResult, OnnxDiagnosisError, OnnxDiagnosisModel, OnnxPredictionModel,
};
use crate::features::intelligence::application::{
    diagnosis_features::DiagnosisSample,
    diagnosis_window::{DiagnosisWindowBuffer, DiagnosisWindowBufferError},
};

#[derive(Debug, Error)]
pub enum DevelopmentWindowError {
    #[error(transparent)]
    Window(#[from] DiagnosisWindowBufferError),
    #[error(transparent)]
    Model(#[from] OnnxDiagnosisError),
}

/// Both tasks are observations of the same validated window. No operational
/// prediction source or recovery executor consumes this development result.
#[derive(Clone, Debug)]
pub struct DevelopmentWindowResult {
    pub service_id: String,
    pub window_end_seconds: i64,
    pub diagnosis: DevelopmentDiagnosisResult,
    pub incident_probability_60s: f32,
    pub diagnosis_model: crate::features::intelligence::domain::ModelMetadata,
    pub prediction_model: crate::features::intelligence::domain::ModelMetadata,
}

impl DevelopmentWindowResult {
    pub const fn eligible_for_decision(&self) -> bool {
        false
    }
}

pub struct DevelopmentWindowEngine {
    windows: DiagnosisWindowBuffer,
    diagnosis: OnnxDiagnosisModel,
    prediction: OnnxPredictionModel,
}

impl DevelopmentWindowEngine {
    /// Loading is atomic: a missing/invalid task prevents this engine from
    /// publishing a partial pair. Each adapter verifies its manifest and hash.
    pub fn load(directory: &Path, max_services: usize) -> Result<Self, DevelopmentWindowError> {
        Ok(Self {
            windows: DiagnosisWindowBuffer::new(max_services)?,
            diagnosis: OnnxDiagnosisModel::load_paths(
                directory.join("diagnosis_rf_dev_synthetic.onnx"),
                directory.join("manifest.json"),
            )?,
            prediction: OnnxPredictionModel::load(directory)?,
        })
    }

    pub fn observe(
        &mut self,
        sample: DiagnosisSample,
    ) -> Result<Option<DevelopmentWindowResult>, DevelopmentWindowError> {
        let service_id = sample.service_id.clone();
        let window_end_seconds = sample.timestamp_seconds;
        self.windows.record(sample)?;
        let Some(features) = self.windows.ready_window(&service_id)? else {
            return Ok(None);
        };
        // Validation happens before either inference. If either task fails,
        // neither result escapes to callers.
        let diagnosis = self.diagnosis.infer(features.clone())?;
        let incident_probability_60s = self.prediction.incident_probability(features)?;
        Ok(Some(DevelopmentWindowResult {
            service_id,
            window_end_seconds,
            diagnosis,
            incident_probability_60s,
            diagnosis_model: self.diagnosis.metadata().clone(),
            prediction_model: self.prediction.metadata().clone(),
        }))
    }

    /// A source failure invalidates the current window explicitly; callers must
    /// collect 30 new consecutive observations after restoration.
    pub fn invalidate_service(&mut self, service_id: &str) {
        self.windows.remove_service(service_id);
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn sample(second: i64) -> DiagnosisSample {
        DiagnosisSample {
            service_id: "microservices-orders".into(),
            timestamp_seconds: second,
            requests_per_second: Some(10.0),
            http_error_rate: Some(0.0),
            http_p50_ms: Some(20.0),
            http_p95_ms: Some(40.0),
            http_p99_ms: Some(60.0),
            cpu_usage_ratio: Some(0.2),
            memory_usage_ratio: Some(0.4),
            jvm_heap_usage_ratio: Some(0.3),
            hikari_active_ratio: Some(0.1),
            dependency_failure_ratio: Some(0.0),
            container_running_ratio: Some(1.0),
        }
    }

    #[test]
    fn both_cpu_models_require_a_complete_window_and_stay_ineligible() {
        let directory = Path::new(env!("CARGO_MANIFEST_DIR")).join("models/development-only");
        let mut engine = DevelopmentWindowEngine::load(&directory, 1).expect("verified CPU models");
        for second in 0..29 {
            assert!(
                engine
                    .observe(sample(second))
                    .expect("partial window")
                    .is_none()
            );
        }
        let mut missing = sample(29);
        missing.jvm_heap_usage_ratio = None;
        assert!(matches!(
            engine.observe(missing),
            Err(DevelopmentWindowError::Window(
                DiagnosisWindowBufferError::InvalidFeatures(_)
            ))
        ));
        engine.invalidate_service("microservices-orders");
        for second in 30..59 {
            assert!(
                engine
                    .observe(sample(second))
                    .expect("new partial window")
                    .is_none()
            );
        }
        let result = engine
            .observe(sample(59))
            .expect("two CPU inferences")
            .expect("full window");
        assert_eq!(result.service_id, "microservices-orders");
        assert_eq!(result.window_end_seconds, 59);
        assert!(!result.eligible_for_decision());
        assert!(!result.diagnosis.eligible_for_decision);
        assert_eq!(result.diagnosis.probabilities.len(), 6);
        assert!(!result.diagnosis.label.is_empty());
        assert!(result.incident_probability_60s.is_finite());
        assert!((0.0..=1.0).contains(&result.incident_probability_60s));
    }
}
