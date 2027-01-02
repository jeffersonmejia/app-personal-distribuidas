use std::time::Instant;

use async_trait::async_trait;
use jsonwebtoken::{Algorithm, DecodingKey, Validation, decode, decode_header};
use serde::Deserialize;

use crate::security::{
    IdentityProvider, OAuthProvider, OAuthUserProfile, SecurityError, SelfTestResult,
    percent_encode, secrets::SecretStore,
};

const GOOGLE_DISCOVERY_URL: &str = "https://accounts.google.com/.well-known/openid-configuration";
const GOOGLE_AUTH_URL: &str = "https://accounts.google.com/o/oauth2/v2/auth";
const GOOGLE_TOKEN_URL: &str = "https://oauth2.googleapis.com/token";
const GOOGLE_JWKS_URL: &str = "https://www.googleapis.com/oauth2/v3/certs";

#[derive(Clone)]
pub struct GoogleProvider {
    client_id: String,
    client_secret: String,
    http: reqwest::Client,
}

impl GoogleProvider {
    pub fn from_secrets(secrets: &SecretStore, http: reqwest::Client) -> Self {
        Self {
            client_id: secrets.get("GOOGLE_CLIENT_ID").unwrap_or_default(),
            client_secret: secrets.get("GOOGLE_CLIENT_SECRET").unwrap_or_default(),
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
struct GoogleDiscoveryDocument {
    issuer: String,
    authorization_endpoint: String,
    token_endpoint: String,
    jwks_uri: String,
}

#[derive(Deserialize)]
struct GoogleTokenResponse {
    id_token: Option<String>,
    #[allow(dead_code)]
    access_token: Option<String>,
    error: Option<String>,
    error_description: Option<String>,
}

#[derive(Deserialize)]
struct GoogleJwks {
    keys: Vec<GoogleJwk>,
}

#[derive(Deserialize)]
struct GoogleJwk {
    kid: Option<String>,
    kty: String,
    n: Option<String>,
    e: Option<String>,
}

#[derive(Deserialize)]
struct GoogleIdTokenClaims {
    iss: String,
    sub: String,
    aud: String,
    #[allow(dead_code)]
    exp: u64,
    nonce: Option<String>,
    email: Option<String>,
    email_verified: Option<bool>,
    name: Option<String>,
    given_name: Option<String>,
    family_name: Option<String>,
    picture: Option<String>,
}

#[async_trait]
impl IdentityProvider for GoogleProvider {
    fn id(&self) -> &'static str {
        "google"
    }

    fn display_name(&self) -> &'static str {
        "Google"
    }

    fn is_configured(&self) -> bool {
        !self.client_id.trim().is_empty() && !self.client_secret.trim().is_empty()
    }

    async fn self_test(&self) -> SelfTestResult {
        let started = Instant::now();
        if !self.is_configured() {
            return SelfTestResult::unconfigured(
                "google",
                "GOOGLE_CLIENT_ID and GOOGLE_CLIENT_SECRET are required.",
            );
        }
        if !self.client_id.ends_with(".apps.googleusercontent.com") {
            return SelfTestResult::error(
                "google",
                "GOOGLE_CLIENT_ID does not match the expected '*.apps.googleusercontent.com' format.",
                None,
                started.elapsed().as_millis() as u64,
            );
        }

        let response = match self.http.get(GOOGLE_DISCOVERY_URL).send().await {
            Ok(resp) => resp,
            Err(err) => {
                return SelfTestResult::error(
                    "google",
                    format!("Unable to reach Google OpenID discovery endpoint: {err}"),
                    None,
                    started.elapsed().as_millis() as u64,
                );
            }
        };

        let status = response.status();
        if !status.is_success() {
            return SelfTestResult::error(
                "google",
                format!("Google OpenID discovery returned HTTP {status}"),
                None,
                started.elapsed().as_millis() as u64,
            );
        }

        match response.json::<GoogleDiscoveryDocument>().await {
            Ok(doc) => SelfTestResult::ok(
                "google",
                "Google OAuth credentials format valid and OpenID discovery reachable.",
                Some(serde_json::json!({
                    "issuer": doc.issuer,
                    "authorizationEndpoint": doc.authorization_endpoint,
                    "tokenEndpoint": doc.token_endpoint,
                    "jwksUri": doc.jwks_uri,
                })),
                started.elapsed().as_millis() as u64,
            ),
            Err(err) => SelfTestResult::error(
                "google",
                format!("Invalid Google OpenID discovery payload: {err}"),
                None,
                started.elapsed().as_millis() as u64,
            ),
        }
    }
}

#[async_trait]
impl OAuthProvider for GoogleProvider {
    fn authorization_url(
        &self,
        state: &str,
        code_challenge: &str,
        nonce: Option<&str>,
        redirect_uri: &str,
    ) -> Result<String, SecurityError> {
        if !self.is_configured() {
            return Err(SecurityError::ProviderNotConfigured("google".to_owned()));
        }
        let mut url = format!(
            "{GOOGLE_AUTH_URL}?client_id={}&redirect_uri={}&response_type=code&scope={}&state={}&code_challenge={}&code_challenge_method=S256&access_type=offline&prompt=select_account",
            percent_encode(&self.client_id),
            percent_encode(redirect_uri),
            percent_encode("openid email profile"),
            percent_encode(state),
            percent_encode(code_challenge),
        );
        if let Some(n) = nonce.filter(|v| !v.is_empty()) {
            url.push_str("&nonce=");
            url.push_str(&percent_encode(n));
        }
        Ok(url)
    }

    async fn exchange_code(
        &self,
        code: &str,
        code_verifier: &str,
        expected_nonce: Option<&str>,
        redirect_uri: &str,
    ) -> Result<OAuthUserProfile, SecurityError> {
        if !self.is_configured() {
            return Err(SecurityError::ProviderNotConfigured("google".to_owned()));
        }

        let body = format!(
            "code={}&client_id={}&client_secret={}&redirect_uri={}&grant_type=authorization_code&code_verifier={}",
            percent_encode(code),
            percent_encode(&self.client_id),
            percent_encode(&self.client_secret),
            percent_encode(redirect_uri),
            percent_encode(code_verifier),
        );

        let token_resp = self
            .http
            .post(GOOGLE_TOKEN_URL)
            .header(
                reqwest::header::CONTENT_TYPE,
                "application/x-www-form-urlencoded",
            )
            .body(body)
            .send()
            .await
            .map_err(|err| SecurityError::TokenExchangeFailed(err.to_string()))?;

        let status = token_resp.status();
        let parsed: GoogleTokenResponse = token_resp
            .json()
            .await
            .map_err(|err| SecurityError::TokenExchangeFailed(err.to_string()))?;

        if !status.is_success() {
            let reason = parsed
                .error_description
                .or(parsed.error)
                .unwrap_or_else(|| format!("HTTP {status}"));
            return Err(SecurityError::TokenExchangeFailed(reason));
        }

        let id_token = parsed.id_token.ok_or_else(|| {
            SecurityError::IdTokenValidationFailed("missing id_token in response".to_owned())
        })?;

        let claims = self.verify_id_token(&id_token, expected_nonce).await?;
        let email = claims.email.ok_or(SecurityError::EmailNotVerified)?;
        if claims.email_verified != Some(true) {
            return Err(SecurityError::EmailNotVerified);
        }

        Ok(OAuthUserProfile {
            provider: "google".to_owned(),
            provider_subject: claims.sub,
            email,
            email_verified: true,
            display_name: claims.name,
            first_names: claims.given_name,
            last_names: claims.family_name,
            avatar_url: claims.picture,
        })
    }
}

impl GoogleProvider {
    async fn verify_id_token(
        &self,
        id_token: &str,
        expected_nonce: Option<&str>,
    ) -> Result<GoogleIdTokenClaims, SecurityError> {
        let header = decode_header(id_token)
            .map_err(|err| SecurityError::IdTokenValidationFailed(err.to_string()))?;
        let kid = header.kid.ok_or_else(|| {
            SecurityError::IdTokenValidationFailed("id_token header missing kid".to_owned())
        })?;

        let jwks_resp = self
            .http
            .get(GOOGLE_JWKS_URL)
            .send()
            .await
            .map_err(|err| SecurityError::IdTokenValidationFailed(err.to_string()))?;
        if !jwks_resp.status().is_success() {
            return Err(SecurityError::IdTokenValidationFailed(format!(
                "Google JWKS returned HTTP {}",
                jwks_resp.status()
            )));
        }
        let jwks: GoogleJwks = jwks_resp
            .json()
            .await
            .map_err(|err| SecurityError::IdTokenValidationFailed(err.to_string()))?;

        let jwk = jwks
            .keys
            .into_iter()
            .find(|k| k.kty == "RSA" && k.kid.as_deref() == Some(kid.as_str()))
            .ok_or_else(|| {
                SecurityError::IdTokenValidationFailed(
                    "matching RSA key not found in Google JWKS".to_owned(),
                )
            })?;

        let (Some(n), Some(e)) = (jwk.n.as_deref(), jwk.e.as_deref()) else {
            return Err(SecurityError::IdTokenValidationFailed(
                "Google JWK missing RSA modulus or exponent".to_owned(),
            ));
        };

        let decoding_key = DecodingKey::from_rsa_components(n, e)
            .map_err(|err| SecurityError::IdTokenValidationFailed(err.to_string()))?;

        let mut validation = Validation::new(Algorithm::RS256);
        validation.set_audience(&[self.client_id.as_str()]);
        validation.set_issuer(&["https://accounts.google.com", "accounts.google.com"]);
        validation.validate_exp = true;

        let token_data = decode::<GoogleIdTokenClaims>(id_token, &decoding_key, &validation)
            .map_err(|err| SecurityError::IdTokenValidationFailed(err.to_string()))?;
        let claims = token_data.claims;

        if claims.iss != "https://accounts.google.com" && claims.iss != "accounts.google.com" {
            return Err(SecurityError::IdTokenValidationFailed(
                "invalid Google issuer".to_owned(),
            ));
        }
        if claims.aud != self.client_id {
            return Err(SecurityError::IdTokenValidationFailed(
                "id_token audience mismatch".to_owned(),
            ));
        }
        if let Some(expected) = expected_nonce
            && claims.nonce.as_deref() != Some(expected)
        {
            return Err(SecurityError::IdTokenValidationFailed(
                "id_token nonce mismatch".to_owned(),
            ));
        }

        Ok(claims)
    }
}
