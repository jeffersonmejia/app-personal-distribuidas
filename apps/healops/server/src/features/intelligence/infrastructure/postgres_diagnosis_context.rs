use async_trait::async_trait;
use deadpool_postgres::Pool;

use crate::features::intelligence::application::ports::diagnosis_context::{
    DiagnosisContextError, DiagnosisContextSource, PersistedDiagnosisIncident,
};

#[derive(Clone)]
pub struct PostgresDiagnosisContextSource {
    pool: Pool,
}

impl PostgresDiagnosisContextSource {
    pub fn new(pool: Pool) -> Self {
        Self { pool }
    }
}

#[async_trait]
impl DiagnosisContextSource for PostgresDiagnosisContextSource {
    async fn active_incidents(
        &self,
    ) -> Result<Vec<PersistedDiagnosisIncident>, DiagnosisContextError> {
        let client = self.pool.get().await.map_err(|_| {
            tracing::error!("Failed to acquire diagnosis context connection");
            DiagnosisContextError::Unavailable
        })?;
        let rows = client
            .query(
                "SELECT id, service_id, first_observed_at, last_observed_at
                 FROM aiops.ops_incidents
                 WHERE service_id IN ('microservices-orders', 'microservices-products')
                   AND status NOT IN ('RESUELTO', 'FALLIDO')
                 ORDER BY first_observed_at, id",
                &[],
            )
            .await
            .map_err(|_| {
                tracing::error!("Failed to read active diagnosis incidents");
                DiagnosisContextError::Unavailable
            })?;

        rows.into_iter()
            .map(|row| {
                let first_observed_at: chrono::DateTime<chrono::Utc> = row
                    .try_get("first_observed_at")
                    .map_err(|_| DiagnosisContextError::Unavailable)?;
                let last_observed_at: chrono::DateTime<chrono::Utc> = row
                    .try_get("last_observed_at")
                    .map_err(|_| DiagnosisContextError::Unavailable)?;
                Ok(PersistedDiagnosisIncident {
                    id: row
                        .try_get("id")
                        .map_err(|_| DiagnosisContextError::Unavailable)?,
                    service_id: row
                        .try_get("service_id")
                        .map_err(|_| DiagnosisContextError::Unavailable)?,
                    first_observed_at_unix_ms: first_observed_at.timestamp_millis(),
                    last_observed_at_unix_ms: last_observed_at.timestamp_millis(),
                })
            })
            .collect()
    }
}
