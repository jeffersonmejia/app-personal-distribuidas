use std::path::PathBuf;

use serde::{Deserialize, Serialize};

/// Optional read-only ONNX diagnosis provider configuration.
/// Read-only by design: it never actuates or bypasses `RecoveryPolicy`.
#[derive(Clone, Debug, Eq, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct OnnxDiagnosisConfig {
    pub model_path: PathBuf,
    pub read_only: bool,
}

#[derive(Clone, Debug, Eq, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct OnnxDiagnosisEvidence {
    pub provider: String,
    pub read_only: bool,
    pub model_available: bool,
    pub note: String,
}

#[derive(Clone, Debug)]
pub struct OnnxDiagnosisProvider {
    config: Option<OnnxDiagnosisConfig>,
}

impl OnnxDiagnosisProvider {
    pub fn from_env() -> Self {
        let config = std::env::var("AIOPS_ONNX_MODEL_PATH")
            .ok()
            .map(|p| p.trim().to_owned())
            .filter(|p| !p.is_empty())
            .map(|p| OnnxDiagnosisConfig {
                model_path: PathBuf::from(p),
                read_only: true,
            });
        Self { config }
    }

    pub fn new(config: Option<OnnxDiagnosisConfig>) -> Self {
        Self { config }
    }

    pub fn is_enabled(&self) -> bool {
        self.config.is_some()
    }

    pub fn inspect_read_only(&self) -> OnnxDiagnosisEvidence {
        match &self.config {
            Some(cfg) => {
                let exists = cfg.model_path.is_file();
                OnnxDiagnosisEvidence {
                    provider: "onnx-readonly".to_owned(),
                    read_only: true,
                    model_available: exists,
                    note: if exists {
                        "ONNX model artifact detected in read-only advisory mode".to_owned()
                    } else {
                        "ONNX model path configured but artifact not present on disk".to_owned()
                    },
                }
            }
            None => OnnxDiagnosisEvidence {
                provider: "onnx-readonly".to_owned(),
                read_only: true,
                model_available: false,
                note: "ONNX read-only provider disabled".to_owned(),
            },
        }
    }
}
