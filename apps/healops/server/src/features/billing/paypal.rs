use std::{
    sync::Arc,
    time::{Duration, Instant},
};

use chrono::{DateTime, Utc};
use parking_lot::RwLock;
use serde::{Deserialize, Serialize};
use uuid::Uuid;

use crate::security::{base64_std_encode, percent_encode, secrets::SecretStore};

use super::BillingError;

const PAYPAL_SANDBOX_BASE: &str = "https://api-m.sandbox.paypal.com";
const PAYPAL_LIVE_BASE: &str = "https://api-m.paypal.com";

#[derive(Clone, Copy, Debug, Eq, PartialEq)]
pub enum PayPalEnvironment {
    Sandbox,
    Live,
}

impl PayPalEnvironment {
    pub fn base_url(self) -> &'static str {
        match self {
            Self::Sandbox => PAYPAL_SANDBOX_BASE,
            Self::Live => PAYPAL_LIVE_BASE,
        }
    }
}

#[derive(Clone, Debug)]
struct CachedBearerToken {
    access_token: String,
    expires_at: Instant,
    fingerprint: String,
}

#[derive(Clone, Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct PayPalCreatedSubscription {
    pub subscription_id: String,
    pub status: String,
    pub approve_url: String,
    pub plan_id: String,
}

#[derive(Clone, Debug)]
pub struct PayPalSubscriptionDetails {
    pub id: String,
    pub status: String,
    pub plan_id: Option<String>,
    pub custom_id: Option<String>,
    pub start_time: Option<DateTime<Utc>>,
    pub next_billing_time: Option<DateTime<Utc>>,
}

#[derive(Clone, Debug)]
pub struct PayPalWebhookHeaders {
    pub auth_algo: String,
    pub cert_url: String,
    pub transmission_id: String,
    pub transmission_sig: String,
    pub transmission_time: String,
}

pub struct PayPalClient {
    secrets: Arc<SecretStore>,
    http: reqwest::Client,
    token_cache: RwLock<Option<CachedBearerToken>>,
}

impl PayPalClient {
    pub fn new(secrets: Arc<SecretStore>) -> Result<Self, BillingError> {
        let http = reqwest::Client::builder()
            .timeout(Duration::from_secs(15))
            .user_agent("HealOps-Billing/1.0")
            .build()
            .map_err(|err| BillingError::PayPalApi(err.to_string()))?;
        Ok(Self {
            secrets,
            http,
            token_cache: RwLock::new(None),
        })
    }

    pub fn environment(&self) -> PayPalEnvironment {
        match self.secrets.get("PAYPAL_ENV") {
            Some(v) if v.eq_ignore_ascii_case("live") || v.eq_ignore_ascii_case("production") => {
                PayPalEnvironment::Live
            }
            _ => PayPalEnvironment::Sandbox,
        }
    }

    pub fn pro_plan_id(&self) -> Result<String, BillingError> {
        self.secrets
            .get("PAYPAL_PLAN_ID_PRO")
            .ok_or_else(|| BillingError::NotConfigured("PAYPAL_PLAN_ID_PRO is missing".to_owned()))
    }

    fn credentials(&self) -> Result<(String, String, PayPalEnvironment), BillingError> {
        let client_id = self
            .secrets
            .get("PAYPAL_CLIENT_ID")
            .ok_or_else(|| BillingError::NotConfigured("PAYPAL_CLIENT_ID is missing".to_owned()))?;
        let client_secret = self.secrets.get("PAYPAL_CLIENT_SECRET").ok_or_else(|| {
            BillingError::NotConfigured("PAYPAL_CLIENT_SECRET is missing".to_owned())
        })?;
        Ok((client_id, client_secret, self.environment()))
    }

    pub async fn get_access_token(&self) -> Result<String, BillingError> {
        let (client_id, client_secret, env) = self.credentials()?;
        let fingerprint = format!("{}:{client_id}", env.base_url());

        {
            let guard = self.token_cache.read();
            if let Some(ref cached) = *guard
                && cached.fingerprint == fingerprint
                && cached.expires_at > Instant::now() + Duration::from_secs(60)
            {
                return Ok(cached.access_token.clone());
            }
        }

        let basic = base64_std_encode(format!("{client_id}:{client_secret}").as_bytes());
        let resp = self
            .http
            .post(format!("{}/v1/oauth2/token", env.base_url()))
            .header(reqwest::header::AUTHORIZATION, format!("Basic {basic}"))
            .header(
                reqwest::header::CONTENT_TYPE,
                "application/x-www-form-urlencoded",
            )
            .body("grant_type=client_credentials")
            .send()
            .await
            .map_err(|err| BillingError::PayPalApi(err.to_string()))?;

        if !resp.status().is_success() {
            return Err(BillingError::PayPalApi(format!(
                "OAuth2 token request failed with HTTP {}",
                resp.status()
            )));
        }

        let parsed: PayPalOAuthResponse = resp
            .json()
            .await
            .map_err(|err| BillingError::PayPalApi(err.to_string()))?;

        let ttl_secs = parsed.expires_in.unwrap_or(300).max(120);
        let token = parsed.access_token.clone();
        *self.token_cache.write() = Some(CachedBearerToken {
            access_token: parsed.access_token,
            expires_at: Instant::now() + Duration::from_secs(ttl_secs),
            fingerprint,
        });
        Ok(token)
    }

    /// Creates a PayPal Pro subscription using ONLY `PAYPAL_PLAN_ID_PRO`.
    pub async fn create_pro_subscription(
        &self,
        workspace_id: Uuid,
        return_url: &str,
        cancel_url: &str,
    ) -> Result<PayPalCreatedSubscription, BillingError> {
        let plan_id = self.pro_plan_id()?;
        let token = self.get_access_token().await?;
        let base_url = self.environment().base_url();

        let payload = serde_json::json!({
            "plan_id": plan_id,
            "custom_id": workspace_id.to_string(),
            "application_context": {
                "brand_name": "HealOps",
                "user_action": "SUBSCRIBE_NOW",
                "shipping_preference": "NO_SHIPPING",
                "return_url": return_url,
                "cancel_url": cancel_url,
            }
        });

        let resp = self
            .http
            .post(format!("{base_url}/v1/billing/subscriptions"))
            .bearer_auth(&token)
            .header(reqwest::header::ACCEPT, "application/json")
            .json(&payload)
            .send()
            .await
            .map_err(|err| BillingError::PayPalApi(err.to_string()))?;

        if !resp.status().is_success() {
            let status = resp.status();
            let err_text = resp.text().await.unwrap_or_default();
            return Err(BillingError::PayPalApi(format!(
                "create subscription failed (HTTP {status}): {err_text}"
            )));
        }

        let created: PayPalCreateSubscriptionResponse = resp
            .json()
            .await
            .map_err(|err| BillingError::PayPalApi(err.to_string()))?;

        let approve_url = created
            .links
            .into_iter()
            .find(|link| link.rel == "approve")
            .map(|link| link.href)
            .ok_or_else(|| {
                BillingError::PayPalApi("PayPal response missing 'approve' link".to_owned())
            })?;

        Ok(PayPalCreatedSubscription {
            subscription_id: created.id,
            status: created.status,
            approve_url,
            plan_id,
        })
    }

    pub async fn get_subscription(
        &self,
        subscription_id: &str,
    ) -> Result<PayPalSubscriptionDetails, BillingError> {
        let token = self.get_access_token().await?;
        let base_url = self.environment().base_url();

        let resp = self
            .http
            .get(format!(
                "{base_url}/v1/billing/subscriptions/{}",
                percent_encode(subscription_id)
            ))
            .bearer_auth(&token)
            .header(reqwest::header::ACCEPT, "application/json")
            .send()
            .await
            .map_err(|err| BillingError::PayPalApi(err.to_string()))?;

        if !resp.status().is_success() {
            return Err(BillingError::PayPalApi(format!(
                "get subscription failed with HTTP {}",
                resp.status()
            )));
        }

        let parsed: PayPalGetSubscriptionResponse = resp
            .json()
            .await
            .map_err(|err| BillingError::PayPalApi(err.to_string()))?;

        let start_time = parsed
            .start_time
            .as_deref()
            .and_then(|s| DateTime::parse_from_rfc3339(s).ok())
            .map(|dt| dt.with_timezone(&Utc));
        let next_billing_time = parsed
            .billing_info
            .and_then(|info| info.next_billing_time)
            .as_deref()
            .and_then(|s| DateTime::parse_from_rfc3339(s).ok())
            .map(|dt| dt.with_timezone(&Utc));

        Ok(PayPalSubscriptionDetails {
            id: parsed.id,
            status: parsed.status,
            plan_id: parsed.plan_id,
            custom_id: parsed.custom_id,
            start_time,
            next_billing_time,
        })
    }

    pub async fn cancel_subscription(
        &self,
        subscription_id: &str,
        reason: &str,
    ) -> Result<(), BillingError> {
        let token = self.get_access_token().await?;
        let base_url = self.environment().base_url();

        let resp = self
            .http
            .post(format!(
                "{base_url}/v1/billing/subscriptions/{}/cancel",
                percent_encode(subscription_id)
            ))
            .bearer_auth(&token)
            .json(&serde_json::json!({ "reason": reason }))
            .send()
            .await
            .map_err(|err| BillingError::PayPalApi(err.to_string()))?;

        if !resp.status().is_success() {
            return Err(BillingError::PayPalApi(format!(
                "cancel subscription failed with HTTP {}",
                resp.status()
            )));
        }
        Ok(())
    }

    /// Cryptographically verifies a PayPal webhook via `POST /v1/notifications/verify-webhook-signature`.
    pub async fn verify_webhook_signature(
        &self,
        headers: &PayPalWebhookHeaders,
        webhook_event: &serde_json::Value,
    ) -> Result<bool, BillingError> {
        let webhook_id = self.secrets.get("PAYPAL_WEBHOOK_ID").ok_or_else(|| {
            BillingError::NotConfigured("PAYPAL_WEBHOOK_ID is missing".to_owned())
        })?;
        let token = self.get_access_token().await?;
        let base_url = self.environment().base_url();

        let payload = serde_json::json!({
            "auth_algo": headers.auth_algo,
            "cert_url": headers.cert_url,
            "transmission_id": headers.transmission_id,
            "transmission_sig": headers.transmission_sig,
            "transmission_time": headers.transmission_time,
            "webhook_id": webhook_id,
            "webhook_event": webhook_event,
        });

        let resp = self
            .http
            .post(format!(
                "{base_url}/v1/notifications/verify-webhook-signature"
            ))
            .bearer_auth(&token)
            .json(&payload)
            .send()
            .await
            .map_err(|err| BillingError::PayPalApi(err.to_string()))?;

        if !resp.status().is_success() {
            return Ok(false);
        }

        let verified: PayPalWebhookVerifyResponse = resp
            .json()
            .await
            .map_err(|err| BillingError::PayPalApi(err.to_string()))?;

        Ok(verified.verification_status.eq_ignore_ascii_case("SUCCESS"))
    }
}

#[derive(Deserialize)]
struct PayPalOAuthResponse {
    access_token: String,
    expires_in: Option<u64>,
}

#[derive(Deserialize)]
struct PayPalLink {
    href: String,
    rel: String,
}

#[derive(Deserialize)]
struct PayPalCreateSubscriptionResponse {
    id: String,
    status: String,
    links: Vec<PayPalLink>,
}

#[derive(Deserialize)]
struct PayPalBillingInfo {
    next_billing_time: Option<String>,
}

#[derive(Deserialize)]
struct PayPalGetSubscriptionResponse {
    id: String,
    status: String,
    plan_id: Option<String>,
    custom_id: Option<String>,
    start_time: Option<String>,
    billing_info: Option<PayPalBillingInfo>,
}

#[derive(Deserialize)]
struct PayPalWebhookVerifyResponse {
    verification_status: String,
}
