use async_trait::async_trait;
use serde::{Deserialize, Serialize};
use thiserror::Error;
use uuid::Uuid;

use crate::features::intelligence::application::hybrid_diagnosis::{
    DiagnosisWindowMetadata, HybridDiagnosisOutcome,
};

/// Stable key for one diagnosis result per incident, rolling window and model artifact.
#[derive(Clone, Debug, Eq, Hash, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct DiagnosisEvidenceDeduplicationKey {
    pub incident_id: Uuid,
    pub window_start_unix_ms: i64,
    pub window_end_unix_ms: i64,
    pub model_sha256: Option<String>,
}

/// Serializable application record to persist with the incident's diagnosis event.
#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct DiagnosisEvidenceRecord {
    pub incident_id: Uuid,
    pub window: DiagnosisWindowMetadata,
    pub outcome: HybridDiagnosisOutcome,
}

impl DiagnosisEvidenceRecord {
    pub fn new(
        incident_id: Uuid,
        window: DiagnosisWindowMetadata,
        outcome: HybridDiagnosisOutcome,
    ) -> Self {
        Self {
            incident_id,
            window,
            outcome,
        }
    }

    pub fn deduplication_key(&self) -> DiagnosisEvidenceDeduplicationKey {
        DiagnosisEvidenceDeduplicationKey {
            incident_id: self.incident_id,
            window_start_unix_ms: self.window.first_sample_unix_ms,
            window_end_unix_ms: self.window.last_sample_unix_ms,
            model_sha256: self
                .outcome
                .model
                .as_ref()
                .map(|model| model.sha256.to_ascii_lowercase()),
        }
    }
}

#[derive(Clone, Copy, Debug, Eq, PartialEq)]
pub enum PersistDiagnosisOutcome {
    Inserted,
    AlreadyPresent,
}

#[derive(Clone, Copy, Debug, Error, Eq, PartialEq)]
pub enum DiagnosisEvidenceStoreError {
    #[error("diagnosis evidence storage is unavailable")]
    Unavailable,
    #[error("diagnosis evidence record is invalid")]
    InvalidRecord,
}

/// Port for atomically deduplicating and storing a diagnosis result and timeline event.
#[async_trait]
pub trait DiagnosisEvidenceWriter: Send + Sync {
    async fn persist_atomic(
        &self,
        record: DiagnosisEvidenceRecord,
    ) -> Result<PersistDiagnosisOutcome, DiagnosisEvidenceStoreError>;
}
