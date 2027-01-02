use std::time::Instant;

use async_trait::async_trait;
use serde::Deserialize;

use crate::security::{
    IdentityProvider, OAuthProvider, OAuthUserProfile, SecurityError, SelfTestResult,
    percent_encode, secrets::SecretStore,
};

const GITHUB_AUTH_URL: &str = "https://github.com/login/oauth/authorize";
const GITHUB_TOKEN_URL: &str = "https://github.com/login/oauth/access_token";
const GITHUB_USER_URL: &str = "https://api.github.com/user";
const GITHUB_EMAILS_URL: &str = "https://api.github.com/user/emails";
const GITHUB_META_URL: &str = "https://api.github.com/meta";

#[derive(Clone)]
pub struct GitHubProvider {
    client_id: String,
    client_secret: String,
    http: reqwest::Client,
}

impl GitHubProvider {
    pub fn from_secrets(secrets: &SecretStore, http: reqwest::Client) -> Self {
        Self {
            client_id: secrets.get("GITHUB_CLIENT_ID").unwrap_or_default(),
            client_secret: secrets.get("GITHUB_CLIENT_SECRET").unwrap_or_default(),
            http,
        }
    }

    pub fn new(client_id: String, client_secret: String, http: reqwest::Client) -> Self {
        Self {
            client_id,
            client_secret,
            http,
        }
    }
}

#[derive(Deserialize)]
struct GitHubTokenResponse {
    access_token: Option<String>,
    error: Option<String>,
    error_description: Option<String>,
}

#[derive(Deserialize)]
struct GitHubUser {
    id: u64,
    login: String,
    name: Option<String>,
    avatar_url: Option<String>,
}

#[derive(Deserialize)]
struct GitHubEmail {
    email: String,
    primary: bool,
    verified: bool,
}

#[async_trait]
impl IdentityProvider for GitHubProvider {
    fn id(&self) -> &'static str {
        "github"
    }

    fn display_name(&self) -> &'static str {
        "GitHub"
    }

    fn is_configured(&self) -> bool {
        !self.client_id.trim().is_empty() && !self.client_secret.trim().is_empty()
    }

    async fn self_test(&self) -> SelfTestResult {
        let started = Instant::now();
        if !self.is_configured() {
            return SelfTestResult::unconfigured(
                "github",
                "GITHUB_CLIENT_ID and GITHUB_CLIENT_SECRET are required.",
            );
        }
        if self.client_id.len() < 12 || self.client_secret.len() < 20 {
            return SelfTestResult::error(
                "github",
                "GitHub OAuth Client ID or Client Secret length looks invalid.",
                None,
                started.elapsed().as_millis() as u64,
            );
        }

        let response = match self
            .http
            .get(GITHUB_META_URL)
            .header(reqwest::header::ACCEPT, "application/vnd.github+json")
            .header("X-GitHub-Api-Version", "2022-11-28")
            .send()
            .await
        {
            Ok(resp) => resp,
            Err(err) => {
                return SelfTestResult::error(
                    "github",
                    format!("Unable to reach GitHub API: {err}"),
                    None,
                    started.elapsed().as_millis() as u64,
                );
            }
        };

        let status = response.status();
        if !status.is_success() {
            return SelfTestResult::error(
                "github",
                format!("GitHub API returned HTTP {status}"),
                None,
                started.elapsed().as_millis() as u64,
            );
        }

        SelfTestResult::ok(
            "github",
            "GitHub OAuth credentials present and GitHub API is reachable.",
            Some(serde_json::json!({
                "apiEndpoint": GITHUB_META_URL,
                "httpStatus": status.as_u16(),
            })),
            started.elapsed().as_millis() as u64,
        )
    }
}

#[async_trait]
impl OAuthProvider for GitHubProvider {
    fn authorization_url(
        &self,
        state: &str,
        code_challenge: &str,
        _nonce: Option<&str>,
        redirect_uri: &str,
    ) -> Result<String, SecurityError> {
        if !self.is_configured() {
            return Err(SecurityError::ProviderNotConfigured("github".to_owned()));
        }
        Ok(format!(
            "{GITHUB_AUTH_URL}?client_id={}&redirect_uri={}&scope={}&state={}&code_challenge={}&code_challenge_method=S256",
            percent_encode(&self.client_id),
            percent_encode(redirect_uri),
            percent_encode("read:user user:email"),
            percent_encode(state),
            percent_encode(code_challenge),
        ))
    }

    async fn exchange_code(
        &self,
        code: &str,
        code_verifier: &str,
        _expected_nonce: Option<&str>,
        redirect_uri: &str,
    ) -> Result<OAuthUserProfile, SecurityError> {
        if !self.is_configured() {
            return Err(SecurityError::ProviderNotConfigured("github".to_owned()));
        }

        let body = format!(
            "client_id={}&client_secret={}&code={}&redirect_uri={}&code_verifier={}",
            percent_encode(&self.client_id),
            percent_encode(&self.client_secret),
            percent_encode(code),
            percent_encode(redirect_uri),
            percent_encode(code_verifier),
        );

        let token_resp = self
            .http
            .post(GITHUB_TOKEN_URL)
            .header(reqwest::header::ACCEPT, "application/json")
            .header(
                reqwest::header::CONTENT_TYPE,
                "application/x-www-form-urlencoded",
            )
            .body(body)
            .send()
            .await
            .map_err(|err| SecurityError::TokenExchangeFailed(err.to_string()))?;

        let status = token_resp.status();
        let parsed: GitHubTokenResponse = token_resp
            .json()
            .await
            .map_err(|err| SecurityError::TokenExchangeFailed(err.to_string()))?;

        if !status.is_success() || parsed.error.is_some() {
            let reason = parsed
                .error_description
                .or(parsed.error)
                .unwrap_or_else(|| format!("HTTP {status}"));
            return Err(SecurityError::TokenExchangeFailed(reason));
        }

        let access_token = parsed.access_token.ok_or_else(|| {
            SecurityError::TokenExchangeFailed("missing access_token in GitHub response".to_owned())
        })?;

        let user_resp = self
            .http
            .get(GITHUB_USER_URL)
            .bearer_auth(&access_token)
            .header(reqwest::header::ACCEPT, "application/vnd.github+json")
            .header("X-GitHub-Api-Version", "2022-11-28")
            .send()
            .await
            .map_err(|err| SecurityError::ProfileFetchFailed(err.to_string()))?;
        if !user_resp.status().is_success() {
            return Err(SecurityError::ProfileFetchFailed(format!(
                "GitHub /user returned HTTP {}",
                user_resp.status()
            )));
        }
        let user: GitHubUser = user_resp
            .json()
            .await
            .map_err(|err| SecurityError::ProfileFetchFailed(err.to_string()))?;

        let emails_resp = self
            .http
            .get(GITHUB_EMAILS_URL)
            .bearer_auth(&access_token)
            .header(reqwest::header::ACCEPT, "application/vnd.github+json")
            .header("X-GitHub-Api-Version", "2022-11-28")
            .send()
            .await
            .map_err(|err| SecurityError::ProfileFetchFailed(err.to_string()))?;
        if !emails_resp.status().is_success() {
            return Err(SecurityError::ProfileFetchFailed(format!(
                "GitHub /user/emails returned HTTP {}",
                emails_resp.status()
            )));
        }
        let emails: Vec<GitHubEmail> = emails_resp
            .json()
            .await
            .map_err(|err| SecurityError::ProfileFetchFailed(err.to_string()))?;

        let primary_verified = emails
            .into_iter()
            .find(|entry| entry.primary && entry.verified)
            .ok_or(SecurityError::EmailNotVerified)?;

        Ok(OAuthUserProfile {
            provider: "github".to_owned(),
            provider_subject: user.id.to_string(),
            email: primary_verified.email,
            email_verified: true,
            display_name: user.name.or(Some(user.login)),
            first_names: None,
            last_names: None,
            avatar_url: user.avatar_url,
        })
    }
}
