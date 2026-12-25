use async_trait::async_trait;
use thiserror::Error;
use uuid::Uuid;

use crate::features::applications::domain::{
    ApplicationSecretMetadata, SupervisedApplicationDetail, SupervisedApplicationSummary,
    UpsertApplicationSecretRequest, UpsertSupervisedApplicationRequest,
};

#[derive(Clone, Copy, Debug, Error, Eq, PartialEq)]
pub enum ApplicationStoreError {
    #[error("application slug already exists")]
    SlugAlreadyExists,
    #[error("application store is unavailable")]
    Unavailable,
    #[error("secret cryptography failed")]
    Crypto,
}

#[async_trait]
pub trait ApplicationsRepository: Send + Sync {
    async fn list(&self) -> Result<Vec<SupervisedApplicationSummary>, ApplicationStoreError>;

    async fn get(
        &self,
        id: Uuid,
    ) -> Result<Option<SupervisedApplicationDetail>, ApplicationStoreError>;

    async fn create(
        &self,
        request: &UpsertSupervisedApplicationRequest,
    ) -> Result<SupervisedApplicationDetail, ApplicationStoreError>;

    async fn update(
        &self,
        id: Uuid,
        request: &UpsertSupervisedApplicationRequest,
    ) -> Result<Option<SupervisedApplicationDetail>, ApplicationStoreError>;

    async fn update_accent_color(
        &self,
        id: Uuid,
        accent_color: &str,
    ) -> Result<Option<SupervisedApplicationSummary>, ApplicationStoreError>;

    async fn update_refresh_interval(
        &self,
        id: Uuid,
        scrape_interval_seconds: i32,
    ) -> Result<Option<SupervisedApplicationSummary>, ApplicationStoreError>;

    async fn delete(&self, id: Uuid) -> Result<bool, ApplicationStoreError>;

    async fn list_secrets(
        &self,
        application_id: Uuid,
    ) -> Result<Option<Vec<ApplicationSecretMetadata>>, ApplicationStoreError>;

    async fn upsert_secret(
        &self,
        application_id: Uuid,
        secret_key: &str,
        request: &UpsertApplicationSecretRequest,
    ) -> Result<Option<ApplicationSecretMetadata>, ApplicationStoreError>;

    async fn delete_secret(
        &self,
        application_id: Uuid,
        secret_key: &str,
    ) -> Result<bool, ApplicationStoreError>;
}
