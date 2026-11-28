//! Read-only CPU inference for the checksum-verified synthetic ONNX models.
//!
//! This adapter deliberately has no action/executor dependency. Its results
//! are development observations and can never be used as decision-eligible
//! output.

use std::{
    path::{Path, PathBuf},
    sync::OnceLock,
};

use ort::{
    environment::Environment,
    session::Session,
    value::{Tensor, TensorElementType},
};
use thiserror::Error;

use super::development_catalog::{
    DevelopmentArtifactError, DevelopmentDiagnosisArtifact, PREDICTION_FILE,
    load_development_prediction,
};
use crate::features::intelligence::application::diagnosis_features::{
    DiagnosisFeatureError, DiagnosisFeatureInput, DiagnosisSample,
};
use crate::features::intelligence::domain::{ModelMetadata, ModelTask};

const INPUT_FEATURE_COUNT: usize = 14;
const OUTPUT_LABEL_COUNT: usize = 6;
const MODEL_FILE: &str = "diagnosis_rf_dev_synthetic.onnx";
const MANIFEST_FILE: &str = "manifest.json";

// ONNX Runtime allows one environment per process. Both tasks and repeated
// registry inspection share its lifetime; sessions retain a cheap cloned handle.
static CPU_ENVIRONMENT: OnceLock<Result<Environment, String>> = OnceLock::new();

#[derive(Debug, Error)]
pub enum OnnxDiagnosisError {
    #[error(transparent)]
    Artifact(#[from] DevelopmentArtifactError),
    #[error("ONNX Runtime error: {0}")]
    Runtime(String),
    #[error(transparent)]
    InvalidFeatures(#[from] DiagnosisFeatureError),
    #[error("ONNX model does not expose the expected input/output names")]
    InvalidIoNames,
    #[error("ONNX classifier output has an unexpected shape or value")]
    InvalidOutput,
}

/// One read-only diagnosis result from the synthetic development artifact.
#[derive(Debug, Clone, PartialEq)]
pub struct DevelopmentDiagnosisResult {
    /// Predicted class, in the manifest's fixed diagnosis-label order.
    pub label: String,
    /// Probabilities in the same order as `DevelopmentDiagnosisArtifact::labels`.
    pub probabilities: Vec<f32>,
    /// Always false: this synthetic artifact is not approved for decisions.
    pub eligible_for_decision: bool,
}

/// CPU ONNX inference for the bundled development-only diagnosis artifact.
///
/// The only public inference operation accepts the explicitly ordered 14 input
/// features and returns data. This type has no operation that can trigger an
/// automated response or other side effect.
pub struct OnnxDiagnosisModel {
    artifact: DevelopmentDiagnosisArtifact,
    classifier: OnnxClassifier,
}

impl OnnxDiagnosisModel {
    pub fn infer_window(
        &mut self,
        samples: &[DiagnosisSample],
    ) -> Result<DevelopmentDiagnosisResult, OnnxDiagnosisError> {
        self.infer(DiagnosisFeatureInput::from_window(samples)?)
    }
    /// Loads the model and sibling manifest from the repository's bundled path.
    pub fn load_bundled() -> Result<Self, OnnxDiagnosisError> {
        let model_path = PathBuf::from(env!("CARGO_MANIFEST_DIR"))
            .join("models")
            .join("development-only")
            .join(MODEL_FILE);
        let manifest_path = model_path
            .parent()
            .unwrap_or_else(|| Path::new("."))
            .join(MANIFEST_FILE);
        Self::load_paths(model_path, manifest_path)
    }

    /// Loads only the designated development artifact after validating its
    /// manifest and SHA-256 via the shared development catalog.
    pub fn load_paths(
        model_path: impl AsRef<Path>,
        manifest_path: impl AsRef<Path>,
    ) -> Result<Self, OnnxDiagnosisError> {
        let artifact = DevelopmentDiagnosisArtifact::load(model_path, manifest_path)?;
        let classifier = OnnxClassifier::load(artifact.model_bytes(), OUTPUT_LABEL_COUNT)?;
        Ok(Self {
            artifact,
            classifier,
        })
    }

    pub fn metadata(&self) -> &ModelMetadata {
        self.artifact.metadata()
    }

    /// Validates and runs one inference over the manifest's 14 features, in
    /// manifest order. Missing or invalid telemetry is rejected without imputation.
    /// It performs no action and always marks the result ineligible for decisions.
    pub fn infer(
        &mut self,
        features: DiagnosisFeatureInput,
    ) -> Result<DevelopmentDiagnosisResult, OnnxDiagnosisError> {
        let (label_index, probabilities) = self.classifier.infer(features)?;
        Ok(DevelopmentDiagnosisResult {
            label: self.artifact.labels()[label_index].clone(),
            probabilities,
            eligible_for_decision: false,
        })
    }
}

pub struct OnnxPredictionModel {
    metadata: ModelMetadata,
    classifier: OnnxClassifier,
}

impl OnnxPredictionModel {
    pub fn metadata(&self) -> &ModelMetadata {
        &self.metadata
    }

    pub fn incident_probability_for_window(
        &mut self,
        samples: &[DiagnosisSample],
    ) -> Result<f32, OnnxDiagnosisError> {
        self.incident_probability(DiagnosisFeatureInput::from_window(samples)?)
    }
    pub fn bundled_metadata(artifact_directory: &Path) -> ModelMetadata {
        if !artifact_directory.join(PREDICTION_FILE).is_file()
            || !artifact_directory.join(MANIFEST_FILE).is_file()
        {
            return ModelMetadata::unavailable("prediction-rf", ModelTask::Prediction);
        }
        match Self::load(artifact_directory) {
            Ok(model) => model.metadata,
            Err(_) => ModelMetadata::invalid("prediction-rf-development", ModelTask::Prediction),
        }
    }

    pub fn load(artifact_directory: &Path) -> Result<Self, OnnxDiagnosisError> {
        let (bytes, metadata) = load_development_prediction(artifact_directory)?;
        let classifier = OnnxClassifier::load(&bytes, 2)?;
        Ok(Self {
            metadata,
            classifier,
        })
    }

    /// Returns the synthetic model's incident probability at the 60 second horizon.
    /// The result is for development only and never enters the operational prediction source.
    pub fn incident_probability(
        &mut self,
        features: DiagnosisFeatureInput,
    ) -> Result<f32, OnnxDiagnosisError> {
        let (_, probabilities) = self.classifier.infer(features)?;
        Ok(probabilities[1])
    }
}

struct OnnxClassifier {
    session: Session,
    _environment: Environment,
    class_count: usize,
}

impl OnnxClassifier {
    fn load(bytes: &[u8], class_count: usize) -> Result<Self, OnnxDiagnosisError> {
        let environment = CPU_ENVIRONMENT
            .get_or_init(|| ort::init().build().map_err(|error| error.to_string()))
            .as_ref()
            .map(Clone::clone)
            .map_err(|error| OnnxDiagnosisError::Runtime(error.clone()))?;
        let session = Session::builder(&environment)
            .map_err(runtime_error)?
            .commit_from_memory(bytes)
            .map_err(runtime_error)?;
        validate_session_schema(&session, class_count)?;
        Ok(Self {
            session,
            _environment: environment,
            class_count,
        })
    }

    fn infer(
        &mut self,
        features: DiagnosisFeatureInput,
    ) -> Result<(usize, Vec<f32>), OnnxDiagnosisError> {
        let features = features.into_onnx_values()?;

        let input = Tensor::from_array(([1usize, INPUT_FEATURE_COUNT], features.to_vec()))
            .map_err(runtime_error)?;
        let outputs = self
            .session
            .run(ort::inputs!["features" => input])
            .map_err(runtime_error)?;

        let label_tensor = outputs
            .get("label")
            .ok_or(OnnxDiagnosisError::InvalidIoNames)?
            .try_extract_tensor::<i64>()
            .map_err(runtime_error)?;
        let (label_shape, label_values) = label_tensor;
        if label_shape.as_ref() != [1] || label_values.len() != 1 {
            return Err(OnnxDiagnosisError::InvalidOutput);
        }
        let label_index = usize::try_from(label_values[0])
            .ok()
            .filter(|index| *index < self.class_count)
            .ok_or(OnnxDiagnosisError::InvalidOutput)?;

        let probability_tensor = outputs
            .get("probabilities")
            .ok_or(OnnxDiagnosisError::InvalidIoNames)?
            .try_extract_tensor::<f32>()
            .map_err(runtime_error)?;
        let (probability_shape, probability_values) = probability_tensor;
        if probability_shape.as_ref() != [1, self.class_count as i64]
            || probability_values.len() != self.class_count
            || probability_values
                .iter()
                .any(|probability| !probability.is_finite() || !(0.0..=1.0).contains(probability))
        {
            return Err(OnnxDiagnosisError::InvalidOutput);
        }
        let total: f64 = probability_values
            .iter()
            .map(|value| f64::from(*value))
            .sum();
        if (total - 1.0).abs() > 0.0001 {
            return Err(OnnxDiagnosisError::InvalidOutput);
        }

        Ok((label_index, probability_values.to_vec()))
    }
}

fn runtime_error(error: impl std::fmt::Display) -> OnnxDiagnosisError {
    OnnxDiagnosisError::Runtime(error.to_string())
}

fn validate_session_schema(
    session: &Session,
    class_count: usize,
) -> Result<(), OnnxDiagnosisError> {
    let inputs = session.inputs();
    let outputs = session.outputs();
    let input_ok = inputs.len() == 1
        && inputs[0].name() == "features"
        && inputs[0].dtype().tensor_type() == Some(TensorElementType::Float32)
        && inputs[0]
            .dtype()
            .tensor_shape()
            .is_some_and(|shape| **shape == [-1, INPUT_FEATURE_COUNT as i64]);
    let label_ok = outputs.iter().any(|outlet| {
        outlet.name() == "label"
            && outlet.dtype().tensor_type() == Some(TensorElementType::Int64)
            && outlet
                .dtype()
                .tensor_shape()
                .is_some_and(|shape| **shape == [-1])
    });
    let probabilities_ok = outputs.iter().any(|outlet| {
        outlet.name() == "probabilities"
            && outlet.dtype().tensor_type() == Some(TensorElementType::Float32)
            && outlet
                .dtype()
                .tensor_shape()
                .is_some_and(|shape| **shape == [-1, class_count as i64])
    });

    if input_ok && outputs.len() == 2 && label_ok && probabilities_ok {
        Ok(())
    } else {
        Err(OnnxDiagnosisError::InvalidIoNames)
    }
}
