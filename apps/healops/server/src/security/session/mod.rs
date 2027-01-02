use std::sync::Arc;

use axum::{
    http::{HeaderName, HeaderValue, header},
    response::Response,
};
use ring::rand::{SecureRandom, SystemRandom};
use uuid::Uuid;

use crate::features::auth::{
    application::ports::{
        AccessTokenIssuer, Clock, RefreshTokenRepository, RefreshTokenValueGenerator,
    },
    domain::{ACCESS_TOKEN_LIFETIME, AuthSession, AuthenticatedUser, REFRESH_TOKEN_LIFETIME},
};

use super::{SecurityError, base64_url_encode};

pub const REFRESH_COOKIE_NAME: &str = "aiops_refresh";
pub const CSRF_COOKIE_NAME: &str = "XSRF-TOKEN";
pub const REFRESH_COOKIE_PATH: &str = "/api/v1/auth";

#[derive(Clone, Debug)]
pub struct IssuedBrowserSession {
    pub session: AuthSession,
    pub refresh_cookie_header: String,
    pub csrf_cookie_header: String,
    pub csrf_token: String,
}

#[derive(Clone)]
pub struct SessionIssuer {
    access_tokens: Arc<dyn AccessTokenIssuer>,
    refresh_tokens: Arc<dyn RefreshTokenRepository>,
    refresh_values: Arc<dyn RefreshTokenValueGenerator>,
    clock: Arc<dyn Clock>,
}

impl SessionIssuer {
    pub fn new(
        access_tokens: Arc<dyn AccessTokenIssuer>,
        refresh_tokens: Arc<dyn RefreshTokenRepository>,
        refresh_values: Arc<dyn RefreshTokenValueGenerator>,
        clock: Arc<dyn Clock>,
    ) -> Self {
        Self {
            access_tokens,
            refresh_tokens,
            refresh_values,
            clock,
        }
    }

    pub async fn issue_for_user(
        &self,
        user: AuthenticatedUser,
        correlation_id: Uuid,
        user_agent: Option<&str>,
        client_ip: Option<&str>,
    ) -> Result<IssuedBrowserSession, SecurityError> {
        let now_ms = self
            .clock
            .now_unix_ms()
            .map_err(|_| SecurityError::Session("system clock unavailable".to_owned()))?;
        let access_token = self
            .access_tokens
            .issue(&user, now_ms, ACCESS_TOKEN_LIFETIME.as_secs())
            .map_err(|_| SecurityError::Session("failed to issue access token".to_owned()))?;

        let raw_refresh = self
            .refresh_values
            .generate()
            .map_err(|_| SecurityError::Session("failed to generate refresh token".to_owned()))?;
        let refresh_hash = self
            .refresh_values
            .hash(&raw_refresh)
            .map_err(|_| SecurityError::Session("failed to hash refresh token".to_owned()))?;
        let expires_at_ms = now_ms
            .checked_add(REFRESH_TOKEN_LIFETIME.as_millis() as u64)
            .ok_or_else(|| SecurityError::Session("refresh token expiry overflow".to_owned()))?;

        self.refresh_tokens
            .create_family(
                user.id,
                &refresh_hash,
                now_ms,
                expires_at_ms,
                correlation_id,
            )
            .await
            .map_err(|_| SecurityError::Session("failed to persist refresh token".to_owned()))?;

        let _ = self
            .refresh_tokens
            .record_session_metadata(&refresh_hash, user_agent, client_ip)
            .await;

        let (csrf_secret, csrf_token) = generate_csrf_pair()?;
        let secure_flag = if is_insecure_local_cookie_mode() {
            ""
        } else {
            "; Secure"
        };

        let refresh_cookie_header = format!(
            "{REFRESH_COOKIE_NAME}={raw_refresh}; Path={REFRESH_COOKIE_PATH}; Max-Age={}; HttpOnly{secure_flag}; SameSite=Lax",
            REFRESH_TOKEN_LIFETIME.as_secs()
        );
        let csrf_cookie_header = format!(
            "{CSRF_COOKIE_NAME}={csrf_secret}; Path=/; HttpOnly{secure_flag}; SameSite=Lax"
        );

        Ok(IssuedBrowserSession {
            session: AuthSession {
                user,
                access_token,
                refresh_token: raw_refresh,
            },
            refresh_cookie_header,
            csrf_cookie_header,
            csrf_token,
        })
    }
}

pub fn apply_session_cookies(response: &mut Response, issued: &IssuedBrowserSession) {
    append_header(
        response,
        header::SET_COOKIE.as_str(),
        &issued.refresh_cookie_header,
    );
    append_header(
        response,
        header::SET_COOKIE.as_str(),
        &issued.csrf_cookie_header,
    );
}

fn append_header(response: &mut Response, name: &str, value: &str) {
    if let (Ok(h_name), Ok(h_val)) = (
        HeaderName::from_bytes(name.as_bytes()),
        HeaderValue::try_from(value),
    ) {
        response.headers_mut().append(h_name, h_val);
    }
}

fn generate_csrf_pair() -> Result<(String, String), SecurityError> {
    let rng = SystemRandom::new();
    let mut secret = [0_u8; 32];
    let mut mask = [0_u8; 32];
    rng.fill(&mut secret)
        .map_err(|_| SecurityError::Session("rng failure for csrf secret".to_owned()))?;
    rng.fill(&mut mask)
        .map_err(|_| SecurityError::Session("rng failure for csrf mask".to_owned()))?;
    let mut masked_body = Vec::with_capacity(64);
    masked_body.extend_from_slice(&mask);
    for (s, m) in secret.iter().zip(mask.iter()) {
        masked_body.push(s ^ m);
    }
    Ok((base64_url_encode(&secret), base64_url_encode(&masked_body)))
}

fn is_insecure_local_cookie_mode() -> bool {
    std::env::var("AIOPS_INSECURE_LOCAL_COOKIES")
        .ok()
        .map(|v| v.trim().eq_ignore_ascii_case("true"))
        .unwrap_or(false)
}
