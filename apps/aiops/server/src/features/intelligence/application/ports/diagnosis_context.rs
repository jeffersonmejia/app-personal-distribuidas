use async_trait::async_trait;
use thiserror::Error;
use uuid::Uuid;

#[derive(Clone, Debug, Eq, PartialEq)]
pub struct PersistedDiagnosisIncident {
    pub id: Uuid,
    pub service_id: String,
    pub first_observed_at_unix_ms: i64,
    pub last_observed_at_unix_ms: i64,
}

#[derive(Clone, Copy, Debug, Error, Eq, PartialEq)]
pub enum DiagnosisContextError {
    #[error("persisted diagnosis context is unavailable")]
    Unavailable,
}

#[async_trait]
pub trait DiagnosisContextSource: Send + Sync {
    async fn active_incidents(
        &self,
    ) -> Result<Vec<PersistedDiagnosisIncident>, DiagnosisContextError>;
}
