pub mod http;
pub mod paypal;
pub mod postgres;

use std::sync::Arc;

use chrono::{DateTime, Utc};
use serde::Serialize;
use thiserror::Error;
use uuid::Uuid;

use crate::{features::auth::domain::PlanTier, security::secrets::SecretStore};

#[derive(Debug, Error)]
pub enum BillingError {
    #[error("billing is not configured: {0}")]
    NotConfigured(String),
    #[error("workspace was not found for user")]
    WorkspaceNotFound,
    #[error("subscription was not found")]
    SubscriptionNotFound,
    #[error("paypal api error: {0}")]
    PayPalApi(String),
    #[error("paypal webhook signature verification failed")]
    WebhookVerificationFailed,
    #[error("database error: {0}")]
    Database(String),
    #[error("invalid billing state: {0}")]
    InvalidState(String),
    #[error("forbidden")]
    Forbidden,
}

#[derive(Clone, Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct SubscriptionRecord {
    pub id: Uuid,
    pub workspace_id: Uuid,
    pub provider: String,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub provider_subscription_id: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub provider_plan_id: Option<String>,
    pub plan_tier: PlanTier,
    pub status: String,
    #[serde(
        skip_serializing_if = "Option::is_none",
        serialize_with = "serialize_opt_rfc3339"
    )]
    pub current_period_start: Option<DateTime<Utc>>,
    #[serde(
        skip_serializing_if = "Option::is_none",
        serialize_with = "serialize_opt_rfc3339"
    )]
    pub current_period_end: Option<DateTime<Utc>>,
    pub cancel_at_period_end: bool,
    #[serde(
        skip_serializing_if = "Option::is_none",
        serialize_with = "serialize_opt_rfc3339"
    )]
    pub grace_until: Option<DateTime<Utc>>,
    #[serde(serialize_with = "serialize_rfc3339")]
    pub updated_at: DateTime<Utc>,
}

#[derive(Clone, Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct BillingTransactionRecord {
    pub id: Uuid,
    pub subscription_id: Uuid,
    pub provider_sale_id: String,
    pub amount_cents: i64,
    pub currency: String,
    pub status: String,
    #[serde(serialize_with = "serialize_rfc3339")]
    pub paid_at: DateTime<Utc>,
}

fn serialize_rfc3339<S>(dt: &DateTime<Utc>, serializer: S) -> Result<S::Ok, S::Error>
where
    S: serde::Serializer,
{
    serializer.serialize_str(&dt.to_rfc3339_opts(chrono::SecondsFormat::AutoSi, true))
}

fn serialize_opt_rfc3339<S>(dt: &Option<DateTime<Utc>>, serializer: S) -> Result<S::Ok, S::Error>
where
    S: serde::Serializer,
{
    match dt {
        Some(value) => {
            serializer.serialize_str(&value.to_rfc3339_opts(chrono::SecondsFormat::AutoSi, true))
        }
        None => serializer.serialize_none(),
    }
}

#[derive(Clone)]
pub struct BillingState {
    pub paypal: Arc<paypal::PayPalClient>,
    pub repo: Arc<postgres::PostgresBillingRepository>,
    pub secrets: Arc<SecretStore>,
}

impl BillingState {
    pub fn new(
        secrets: Arc<SecretStore>,
        pool: deadpool_postgres::Pool,
    ) -> Result<Self, BillingError> {
        let paypal = Arc::new(paypal::PayPalClient::new(secrets.clone())?);
        let repo = Arc::new(postgres::PostgresBillingRepository::new(pool));
        Ok(Self {
            paypal,
            repo,
            secrets,
        })
    }
}
