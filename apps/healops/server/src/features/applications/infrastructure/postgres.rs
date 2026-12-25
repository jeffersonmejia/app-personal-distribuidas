use std::{fs, path::Path, sync::Arc};

use async_trait::async_trait;
use chrono::{DateTime, SecondsFormat, Utc};
use deadpool_postgres::{Pool, tokio_postgres::error::SqlState};
use uuid::Uuid;

use crate::features::{
    applications::{
        application::{ApplicationStoreError, ApplicationsRepository},
        domain::{
            ApplicationEnvironment, ApplicationSecretMetadata, SupervisedApplicationDetail,
            SupervisedApplicationSummary, SupervisedServiceConfig, SupervisedServiceKind,
            UpsertApplicationSecretRequest, UpsertSupervisedApplicationRequest,
        },
        infrastructure::crypto::{SecretCipher, mask_secret_preview},
    },
    rules::domain::RuleThresholds,
};

#[derive(Clone)]
pub struct PostgresApplicationsRepository {
    pool: Pool,
    cipher: Arc<SecretCipher>,
}

impl PostgresApplicationsRepository {
    pub fn new(pool: Pool, cipher: Arc<SecretCipher>) -> Self {
        Self { pool, cipher }
    }

    pub async fn get_thresholds(
        &self,
        application_id: Uuid,
    ) -> Result<Option<RuleThresholds>, ApplicationStoreError> {
        let client = self.pool.get().await.map_err(|error| {
            tracing::error!(error = %error, "Failed to acquire connection for rule thresholds");
            ApplicationStoreError::Unavailable
        })?;
        let row = client
            .query_opt(
                "SELECT http5xx_rate_threshold, latency_p95_ms_threshold, cpu_usage_threshold,
                        memory_usage_threshold, stale_after_seconds
                 FROM aiops.supervised_applications
                 WHERE id = $1",
                &[&application_id],
            )
            .await
            .map_err(|_| ApplicationStoreError::Unavailable)?;

        row.map(|row| row_to_thresholds(&row)).transpose()
    }

    pub async fn get_thresholds_by_slug(
        &self,
        slug: &str,
    ) -> Result<Option<RuleThresholds>, ApplicationStoreError> {
        let client = self
            .pool
            .get()
            .await
            .map_err(|_| ApplicationStoreError::Unavailable)?;
        let row = client
            .query_opt(
                "SELECT http5xx_rate_threshold, latency_p95_ms_threshold, cpu_usage_threshold,
                        memory_usage_threshold, stale_after_seconds
                 FROM aiops.supervised_applications
                 WHERE slug = $1",
                &[&slug],
            )
            .await
            .map_err(|_| ApplicationStoreError::Unavailable)?;

        row.map(|row| row_to_thresholds(&row)).transpose()
    }

    /// Seeds encrypted secrets for `microservices-lab` on startup only when the
    /// seeded application exists and currently has zero secrets.
    pub async fn seed_microservices_lab_secrets_if_empty(
        &self,
        secrets_dir: &Path,
    ) -> Result<(), ApplicationStoreError> {
        let mut client = self.pool.get().await.map_err(|error| {
            tracing::error!(error = %error, "Failed to acquire connection for secret seeding");
            ApplicationStoreError::Unavailable
        })?;
        let tx = client
            .transaction()
            .await
            .map_err(|_| ApplicationStoreError::Unavailable)?;

        let Some(app_row) = tx
            .query_opt(
                "SELECT id FROM aiops.supervised_applications WHERE slug = 'microservices-lab' FOR UPDATE",
                &[],
            )
            .await
            .map_err(|_| ApplicationStoreError::Unavailable)?
        else {
            tx.commit()
                .await
                .map_err(|_| ApplicationStoreError::Unavailable)?;
            return Ok(());
        };
        let app_id: Uuid = app_row.get("id");
        let existing_count: i64 = tx
            .query_one(
                "SELECT count(*) FROM aiops.supervised_application_secrets WHERE application_id = $1",
                &[&app_id],
            )
            .await
            .map_err(|_| ApplicationStoreError::Unavailable)?
            .get(0);
        if existing_count > 0 {
            tx.commit()
                .await
                .map_err(|_| ApplicationStoreError::Unavailable)?;
            return Ok(());
        }

        let candidates = [
            (
                "LAB_AUTH_BOOTSTRAP_KEY",
                secrets_dir.join("microservices-auth-bootstrap-key"),
                "Clave bootstrap de Auth en Microservices Lab",
            ),
            (
                "LAB_AUTH_JWT_PUBLIC_KEY",
                secrets_dir.join("microservices-auth-public-key.pem"),
                "Clave pública JWT RS256 de Microservices Lab",
            ),
        ];

        for (secret_key, file_path, description) in candidates {
            let Ok(metadata) = fs::symlink_metadata(&file_path) else {
                continue;
            };
            if !metadata.file_type().is_file() {
                continue;
            }
            let Ok(raw) = fs::read_to_string(&file_path) else {
                continue;
            };
            let trimmed = raw.trim();
            if trimmed.is_empty() || trimmed.chars().count() > 8_192 {
                continue;
            }
            let key_version = 1_i32;
            let (ciphertext, nonce) = self
                .cipher
                .encrypt(app_id, secret_key, key_version, trimmed)
                .map_err(|_| ApplicationStoreError::Crypto)?;
            let masked_preview = mask_secret_preview(trimmed);
            let secret_id = Uuid::new_v4();
            tx.execute(
                "INSERT INTO aiops.supervised_application_secrets (
                    id, application_id, secret_key, description, ciphertext, nonce, masked_preview, key_version
                 ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8)
                 ON CONFLICT (application_id, secret_key) DO NOTHING",
                &[
                    &secret_id,
                    &app_id,
                    &secret_key,
                    &description,
                    &ciphertext,
                    &nonce,
                    &masked_preview,
                    &key_version,
                ],
            )
            .await
            .map_err(|_| ApplicationStoreError::Unavailable)?;
        }

        tx.commit()
            .await
            .map_err(|_| ApplicationStoreError::Unavailable)?;
        Ok(())
    }
}

#[async_trait]
impl ApplicationsRepository for PostgresApplicationsRepository {
    async fn list(&self) -> Result<Vec<SupervisedApplicationSummary>, ApplicationStoreError> {
        let client = self
            .pool
            .get()
            .await
            .map_err(|_| ApplicationStoreError::Unavailable)?;
        let rows = client
            .query(
                "SELECT a.id, a.slug, a.name, a.description, a.environment, a.enabled, a.accent_color,
                        a.prometheus_base_url, a.scrape_interval_seconds, a.updated_at,
                        (SELECT count(*) FROM aiops.supervised_application_services s WHERE s.application_id = a.id) AS service_count,
                        (SELECT count(*) FROM aiops.supervised_application_secrets k WHERE k.application_id = a.id) AS secret_count
                 FROM aiops.supervised_applications a
                 ORDER BY a.slug ASC",
                &[],
            )
            .await
            .map_err(|_| ApplicationStoreError::Unavailable)?;

        rows.into_iter()
            .map(|row| {
                let env_str: String = row
                    .try_get("environment")
                    .map_err(|_| ApplicationStoreError::Unavailable)?;
                let environment = ApplicationEnvironment::from_db_str(&env_str)
                    .ok_or(ApplicationStoreError::Unavailable)?;
                let service_count: i64 = row
                    .try_get("service_count")
                    .map_err(|_| ApplicationStoreError::Unavailable)?;
                let secret_count: i64 = row
                    .try_get("secret_count")
                    .map_err(|_| ApplicationStoreError::Unavailable)?;
                let updated_at: DateTime<Utc> = row
                    .try_get("updated_at")
                    .map_err(|_| ApplicationStoreError::Unavailable)?;
                Ok(SupervisedApplicationSummary {
                    id: row
                        .try_get("id")
                        .map_err(|_| ApplicationStoreError::Unavailable)?,
                    slug: row
                        .try_get("slug")
                        .map_err(|_| ApplicationStoreError::Unavailable)?,
                    name: row
                        .try_get("name")
                        .map_err(|_| ApplicationStoreError::Unavailable)?,
                    description: row
                        .try_get("description")
                        .map_err(|_| ApplicationStoreError::Unavailable)?,
                    environment,
                    enabled: row
                        .try_get("enabled")
                        .map_err(|_| ApplicationStoreError::Unavailable)?,
                    accent_color: row
                        .try_get("accent_color")
                        .map_err(|_| ApplicationStoreError::Unavailable)?,
                    prometheus_base_url: row
                        .try_get("prometheus_base_url")
                        .map_err(|_| ApplicationStoreError::Unavailable)?,
                    scrape_interval_seconds: row
                        .try_get("scrape_interval_seconds")
                        .map_err(|_| ApplicationStoreError::Unavailable)?,
                    service_count: usize::try_from(service_count.max(0)).unwrap_or(usize::MAX),
                    secret_count: usize::try_from(secret_count.max(0)).unwrap_or(usize::MAX),
                    updated_at: format_utc(updated_at),
                })
            })
            .collect()
    }

    async fn get(
        &self,
        id: Uuid,
    ) -> Result<Option<SupervisedApplicationDetail>, ApplicationStoreError> {
        let mut connection = self
            .pool
            .get()
            .await
            .map_err(|_| ApplicationStoreError::Unavailable)?;
        let tx = connection
            .build_transaction()
            .isolation_level(deadpool_postgres::tokio_postgres::IsolationLevel::RepeatableRead)
            .read_only(true)
            .start()
            .await
            .map_err(|_| ApplicationStoreError::Unavailable)?;

        let detail = load_detail_in_tx(&tx, id).await?;
        tx.commit()
            .await
            .map_err(|_| ApplicationStoreError::Unavailable)?;
        Ok(detail)
    }

    async fn create(
        &self,
        request: &UpsertSupervisedApplicationRequest,
    ) -> Result<SupervisedApplicationDetail, ApplicationStoreError> {
        let mut client = self
            .pool
            .get()
            .await
            .map_err(|_| ApplicationStoreError::Unavailable)?;
        let tx = client
            .transaction()
            .await
            .map_err(|_| ApplicationStoreError::Unavailable)?;

        let app_id = Uuid::new_v4();
        let insert_res = tx
            .execute(
                "INSERT INTO aiops.supervised_applications (
                    id, slug, name, description, environment, enabled, accent_color, prometheus_base_url,
                    scrape_interval_seconds, http5xx_rate_threshold, latency_p95_ms_threshold,
                    cpu_usage_threshold, memory_usage_threshold, stale_after_seconds
                 ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14)",
                &[
                    &app_id,
                    &request.slug,
                    &request.name,
                    &request.description,
                    &request.environment.as_db_str(),
                    &request.enabled,
                    &request.accent_color,
                    &request.prometheus_base_url,
                    &request.scrape_interval_seconds,
                    &request.thresholds.http5xx_rate_threshold,
                    &request.thresholds.latency_p95_ms_threshold,
                    &request.thresholds.cpu_usage_threshold,
                    &request.thresholds.memory_usage_threshold,
                    &request.thresholds.stale_after_seconds,
                ],
            )
            .await;

        if let Err(error) = insert_res {
            if is_unique_violation(&error) {
                return Err(ApplicationStoreError::SlugAlreadyExists);
            }
            return Err(ApplicationStoreError::Unavailable);
        }

        insert_services_in_tx(&tx, app_id, &request.services).await?;
        let detail = load_detail_in_tx(&tx, app_id)
            .await?
            .ok_or(ApplicationStoreError::Unavailable)?;
        tx.commit()
            .await
            .map_err(|_| ApplicationStoreError::Unavailable)?;
        Ok(detail)
    }

    async fn update(
        &self,
        id: Uuid,
        request: &UpsertSupervisedApplicationRequest,
    ) -> Result<Option<SupervisedApplicationDetail>, ApplicationStoreError> {
        let mut client = self
            .pool
            .get()
            .await
            .map_err(|_| ApplicationStoreError::Unavailable)?;
        let tx = client
            .transaction()
            .await
            .map_err(|_| ApplicationStoreError::Unavailable)?;

        let exists = tx
            .query_opt(
                "SELECT id FROM aiops.supervised_applications WHERE id = $1 FOR UPDATE",
                &[&id],
            )
            .await
            .map_err(|_| ApplicationStoreError::Unavailable)?;
        if exists.is_none() {
            tx.commit()
                .await
                .map_err(|_| ApplicationStoreError::Unavailable)?;
            return Ok(None);
        }

        let update_res = tx
            .execute(
                "UPDATE aiops.supervised_applications
                 SET slug = $2,
                     name = $3,
                     description = $4,
                     environment = $5,
                     enabled = $6,
                     accent_color = $7,
                     prometheus_base_url = $8,
                     scrape_interval_seconds = $9,
                     http5xx_rate_threshold = $10,
                     latency_p95_ms_threshold = $11,
                     cpu_usage_threshold = $12,
                     memory_usage_threshold = $13,
                     stale_after_seconds = $14,
                     updated_at = statement_timestamp()
                 WHERE id = $1",
                &[
                    &id,
                    &request.slug,
                    &request.name,
                    &request.description,
                    &request.environment.as_db_str(),
                    &request.enabled,
                    &request.accent_color,
                    &request.prometheus_base_url,
                    &request.scrape_interval_seconds,
                    &request.thresholds.http5xx_rate_threshold,
                    &request.thresholds.latency_p95_ms_threshold,
                    &request.thresholds.cpu_usage_threshold,
                    &request.thresholds.memory_usage_threshold,
                    &request.thresholds.stale_after_seconds,
                ],
            )
            .await;

        if let Err(error) = update_res {
            if is_unique_violation(&error) {
                return Err(ApplicationStoreError::SlugAlreadyExists);
            }
            return Err(ApplicationStoreError::Unavailable);
        }

        tx.execute(
            "DELETE FROM aiops.supervised_application_services WHERE application_id = $1",
            &[&id],
        )
        .await
        .map_err(|_| ApplicationStoreError::Unavailable)?;

        insert_services_in_tx(&tx, id, &request.services).await?;
        let detail = load_detail_in_tx(&tx, id)
            .await?
            .ok_or(ApplicationStoreError::Unavailable)?;
        tx.commit()
            .await
            .map_err(|_| ApplicationStoreError::Unavailable)?;
        Ok(Some(detail))
    }

    async fn update_accent_color(
        &self,
        id: Uuid,
        accent_color: &str,
    ) -> Result<Option<SupervisedApplicationSummary>, ApplicationStoreError> {
        let client = self
            .pool
            .get()
            .await
            .map_err(|_| ApplicationStoreError::Unavailable)?;
        let Some(row) = client
            .query_opt(
                "UPDATE aiops.supervised_applications a
                 SET accent_color = $2,
                     updated_at = statement_timestamp()
                 WHERE a.id = $1
                 RETURNING a.id, a.slug, a.name, a.description, a.environment, a.enabled, a.accent_color,
                           a.prometheus_base_url, a.scrape_interval_seconds, a.updated_at,
                           (SELECT count(*) FROM aiops.supervised_application_services s WHERE s.application_id = a.id) AS service_count,
                           (SELECT count(*) FROM aiops.supervised_application_secrets k WHERE k.application_id = a.id) AS secret_count",
                &[&id, &accent_color],
            )
            .await
            .map_err(|_| ApplicationStoreError::Unavailable)?
        else {
            return Ok(None);
        };
        let env_str: String = row
            .try_get("environment")
            .map_err(|_| ApplicationStoreError::Unavailable)?;
        let environment = ApplicationEnvironment::from_db_str(&env_str)
            .ok_or(ApplicationStoreError::Unavailable)?;
        let service_count: i64 = row
            .try_get("service_count")
            .map_err(|_| ApplicationStoreError::Unavailable)?;
        let secret_count: i64 = row
            .try_get("secret_count")
            .map_err(|_| ApplicationStoreError::Unavailable)?;
        let updated_at: DateTime<Utc> = row
            .try_get("updated_at")
            .map_err(|_| ApplicationStoreError::Unavailable)?;
        Ok(Some(SupervisedApplicationSummary {
            id: row
                .try_get("id")
                .map_err(|_| ApplicationStoreError::Unavailable)?,
            slug: row
                .try_get("slug")
                .map_err(|_| ApplicationStoreError::Unavailable)?,
            name: row
                .try_get("name")
                .map_err(|_| ApplicationStoreError::Unavailable)?,
            description: row
                .try_get("description")
                .map_err(|_| ApplicationStoreError::Unavailable)?,
            environment,
            enabled: row
                .try_get("enabled")
                .map_err(|_| ApplicationStoreError::Unavailable)?,
            accent_color: row
                .try_get("accent_color")
                .map_err(|_| ApplicationStoreError::Unavailable)?,
            prometheus_base_url: row
                .try_get("prometheus_base_url")
                .map_err(|_| ApplicationStoreError::Unavailable)?,
            scrape_interval_seconds: row
                .try_get("scrape_interval_seconds")
                .map_err(|_| ApplicationStoreError::Unavailable)?,
            service_count: usize::try_from(service_count.max(0)).unwrap_or(usize::MAX),
            secret_count: usize::try_from(secret_count.max(0)).unwrap_or(usize::MAX),
            updated_at: format_utc(updated_at),
        }))
    }

    async fn update_refresh_interval(
        &self,
        id: Uuid,
        scrape_interval_seconds: i32,
    ) -> Result<Option<SupervisedApplicationSummary>, ApplicationStoreError> {
        let client = self
            .pool
            .get()
            .await
            .map_err(|_| ApplicationStoreError::Unavailable)?;
        let Some(row) = client
            .query_opt(
                "UPDATE aiops.supervised_applications a
                 SET scrape_interval_seconds = $2,
                     updated_at = statement_timestamp()
                 WHERE a.id = $1
                 RETURNING a.id, a.slug, a.name, a.description, a.environment, a.enabled, a.accent_color,
                           a.prometheus_base_url, a.scrape_interval_seconds, a.updated_at,
                           (SELECT count(*) FROM aiops.supervised_application_services s WHERE s.application_id = a.id) AS service_count,
                           (SELECT count(*) FROM aiops.supervised_application_secrets k WHERE k.application_id = a.id) AS secret_count",
                &[&id, &scrape_interval_seconds],
            )
            .await
            .map_err(|_| ApplicationStoreError::Unavailable)?
        else {
            return Ok(None);
        };
        let env_str: String = row
            .try_get("environment")
            .map_err(|_| ApplicationStoreError::Unavailable)?;
        let environment = ApplicationEnvironment::from_db_str(&env_str)
            .ok_or(ApplicationStoreError::Unavailable)?;
        let service_count: i64 = row
            .try_get("service_count")
            .map_err(|_| ApplicationStoreError::Unavailable)?;
        let secret_count: i64 = row
            .try_get("secret_count")
            .map_err(|_| ApplicationStoreError::Unavailable)?;
        let updated_at: DateTime<Utc> = row
            .try_get("updated_at")
            .map_err(|_| ApplicationStoreError::Unavailable)?;
        Ok(Some(SupervisedApplicationSummary {
            id: row
                .try_get("id")
                .map_err(|_| ApplicationStoreError::Unavailable)?,
            slug: row
                .try_get("slug")
                .map_err(|_| ApplicationStoreError::Unavailable)?,
            name: row
                .try_get("name")
                .map_err(|_| ApplicationStoreError::Unavailable)?,
            description: row
                .try_get("description")
                .map_err(|_| ApplicationStoreError::Unavailable)?,
            environment,
            enabled: row
                .try_get("enabled")
                .map_err(|_| ApplicationStoreError::Unavailable)?,
            accent_color: row
                .try_get("accent_color")
                .map_err(|_| ApplicationStoreError::Unavailable)?,
            prometheus_base_url: row
                .try_get("prometheus_base_url")
                .map_err(|_| ApplicationStoreError::Unavailable)?,
            scrape_interval_seconds: row
                .try_get("scrape_interval_seconds")
                .map_err(|_| ApplicationStoreError::Unavailable)?,
            service_count: usize::try_from(service_count.max(0)).unwrap_or(usize::MAX),
            secret_count: usize::try_from(secret_count.max(0)).unwrap_or(usize::MAX),
            updated_at: format_utc(updated_at),
        }))
    }

    async fn delete(&self, id: Uuid) -> Result<bool, ApplicationStoreError> {
        let client = self
            .pool
            .get()
            .await
            .map_err(|_| ApplicationStoreError::Unavailable)?;
        let deleted = client
            .execute(
                "DELETE FROM aiops.supervised_applications WHERE id = $1",
                &[&id],
            )
            .await
            .map_err(|_| ApplicationStoreError::Unavailable)?;
        Ok(deleted > 0)
    }

    async fn list_secrets(
        &self,
        application_id: Uuid,
    ) -> Result<Option<Vec<ApplicationSecretMetadata>>, ApplicationStoreError> {
        let mut connection = self
            .pool
            .get()
            .await
            .map_err(|_| ApplicationStoreError::Unavailable)?;
        let tx = connection
            .build_transaction()
            .isolation_level(deadpool_postgres::tokio_postgres::IsolationLevel::RepeatableRead)
            .read_only(true)
            .start()
            .await
            .map_err(|_| ApplicationStoreError::Unavailable)?;

        let exists = tx
            .query_opt(
                "SELECT id FROM aiops.supervised_applications WHERE id = $1",
                &[&application_id],
            )
            .await
            .map_err(|_| ApplicationStoreError::Unavailable)?;
        if exists.is_none() {
            tx.commit()
                .await
                .map_err(|_| ApplicationStoreError::Unavailable)?;
            return Ok(None);
        }

        let secrets = load_secrets_in_tx(&tx, application_id).await?;
        tx.commit()
            .await
            .map_err(|_| ApplicationStoreError::Unavailable)?;
        Ok(Some(secrets))
    }

    async fn upsert_secret(
        &self,
        application_id: Uuid,
        secret_key: &str,
        request: &UpsertApplicationSecretRequest,
    ) -> Result<Option<ApplicationSecretMetadata>, ApplicationStoreError> {
        let mut client = self
            .pool
            .get()
            .await
            .map_err(|_| ApplicationStoreError::Unavailable)?;
        let tx = client
            .transaction()
            .await
            .map_err(|_| ApplicationStoreError::Unavailable)?;

        let exists = tx
            .query_opt(
                "SELECT id FROM aiops.supervised_applications WHERE id = $1 FOR UPDATE",
                &[&application_id],
            )
            .await
            .map_err(|_| ApplicationStoreError::Unavailable)?;
        if exists.is_none() {
            tx.commit()
                .await
                .map_err(|_| ApplicationStoreError::Unavailable)?;
            return Ok(None);
        }

        let existing = tx
            .query_opt(
                "SELECT key_version FROM aiops.supervised_application_secrets
                 WHERE application_id = $1 AND secret_key = $2 FOR UPDATE",
                &[&application_id, &secret_key],
            )
            .await
            .map_err(|_| ApplicationStoreError::Unavailable)?;

        let next_version = match existing {
            Some(row) => {
                let current: i32 = row
                    .try_get("key_version")
                    .map_err(|_| ApplicationStoreError::Unavailable)?;
                current
                    .checked_add(1)
                    .ok_or(ApplicationStoreError::Unavailable)?
            }
            None => 1,
        };

        let (ciphertext, nonce) = self
            .cipher
            .encrypt(application_id, secret_key, next_version, &request.value)
            .map_err(|_| ApplicationStoreError::Crypto)?;
        let masked_preview = mask_secret_preview(&request.value);
        let secret_id = Uuid::new_v4();

        let row = tx
            .query_one(
                "INSERT INTO aiops.supervised_application_secrets (
                    id, application_id, secret_key, description, ciphertext, nonce, masked_preview, key_version
                 ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8)
                 ON CONFLICT (application_id, secret_key) DO UPDATE SET
                    description = EXCLUDED.description,
                    ciphertext = EXCLUDED.ciphertext,
                    nonce = EXCLUDED.nonce,
                    masked_preview = EXCLUDED.masked_preview,
                    key_version = EXCLUDED.key_version,
                    updated_at = statement_timestamp()
                 RETURNING id, secret_key, description, masked_preview, key_version, created_at, updated_at",
                &[
                    &secret_id,
                    &application_id,
                    &secret_key,
                    &request.description,
                    &ciphertext,
                    &nonce,
                    &masked_preview,
                    &next_version,
                ],
            )
            .await
            .map_err(|_| ApplicationStoreError::Unavailable)?;

        tx.execute(
            "UPDATE aiops.supervised_applications SET updated_at = statement_timestamp() WHERE id = $1",
            &[&application_id],
        )
        .await
        .map_err(|_| ApplicationStoreError::Unavailable)?;

        let metadata = row_to_secret_metadata(&row)?;
        tx.commit()
            .await
            .map_err(|_| ApplicationStoreError::Unavailable)?;
        Ok(Some(metadata))
    }

    async fn delete_secret(
        &self,
        application_id: Uuid,
        secret_key: &str,
    ) -> Result<bool, ApplicationStoreError> {
        let mut client = self
            .pool
            .get()
            .await
            .map_err(|_| ApplicationStoreError::Unavailable)?;
        let tx = client
            .transaction()
            .await
            .map_err(|_| ApplicationStoreError::Unavailable)?;

        let deleted = tx
            .execute(
                "DELETE FROM aiops.supervised_application_secrets
                 WHERE application_id = $1 AND secret_key = $2",
                &[&application_id, &secret_key],
            )
            .await
            .map_err(|_| ApplicationStoreError::Unavailable)?;

        if deleted > 0 {
            tx.execute(
                "UPDATE aiops.supervised_applications SET updated_at = statement_timestamp() WHERE id = $1",
                &[&application_id],
            )
            .await
            .map_err(|_| ApplicationStoreError::Unavailable)?;
        }

        tx.commit()
            .await
            .map_err(|_| ApplicationStoreError::Unavailable)?;
        Ok(deleted > 0)
    }
}

async fn insert_services_in_tx(
    tx: &deadpool_postgres::Transaction<'_>,
    application_id: Uuid,
    services: &[crate::features::applications::domain::SupervisedServiceInput],
) -> Result<(), ApplicationStoreError> {
    for service in services {
        let service_id = Uuid::new_v4();
        let depends_on = serde_json::to_value(&service.depends_on)
            .map_err(|_| ApplicationStoreError::Unavailable)?;
        tx.execute(
            "INSERT INTO aiops.supervised_application_services (
                id, application_id, service_key, display_name, kind, base_url, health_path, metrics_path, depends_on
             ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9)",
            &[
                &service_id,
                &application_id,
                &service.service_key,
                &service.display_name,
                &service.kind.as_db_str(),
                &service.base_url,
                &service.health_path,
                &service.metrics_path,
                &depends_on,
            ],
        )
        .await
        .map_err(|_| ApplicationStoreError::Unavailable)?;
    }
    Ok(())
}

async fn load_detail_in_tx(
    tx: &deadpool_postgres::Transaction<'_>,
    id: Uuid,
) -> Result<Option<SupervisedApplicationDetail>, ApplicationStoreError> {
    let Some(app_row) = tx
        .query_opt(
            "SELECT id, slug, name, description, environment, enabled, accent_color, prometheus_base_url,
                    scrape_interval_seconds, http5xx_rate_threshold, latency_p95_ms_threshold,
                    cpu_usage_threshold, memory_usage_threshold, stale_after_seconds,
                    created_at, updated_at
             FROM aiops.supervised_applications
             WHERE id = $1",
            &[&id],
        )
        .await
        .map_err(|_| ApplicationStoreError::Unavailable)?
    else {
        return Ok(None);
    };

    let service_rows = tx
        .query(
            "SELECT id, service_key, display_name, kind, base_url, health_path, metrics_path, depends_on
             FROM aiops.supervised_application_services
             WHERE application_id = $1
             ORDER BY service_key ASC",
            &[&id],
        )
        .await
        .map_err(|_| ApplicationStoreError::Unavailable)?;

    let mut services = Vec::with_capacity(service_rows.len());
    for row in service_rows {
        let kind_str: String = row
            .try_get("kind")
            .map_err(|_| ApplicationStoreError::Unavailable)?;
        let kind = SupervisedServiceKind::from_db_str(&kind_str)
            .ok_or(ApplicationStoreError::Unavailable)?;
        let depends_json: serde_json::Value = row
            .try_get("depends_on")
            .map_err(|_| ApplicationStoreError::Unavailable)?;
        let depends_on: Vec<String> =
            serde_json::from_value(depends_json).map_err(|_| ApplicationStoreError::Unavailable)?;
        services.push(SupervisedServiceConfig {
            id: row
                .try_get("id")
                .map_err(|_| ApplicationStoreError::Unavailable)?,
            service_key: row
                .try_get("service_key")
                .map_err(|_| ApplicationStoreError::Unavailable)?,
            display_name: row
                .try_get("display_name")
                .map_err(|_| ApplicationStoreError::Unavailable)?,
            kind,
            base_url: row
                .try_get("base_url")
                .map_err(|_| ApplicationStoreError::Unavailable)?,
            health_path: row
                .try_get("health_path")
                .map_err(|_| ApplicationStoreError::Unavailable)?,
            metrics_path: row
                .try_get("metrics_path")
                .map_err(|_| ApplicationStoreError::Unavailable)?,
            depends_on,
        });
    }

    let secrets = load_secrets_in_tx(tx, id).await?;
    let env_str: String = app_row
        .try_get("environment")
        .map_err(|_| ApplicationStoreError::Unavailable)?;
    let environment =
        ApplicationEnvironment::from_db_str(&env_str).ok_or(ApplicationStoreError::Unavailable)?;
    let created_at: DateTime<Utc> = app_row
        .try_get("created_at")
        .map_err(|_| ApplicationStoreError::Unavailable)?;
    let updated_at: DateTime<Utc> = app_row
        .try_get("updated_at")
        .map_err(|_| ApplicationStoreError::Unavailable)?;
    let thresholds = row_to_thresholds(&app_row)?;
    let service_count = services.len();
    let secret_count = secrets.len();

    Ok(Some(SupervisedApplicationDetail {
        id: app_row
            .try_get("id")
            .map_err(|_| ApplicationStoreError::Unavailable)?,
        slug: app_row
            .try_get("slug")
            .map_err(|_| ApplicationStoreError::Unavailable)?,
        name: app_row
            .try_get("name")
            .map_err(|_| ApplicationStoreError::Unavailable)?,
        description: app_row
            .try_get("description")
            .map_err(|_| ApplicationStoreError::Unavailable)?,
        environment,
        enabled: app_row
            .try_get("enabled")
            .map_err(|_| ApplicationStoreError::Unavailable)?,
        accent_color: app_row
            .try_get("accent_color")
            .map_err(|_| ApplicationStoreError::Unavailable)?,
        prometheus_base_url: app_row
            .try_get("prometheus_base_url")
            .map_err(|_| ApplicationStoreError::Unavailable)?,
        scrape_interval_seconds: app_row
            .try_get("scrape_interval_seconds")
            .map_err(|_| ApplicationStoreError::Unavailable)?,
        service_count,
        secret_count,
        thresholds,
        services,
        secrets,
        created_at: format_utc(created_at),
        updated_at: format_utc(updated_at),
    }))
}

async fn load_secrets_in_tx(
    tx: &deadpool_postgres::Transaction<'_>,
    application_id: Uuid,
) -> Result<Vec<ApplicationSecretMetadata>, ApplicationStoreError> {
    let rows = tx
        .query(
            "SELECT id, secret_key, description, masked_preview, key_version, created_at, updated_at
             FROM aiops.supervised_application_secrets
             WHERE application_id = $1
             ORDER BY secret_key ASC",
            &[&application_id],
        )
        .await
        .map_err(|_| ApplicationStoreError::Unavailable)?;
    rows.iter().map(row_to_secret_metadata).collect()
}

fn row_to_secret_metadata(
    row: &deadpool_postgres::tokio_postgres::Row,
) -> Result<ApplicationSecretMetadata, ApplicationStoreError> {
    let created_at: DateTime<Utc> = row
        .try_get("created_at")
        .map_err(|_| ApplicationStoreError::Unavailable)?;
    let updated_at: DateTime<Utc> = row
        .try_get("updated_at")
        .map_err(|_| ApplicationStoreError::Unavailable)?;
    Ok(ApplicationSecretMetadata {
        id: row
            .try_get("id")
            .map_err(|_| ApplicationStoreError::Unavailable)?,
        secret_key: row
            .try_get("secret_key")
            .map_err(|_| ApplicationStoreError::Unavailable)?,
        description: row
            .try_get("description")
            .map_err(|_| ApplicationStoreError::Unavailable)?,
        masked_preview: row
            .try_get("masked_preview")
            .map_err(|_| ApplicationStoreError::Unavailable)?,
        key_version: row
            .try_get("key_version")
            .map_err(|_| ApplicationStoreError::Unavailable)?,
        created_at: format_utc(created_at),
        updated_at: format_utc(updated_at),
    })
}

fn row_to_thresholds(
    row: &deadpool_postgres::tokio_postgres::Row,
) -> Result<RuleThresholds, ApplicationStoreError> {
    Ok(RuleThresholds {
        http5xx_rate_threshold: row
            .try_get("http5xx_rate_threshold")
            .map_err(|_| ApplicationStoreError::Unavailable)?,
        latency_p95_ms_threshold: row
            .try_get("latency_p95_ms_threshold")
            .map_err(|_| ApplicationStoreError::Unavailable)?,
        cpu_usage_threshold: row
            .try_get("cpu_usage_threshold")
            .map_err(|_| ApplicationStoreError::Unavailable)?,
        memory_usage_threshold: row
            .try_get("memory_usage_threshold")
            .map_err(|_| ApplicationStoreError::Unavailable)?,
        stale_after_seconds: row
            .try_get("stale_after_seconds")
            .map_err(|_| ApplicationStoreError::Unavailable)?,
    })
}

fn format_utc(dt: DateTime<Utc>) -> String {
    dt.to_rfc3339_opts(SecondsFormat::AutoSi, true)
}

fn is_unique_violation(error: &deadpool_postgres::tokio_postgres::Error) -> bool {
    error
        .as_db_error()
        .is_some_and(|db| *db.code() == SqlState::UNIQUE_VIOLATION)
}
