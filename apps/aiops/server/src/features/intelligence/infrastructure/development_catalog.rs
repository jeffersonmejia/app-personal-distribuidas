use std::path::Path;

use serde_json::Value;
use sha2::{Digest, Sha256};
use thiserror::Error;

use crate::features::intelligence::domain::{ModelMetadata, ModelTask};

const EXPECTED_RUN_ID: &str = "20261115T195118Z";
const EXPECTED_ARTIFACT_KIND: &str = "development_only_synthetic";
const EXPECTED_MODEL_SHA256: &str =
    "613e3a6c587fea6bd7fee099e3e025e84454e051e60549d6fbf7a341b403e347";
pub(super) const PREDICTION_FILE: &str = "prediction_rf_dev_synthetic.onnx";
const PREDICTION_SHA256: &str = "97d6e9e096eb6104dfb8d2e910d63637f5bac49ae6a8fc2d2ece0bb176e0b553";
const EXPECTED_DIAGNOSIS_FEATURES: [&str; 14] = [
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
const EXPECTED_DIAGNOSIS_LABELS: [&str; 6] = [
    "healthy",
    "container_down",
    "elevated_latency",
    "http_5xx",
    "dependency_unavailable",
    "resource_saturation",
];

#[derive(Debug, Error)]
pub enum DevelopmentArtifactError {
    #[error("could not read a development model artifact file: {0}")]
    Io(#[from] std::io::Error),
    #[error("development model manifest is not valid JSON: {0}")]
    ManifestJson(#[from] serde_json::Error),
    #[error("development model manifest field is missing or unexpected: {field}")]
    InvalidManifest { field: &'static str },
    #[error("development model checksum does not match its manifest")]
    HashMismatch,
    #[error("development diagnosis model path has no UTF-8 file name")]
    InvalidModelPath,
}

/// A checksum-verified, development-only diagnosis artifact.
///
/// This descriptor never makes a model decision-eligible. Callers must keep
/// inference read-only and must not use its output to initiate actions.
#[derive(Debug)]
pub struct DevelopmentDiagnosisArtifact {
    model_bytes: Vec<u8>,
    metadata: ModelMetadata,
    feature_columns: Vec<String>,
    labels: Vec<String>,
}

impl DevelopmentDiagnosisArtifact {
    /// Loads the user's selected model and manifest without hardcoding local paths.
    pub fn load(
        model_path: impl AsRef<Path>,
        manifest_path: impl AsRef<Path>,
    ) -> Result<Self, DevelopmentArtifactError> {
        let model_path = model_path.as_ref();
        let model_bytes = std::fs::read(model_path)?;
        let manifest_bytes = std::fs::read(manifest_path)?;
        let manifest: Value = serde_json::from_slice(&manifest_bytes)?;

        let feature_columns = validate_shared_manifest(&manifest)?;

        let labels = string_array(&manifest, "diagnosis_labels")?;
        if labels
            .iter()
            .map(String::as_str)
            .ne(EXPECTED_DIAGNOSIS_LABELS)
        {
            return Err(DevelopmentArtifactError::InvalidManifest {
                field: "diagnosis_labels",
            });
        }

        let model_name = model_path
            .file_name()
            .and_then(|name| name.to_str())
            .ok_or(DevelopmentArtifactError::InvalidModelPath)?;
        if model_name != "diagnosis_rf_dev_synthetic.onnx" {
            return Err(DevelopmentArtifactError::InvalidManifest {
                field: "models.diagnosis_rf_dev_synthetic.onnx",
            });
        }

        let expected_checksum = manifest
            .get("models")
            .and_then(|models| models.get(model_name))
            .and_then(Value::as_str)
            .ok_or(DevelopmentArtifactError::InvalidManifest {
                field: "models.diagnosis_rf_dev_synthetic.onnx",
            })?;
        if !expected_checksum.eq_ignore_ascii_case(EXPECTED_MODEL_SHA256) {
            return Err(DevelopmentArtifactError::InvalidManifest {
                field: "models.diagnosis_rf_dev_synthetic.onnx",
            });
        }
        let checksum = format!("{:x}", Sha256::digest(&model_bytes));
        if !checksum.eq_ignore_ascii_case(expected_checksum) {
            return Err(DevelopmentArtifactError::HashMismatch);
        }

        Ok(Self {
            model_bytes,
            metadata: ModelMetadata::development(
                "diagnosis-rf-development",
                ModelTask::Diagnosis,
                EXPECTED_RUN_ID,
                checksum,
            ),
            feature_columns,
            labels,
        })
    }

    pub fn metadata(&self) -> &ModelMetadata {
        &self.metadata
    }

    pub(super) fn model_bytes(&self) -> &[u8] {
        &self.model_bytes
    }

    pub fn sha256(&self) -> &str {
        self.metadata.checksum().unwrap_or_default()
    }

    pub fn feature_columns(&self) -> &[String] {
        &self.feature_columns
    }

    pub fn labels(&self) -> &[String] {
        &self.labels
    }
}

pub(super) fn load_development_prediction(
    artifact_directory: &Path,
) -> Result<(Vec<u8>, ModelMetadata), DevelopmentArtifactError> {
    let bytes = std::fs::read(artifact_directory.join(PREDICTION_FILE))?;
    let manifest_bytes = std::fs::read(artifact_directory.join("manifest.json"))?;
    let manifest: Value = serde_json::from_slice(&manifest_bytes)?;
    validate_shared_manifest(&manifest)?;
    let prediction = &manifest["metrics_synthetic_only"]["prediction"];
    if string_array(prediction, "class_labels")?
        .iter()
        .map(String::as_str)
        .ne(["no_incident", "incident"])
    {
        return Err(DevelopmentArtifactError::InvalidManifest {
            field: "class_labels",
        });
    }
    let checksum = hex::encode(Sha256::digest(&bytes));
    if checksum != PREDICTION_SHA256
        || manifest["models"][PREDICTION_FILE].as_str() != Some(PREDICTION_SHA256)
    {
        return Err(DevelopmentArtifactError::HashMismatch);
    }
    let metadata = ModelMetadata::development(
        "prediction-rf-development",
        ModelTask::Prediction,
        EXPECTED_RUN_ID,
        checksum,
    );
    Ok((bytes, metadata))
}

fn validate_shared_manifest(manifest: &Value) -> Result<Vec<String>, DevelopmentArtifactError> {
    expect_string(manifest, "run_id", EXPECTED_RUN_ID)?;
    expect_string(manifest, "artifact_kind", EXPECTED_ARTIFACT_KIND)?;
    if manifest["acceptance_eligible"].as_bool() != Some(false) {
        return Err(DevelopmentArtifactError::InvalidManifest {
            field: "acceptance_eligible",
        });
    }
    for (field, expected) in [("window_seconds", 30), ("prediction_horizon_seconds", 60)] {
        if manifest[field].as_u64() != Some(expected) {
            return Err(DevelopmentArtifactError::InvalidManifest { field });
        }
    }
    let columns = string_array(manifest, "feature_columns")?;
    if columns
        .iter()
        .map(String::as_str)
        .ne(EXPECTED_DIAGNOSIS_FEATURES)
    {
        return Err(DevelopmentArtifactError::InvalidManifest {
            field: "feature_columns",
        });
    }
    Ok(columns)
}

fn expect_string(
    manifest: &Value,
    field: &'static str,
    expected: &str,
) -> Result<(), DevelopmentArtifactError> {
    if manifest.get(field).and_then(Value::as_str) == Some(expected) {
        Ok(())
    } else {
        Err(DevelopmentArtifactError::InvalidManifest { field })
    }
}

fn string_array(
    manifest: &Value,
    field: &'static str,
) -> Result<Vec<String>, DevelopmentArtifactError> {
    manifest
        .get(field)
        .and_then(Value::as_array)
        .ok_or(DevelopmentArtifactError::InvalidManifest { field })?
        .iter()
        .map(|value| {
            value
                .as_str()
                .map(str::to_owned)
                .ok_or(DevelopmentArtifactError::InvalidManifest { field })
        })
        .collect()
}

#[cfg(test)]
mod tests {
    use std::path::PathBuf;

    use serde_json::json;
    use sha2::{Digest, Sha256};

    use crate::features::intelligence::domain::{ModelStatus, ModelTask};

    use super::{
        DevelopmentArtifactError, DevelopmentDiagnosisArtifact, EXPECTED_DIAGNOSIS_FEATURES,
        EXPECTED_DIAGNOSIS_LABELS, EXPECTED_MODEL_SHA256,
    };

    const MODEL_FILE: &str = "diagnosis_rf_dev_synthetic.onnx";
    const MODEL_BYTES: &[u8] =
        include_bytes!("../../../../models/development-only/diagnosis_rf_dev_synthetic.onnx");

    fn fixture(
        acceptance_eligible: bool,
        feature_columns: Vec<String>,
        expected_hash: Option<&str>,
    ) -> (tempfile::TempDir, PathBuf, PathBuf) {
        let directory = tempfile::tempdir().expect("create temporary artifact directory");
        let model_path = directory.path().join(MODEL_FILE);
        let manifest_path = directory.path().join("manifest.json");
        let model_bytes = if expected_hash.is_some() {
            b"tampered development model bytes".as_slice()
        } else {
            MODEL_BYTES
        };
        std::fs::write(&model_path, model_bytes).expect("write model fixture");

        let checksum = format!("{:x}", Sha256::digest(model_bytes));
        let manifest = json!({
            "run_id": "20261115T195118Z",
            "artifact_kind": "development_only_synthetic",
            "acceptance_eligible": acceptance_eligible,
            "window_seconds": 30,
            "prediction_horizon_seconds": 60,
            "feature_columns": feature_columns,
            "diagnosis_labels": EXPECTED_DIAGNOSIS_LABELS,
            "models": {
                "diagnosis_rf_dev_synthetic.onnx": expected_hash.unwrap_or(&checksum),
            },
        });
        std::fs::write(
            &manifest_path,
            serde_json::to_vec(&manifest).expect("serialize manifest fixture"),
        )
        .expect("write manifest fixture");

        (directory, model_path, manifest_path)
    }

    fn valid_features() -> Vec<String> {
        EXPECTED_DIAGNOSIS_FEATURES
            .iter()
            .map(|feature| (*feature).to_owned())
            .collect()
    }

    #[test]
    fn valid_manifest_and_hash_remain_development_only_and_ineligible() {
        let (_directory, model_path, manifest_path) = fixture(false, valid_features(), None);

        let artifact = DevelopmentDiagnosisArtifact::load(model_path, manifest_path)
            .expect("valid development artifact loads");

        assert_eq!(artifact.metadata().status(), ModelStatus::DevelopmentOnly);
        assert_eq!(artifact.metadata().task(), ModelTask::Diagnosis);
        assert!(!artifact.metadata().eligible_for_decision());
        assert_eq!(artifact.feature_columns().len(), 14);
        assert_eq!(artifact.labels().len(), 6);
        assert_eq!(artifact.sha256().len(), 64);
    }

    #[test]
    fn hash_mismatch_is_rejected() {
        let (_directory, model_path, manifest_path) =
            fixture(false, valid_features(), Some(EXPECTED_MODEL_SHA256));

        let result = DevelopmentDiagnosisArtifact::load(model_path, manifest_path);

        assert!(matches!(
            result,
            Err(DevelopmentArtifactError::HashMismatch)
        ));
    }

    #[test]
    fn acceptance_eligible_artifact_is_rejected() {
        let (_directory, model_path, manifest_path) = fixture(true, valid_features(), None);

        let result = DevelopmentDiagnosisArtifact::load(model_path, manifest_path);

        assert!(matches!(
            result,
            Err(DevelopmentArtifactError::InvalidManifest {
                field: "acceptance_eligible"
            })
        ));
    }

    #[test]
    fn feature_order_or_schema_mismatch_is_rejected() {
        let mut features = valid_features();
        features.swap(0, 1);
        let (_directory, model_path, manifest_path) = fixture(false, features, None);

        let result = DevelopmentDiagnosisArtifact::load(model_path, manifest_path);

        assert!(matches!(
            result,
            Err(DevelopmentArtifactError::InvalidManifest {
                field: "feature_columns"
            })
        ));
    }
}
