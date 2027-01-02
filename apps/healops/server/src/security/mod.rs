pub mod http;
pub mod pkce;
pub mod providers;
pub mod secrets;
pub mod session;
pub mod setup;

use std::sync::Arc;

use async_trait::async_trait;
use deadpool_postgres::Pool;
use serde::{Deserialize, Serialize};
use thiserror::Error;
use uuid::Uuid;

use crate::features::auth::domain::{AioPsRole, AuthenticatedUser, OnboardingStatus};

use self::{
    pkce::PkceStore,
    providers::{github::GitHubProvider, google::GoogleProvider, local::LocalIdentityProvider},
    secrets::SecretStore,
    session::{IssuedBrowserSession, SessionIssuer},
};

#[derive(Debug, Error)]
pub enum SecurityError {
    #[error("identity provider '{0}' is not configured")]
    ProviderNotConfigured(String),
    #[error("identity provider '{0}' was not found")]
    ProviderNotFound(String),
    #[error("oauth state is invalid, expired, or already consumed")]
    InvalidState,
    #[error("oauth authorization code is missing or invalid")]
    InvalidCode,
    #[error("oauth token exchange failed: {0}")]
    TokenExchangeFailed(String),
    #[error("id_token validation failed: {0}")]
    IdTokenValidationFailed(String),
    #[error("provider account does not have a verified email address")]
    EmailNotVerified,
    #[error("failed to fetch provider profile: {0}")]
    ProfileFetchFailed(String),
    #[error("secret store error: {0}")]
    SecretStore(String),
    #[error("session issuance error: {0}")]
    Session(String),
    #[error("database error: {0}")]
    Database(String),
    #[error("http client error: {0}")]
    HttpClient(String),
    #[error("invalid input: {0}")]
    InvalidInput(String),
}

#[derive(Clone, Debug, Eq, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct OAuthUserProfile {
    pub provider: String,
    pub provider_subject: String,
    pub email: String,
    pub email_verified: bool,
    pub display_name: Option<String>,
    pub first_names: Option<String>,
    pub last_names: Option<String>,
    pub avatar_url: Option<String>,
}

#[derive(Clone, Debug, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct SelfTestResult {
    pub section: String,
    pub ok: bool,
    pub status: String,
    pub message: String,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub details: Option<serde_json::Value>,
    pub latency_ms: u64,
}

impl SelfTestResult {
    pub fn ok(
        section: impl Into<String>,
        message: impl Into<String>,
        details: Option<serde_json::Value>,
        latency_ms: u64,
    ) -> Self {
        Self {
            section: section.into(),
            ok: true,
            status: "ok".to_owned(),
            message: message.into(),
            details,
            latency_ms,
        }
    }

    pub fn unconfigured(section: impl Into<String>, message: impl Into<String>) -> Self {
        Self {
            section: section.into(),
            ok: false,
            status: "unconfigured".to_owned(),
            message: message.into(),
            details: None,
            latency_ms: 0,
        }
    }

    pub fn error(
        section: impl Into<String>,
        message: impl Into<String>,
        details: Option<serde_json::Value>,
        latency_ms: u64,
    ) -> Self {
        Self {
            section: section.into(),
            ok: false,
            status: "error".to_owned(),
            message: message.into(),
            details,
            latency_ms,
        }
    }
}

#[async_trait]
pub trait IdentityProvider: Send + Sync {
    fn id(&self) -> &'static str;
    fn display_name(&self) -> &'static str;
    fn is_configured(&self) -> bool;
    async fn self_test(&self) -> SelfTestResult;
}

#[async_trait]
pub trait OAuthProvider: IdentityProvider {
    fn authorization_url(
        &self,
        state: &str,
        code_challenge: &str,
        nonce: Option<&str>,
        redirect_uri: &str,
    ) -> Result<String, SecurityError>;

    async fn exchange_code(
        &self,
        code: &str,
        code_verifier: &str,
        expected_nonce: Option<&str>,
        redirect_uri: &str,
    ) -> Result<OAuthUserProfile, SecurityError>;
}

#[derive(Clone, Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ProviderSummary {
    pub id: &'static str,
    pub name: &'static str,
    pub configured: bool,
    pub kind: &'static str,
}

#[derive(Clone, Debug)]
pub struct OAuthCallbackOutcome {
    pub user: AuthenticatedUser,
    pub onboarding_status: OnboardingStatus,
    pub is_new_user: bool,
    pub issued_session: IssuedBrowserSession,
}

#[derive(Clone)]
pub struct SecurityService {
    pub secrets: Arc<SecretStore>,
    pub pkce: Arc<PkceStore>,
    pub sessions: Arc<SessionIssuer>,
    pub pool: Pool,
    pub http_client: reqwest::Client,
    pub local_provider: Arc<LocalIdentityProvider>,
}

impl SecurityService {
    pub fn new(
        secrets: Arc<SecretStore>,
        sessions: Arc<SessionIssuer>,
        pool: Pool,
        local_provider: Arc<LocalIdentityProvider>,
    ) -> Result<Self, SecurityError> {
        let http_client = reqwest::Client::builder()
            .timeout(std::time::Duration::from_secs(12))
            .user_agent("HealOps-Server/1.0")
            .build()
            .map_err(|err| SecurityError::HttpClient(err.to_string()))?;
        Ok(Self {
            secrets,
            pkce: Arc::new(PkceStore::default()),
            sessions,
            pool,
            http_client,
            local_provider,
        })
    }

    pub fn google_provider(&self) -> GoogleProvider {
        GoogleProvider::from_secrets(&self.secrets, self.http_client.clone())
    }

    pub fn github_provider(&self) -> GitHubProvider {
        GitHubProvider::from_secrets(&self.secrets, self.http_client.clone())
    }

    pub fn oauth_provider(&self, name: &str) -> Result<Box<dyn OAuthProvider>, SecurityError> {
        match name.trim().to_ascii_lowercase().as_str() {
            "google" => Ok(Box::new(self.google_provider())),
            "github" => Ok(Box::new(self.github_provider())),
            other => Err(SecurityError::ProviderNotFound(other.to_owned())),
        }
    }

    pub fn list_providers(&self) -> Vec<ProviderSummary> {
        let google = self.google_provider();
        let github = self.github_provider();
        vec![
            ProviderSummary {
                id: google.id(),
                name: google.display_name(),
                configured: google.is_configured(),
                kind: "oauth",
            },
            ProviderSummary {
                id: github.id(),
                name: github.display_name(),
                configured: github.is_configured(),
                kind: "oauth",
            },
            ProviderSummary {
                id: self.local_provider.id(),
                name: self.local_provider.display_name(),
                configured: self.local_provider.is_configured(),
                kind: "local",
            },
        ]
    }

    pub fn resolve_redirect_uri(&self, provider_id: &str) -> String {
        let secret_key = match provider_id {
            "google" => "GOOGLE_REDIRECT_URI",
            "github" => "GITHUB_REDIRECT_URI",
            _ => "",
        };
        if !secret_key.is_empty()
            && let Some(configured) = self.secrets.get(secret_key)
        {
            return configured;
        }
        let base = self
            .secrets
            .get("APP_PUBLIC_URL")
            .or_else(|| std::env::var("APP_PUBLIC_URL").ok())
            .map(|v| v.trim().trim_end_matches('/').to_owned())
            .filter(|v| !v.is_empty())
            .unwrap_or_else(|| "http://localhost:8080".to_owned());
        format!("{base}/api/v1/auth/oauth/{provider_id}/callback")
    }

    pub fn frontend_base_url(&self) -> String {
        self.secrets
            .get("FRONTEND_PUBLIC_URL")
            .or_else(|| std::env::var("FRONTEND_PUBLIC_URL").ok())
            .map(|v| v.trim().trim_end_matches('/').to_owned())
            .filter(|v| !v.is_empty())
            .unwrap_or_default()
    }

    pub fn start_oauth(&self, provider_name: &str) -> Result<String, SecurityError> {
        let provider = self.oauth_provider(provider_name)?;
        if !provider.is_configured() {
            return Err(SecurityError::ProviderNotConfigured(
                provider.id().to_owned(),
            ));
        }
        let redirect_uri = self.resolve_redirect_uri(provider.id());
        let challenge = self.pkce.issue(provider.id(), &redirect_uri)?;
        provider.authorization_url(
            &challenge.state,
            &challenge.code_challenge,
            Some(&challenge.nonce),
            &redirect_uri,
        )
    }

    pub async fn complete_oauth_callback(
        &self,
        provider_name: &str,
        code: &str,
        state: &str,
        correlation_id: Uuid,
        user_agent: Option<&str>,
        client_ip: Option<&str>,
    ) -> Result<OAuthCallbackOutcome, SecurityError> {
        if code.trim().is_empty() {
            return Err(SecurityError::InvalidCode);
        }
        let provider = self.oauth_provider(provider_name)?;
        if !provider.is_configured() {
            return Err(SecurityError::ProviderNotConfigured(
                provider.id().to_owned(),
            ));
        }
        let record = self.pkce.consume(provider.id(), state)?;
        let profile = provider
            .exchange_code(
                code,
                &record.code_verifier,
                Some(&record.nonce),
                &record.redirect_uri,
            )
            .await?;

        if !profile.email_verified || profile.email.trim().is_empty() {
            return Err(SecurityError::EmailNotVerified);
        }

        let (user, onboarding_status, is_new_user) = self.upsert_federated_user(&profile).await?;
        let issued_session = self
            .sessions
            .issue_for_user(user.clone(), correlation_id, user_agent, client_ip)
            .await?;

        Ok(OAuthCallbackOutcome {
            user,
            onboarding_status,
            is_new_user,
            issued_session,
        })
    }

    async fn upsert_federated_user(
        &self,
        profile: &OAuthUserProfile,
    ) -> Result<(AuthenticatedUser, OnboardingStatus, bool), SecurityError> {
        let mut client = self
            .pool
            .get()
            .await
            .map_err(|err| SecurityError::Database(err.to_string()))?;
        let tx = client
            .transaction()
            .await
            .map_err(|err| SecurityError::Database(err.to_string()))?;

        let provider = profile.provider.trim().to_ascii_lowercase();
        let email = profile.email.trim().to_ascii_lowercase();
        let avatar_url = profile
            .avatar_url
            .as_deref()
            .unwrap_or("")
            .chars()
            .take(512)
            .collect::<String>();

        // 1. Existing identity link by (provider, provider_subject)
        let existing_identity = tx
            .query_opt(
                "SELECT u.id, u.username, u.role, u.active, u.onboarding_status
                 FROM aiops.user_identities ui
                 INNER JOIN aiops.aiops_users u ON u.id = ui.user_id
                 WHERE ui.provider = $1 AND ui.provider_subject = $2",
                &[&provider, &profile.provider_subject],
            )
            .await
            .map_err(|err| SecurityError::Database(err.to_string()))?;

        if let Some(row) = existing_identity {
            let active: bool = row.get("active");
            if !active {
                return Err(SecurityError::Session(
                    "user account is inactive".to_owned(),
                ));
            }
            let user_id: Uuid = row.get("id");
            let username: String = row.get("username");
            let role_raw: String = row.get("role");
            let onboarding_raw: String = row.get("onboarding_status");

            tx.execute(
                "UPDATE aiops.user_identities
                 SET provider_email = $1, avatar_url = $2, updated_at = statement_timestamp()
                 WHERE provider = $3 AND provider_subject = $4",
                &[&email, &avatar_url, &provider, &profile.provider_subject],
            )
            .await
            .map_err(|err| SecurityError::Database(err.to_string()))?;

            if !avatar_url.is_empty() {
                tx.execute(
                    "UPDATE aiops.aiops_users
                     SET avatar_url = CASE WHEN avatar_url = '' THEN $1 ELSE avatar_url END,
                         email_verified = TRUE
                     WHERE id = $2",
                    &[&avatar_url, &user_id],
                )
                .await
                .map_err(|err| SecurityError::Database(err.to_string()))?;
            }

            tx.commit()
                .await
                .map_err(|err| SecurityError::Database(err.to_string()))?;

            return Ok((
                AuthenticatedUser {
                    id: user_id,
                    username,
                    role: parse_role(&role_raw),
                    module_permissions: None,
                },
                OnboardingStatus::parse(&onboarding_raw),
                false,
            ));
        }

        // 2. Link by verified email if an existing account already owns this email
        let existing_by_email = tx
            .query_opt(
                "SELECT id, username, role, active, onboarding_status
                 FROM aiops.aiops_users
                 WHERE LOWER(email) = $1 AND email <> ''
                 LIMIT 1",
                &[&email],
            )
            .await
            .map_err(|err| SecurityError::Database(err.to_string()))?;

        if let Some(row) = existing_by_email {
            let active: bool = row.get("active");
            if !active {
                return Err(SecurityError::Session(
                    "user account is inactive".to_owned(),
                ));
            }
            let user_id: Uuid = row.get("id");
            let username: String = row.get("username");
            let role_raw: String = row.get("role");
            let onboarding_raw: String = row.get("onboarding_status");

            tx.execute(
                "INSERT INTO aiops.user_identities
                    (id, user_id, provider, provider_subject, provider_email, avatar_url)
                 VALUES ($1, $2, $3, $4, $5, $6)
                 ON CONFLICT (provider, provider_subject) DO UPDATE
                 SET provider_email = EXCLUDED.provider_email,
                     avatar_url = EXCLUDED.avatar_url,
                     updated_at = statement_timestamp()",
                &[
                    &Uuid::new_v4(),
                    &user_id,
                    &provider,
                    &profile.provider_subject,
                    &email,
                    &avatar_url,
                ],
            )
            .await
            .map_err(|err| SecurityError::Database(err.to_string()))?;

            tx.execute(
                "UPDATE aiops.aiops_users
                 SET email_verified = TRUE,
                     avatar_url = CASE WHEN avatar_url = '' THEN $1 ELSE avatar_url END
                 WHERE id = $2",
                &[&avatar_url, &user_id],
            )
            .await
            .map_err(|err| SecurityError::Database(err.to_string()))?;

            tx.commit()
                .await
                .map_err(|err| SecurityError::Database(err.to_string()))?;

            return Ok((
                AuthenticatedUser {
                    id: user_id,
                    username,
                    role: parse_role(&role_raw),
                    module_permissions: None,
                },
                OnboardingStatus::parse(&onboarding_raw),
                false,
            ));
        }

        // 3. Create brand-new federated user with onboarding_status = 'PENDING_WORKSPACE'
        let user_id = Uuid::new_v4();
        let username =
            generate_unique_username(&tx, &email, profile.display_name.as_deref()).await?;
        let normalized_username = username.to_ascii_lowercase();
        let (first_names, last_names) = split_profile_names(profile);
        let role = AioPsRole::Admin;

        tx.execute(
            "INSERT INTO aiops.aiops_users (
                id, username, normalized_username, password_hash, role, active, created_at,
                first_names, last_names, email, phone, email_verified, avatar_url, onboarding_status
             ) VALUES (
                $1, $2, $3, NULL, $4, TRUE, statement_timestamp(),
                $5, $6, $7, '', TRUE, $8, 'PENDING_WORKSPACE'
             )",
            &[
                &user_id,
                &username,
                &normalized_username,
                &role.as_str(),
                &first_names,
                &last_names,
                &email,
                &avatar_url,
            ],
        )
        .await
        .map_err(|err| SecurityError::Database(err.to_string()))?;

        tx.execute(
            "INSERT INTO aiops.user_identities
                (id, user_id, provider, provider_subject, provider_email, avatar_url)
             VALUES ($1, $2, $3, $4, $5, $6)",
            &[
                &Uuid::new_v4(),
                &user_id,
                &provider,
                &profile.provider_subject,
                &email,
                &avatar_url,
            ],
        )
        .await
        .map_err(|err| SecurityError::Database(err.to_string()))?;

        tx.commit()
            .await
            .map_err(|err| SecurityError::Database(err.to_string()))?;

        Ok((
            AuthenticatedUser {
                id: user_id,
                username,
                role,
                module_permissions: None,
            },
            OnboardingStatus::PendingWorkspace,
            true,
        ))
    }
}

fn parse_role(raw: &str) -> AioPsRole {
    match raw.trim().to_ascii_uppercase().as_str() {
        "DESARROLLADOR" => AioPsRole::Desarrollador,
        "ADMIN" => AioPsRole::Admin,
        _ => AioPsRole::Operador,
    }
}

fn split_profile_names(profile: &OAuthUserProfile) -> (String, String) {
    if profile.first_names.is_some() || profile.last_names.is_some() {
        return (
            profile
                .first_names
                .as_deref()
                .unwrap_or("")
                .chars()
                .take(120)
                .collect(),
            profile
                .last_names
                .as_deref()
                .unwrap_or("")
                .chars()
                .take(120)
                .collect(),
        );
    }
    let display = profile.display_name.as_deref().unwrap_or("").trim();
    if display.is_empty() {
        return (String::new(), String::new());
    }
    let mut parts = display.splitn(2, char::is_whitespace);
    let first = parts
        .next()
        .unwrap_or("")
        .trim()
        .chars()
        .take(120)
        .collect();
    let last = parts
        .next()
        .unwrap_or("")
        .trim()
        .chars()
        .take(120)
        .collect();
    (first, last)
}

async fn generate_unique_username(
    tx: &deadpool_postgres::Transaction<'_>,
    email: &str,
    display_name: Option<&str>,
) -> Result<String, SecurityError> {
    let seed = email
        .split('@')
        .next()
        .filter(|s| !s.is_empty())
        .or(display_name)
        .unwrap_or("user");

    let mut base: String = seed
        .chars()
        .filter_map(|c| {
            if c.is_ascii_alphanumeric() {
                Some(c.to_ascii_lowercase())
            } else if matches!(c, '.' | '_' | '-') {
                Some(c)
            } else {
                None
            }
        })
        .take(48)
        .collect();

    while base.starts_with(|c: char| !c.is_ascii_alphanumeric()) {
        base.remove(0);
    }
    if base.len() < 3 {
        base = format!("user{}", &Uuid::new_v4().simple().to_string()[..6]);
    }

    let mut candidate = base.clone();
    for attempt in 0..20_u32 {
        let exists = tx
            .query_opt(
                "SELECT 1 FROM aiops.aiops_users WHERE normalized_username = $1",
                &[&candidate],
            )
            .await
            .map_err(|err| SecurityError::Database(err.to_string()))?;
        if exists.is_none() {
            return Ok(candidate);
        }
        let suffix = &Uuid::new_v4().simple().to_string()[..6];
        let max_base = 64_usize.saturating_sub(suffix.len() + 1);
        let prefix: String = base.chars().take(max_base).collect();
        candidate = format!("{prefix}_{suffix}");
        if attempt == 19 {
            return Ok(format!(
                "user_{}",
                &Uuid::new_v4().simple().to_string()[..12]
            ));
        }
    }
    Ok(candidate)
}

pub(crate) fn base64_url_encode(bytes: &[u8]) -> String {
    const TABLE: &[u8; 64] = b"ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-_";
    let mut out = String::with_capacity((bytes.len() * 4).div_ceil(3));
    for chunk in bytes.chunks(3) {
        let val = (u32::from(chunk[0]) << 16)
            | (u32::from(*chunk.get(1).unwrap_or(&0)) << 8)
            | u32::from(*chunk.get(2).unwrap_or(&0));
        out.push(TABLE[((val >> 18) & 63) as usize] as char);
        out.push(TABLE[((val >> 12) & 63) as usize] as char);
        if chunk.len() > 1 {
            out.push(TABLE[((val >> 6) & 63) as usize] as char);
        }
        if chunk.len() > 2 {
            out.push(TABLE[(val & 63) as usize] as char);
        }
    }
    out
}

#[allow(dead_code)]
pub(crate) fn base64_url_decode(input: &str) -> Option<Vec<u8>> {
    fn decode_char(byte: u8) -> Option<u8> {
        match byte {
            b'A'..=b'Z' => Some(byte - b'A'),
            b'a'..=b'z' => Some(byte - b'a' + 26),
            b'0'..=b'9' => Some(byte - b'0' + 52),
            b'-' => Some(62),
            b'_' => Some(63),
            _ => None,
        }
    }
    let trimmed = input.trim_end_matches('=');
    if trimmed.len() % 4 == 1 {
        return None;
    }
    let mut out = Vec::with_capacity(trimmed.len() * 3 / 4);
    let mut bits = 0_u32;
    let mut count = 0_u8;
    for byte in trimmed.bytes() {
        bits = (bits << 6) | u32::from(decode_char(byte)?);
        count += 6;
        if count >= 8 {
            count -= 8;
            out.push((bits >> count) as u8);
        }
    }
    Some(out)
}

pub(crate) fn base64_std_encode(bytes: &[u8]) -> String {
    const TABLE: &[u8; 64] = b"ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/";
    let mut out = String::with_capacity(bytes.len().div_ceil(3) * 4);
    for chunk in bytes.chunks(3) {
        let val = (u32::from(chunk[0]) << 16)
            | (u32::from(*chunk.get(1).unwrap_or(&0)) << 8)
            | u32::from(*chunk.get(2).unwrap_or(&0));
        out.push(TABLE[((val >> 18) & 63) as usize] as char);
        out.push(TABLE[((val >> 12) & 63) as usize] as char);
        if chunk.len() > 1 {
            out.push(TABLE[((val >> 6) & 63) as usize] as char);
        } else {
            out.push('=');
        }
        if chunk.len() > 2 {
            out.push(TABLE[(val & 63) as usize] as char);
        } else {
            out.push('=');
        }
    }
    out
}

pub(crate) fn percent_encode(input: &str) -> String {
    let mut out = String::with_capacity(input.len());
    for byte in input.bytes() {
        if byte.is_ascii_alphanumeric() || matches!(byte, b'-' | b'_' | b'.' | b'~') {
            out.push(byte as char);
        } else {
            out.push('%');
            out.push_str(&format!("{byte:02X}"));
        }
    }
    out
}

#[allow(dead_code)]
pub(crate) fn constant_time_eq(left: &[u8], right: &[u8]) -> bool {
    let mut diff = left.len() ^ right.len();
    for i in 0..left.len().max(right.len()) {
        diff |= usize::from(left.get(i).copied().unwrap_or(0) ^ right.get(i).copied().unwrap_or(0));
    }
    diff == 0
}
