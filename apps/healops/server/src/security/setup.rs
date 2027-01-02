use std::{path::Path, time::Instant};

use chrono::{DateTime, Utc};
use ring::hmac;
use serde::{Deserialize, Serialize};
use sha2::{Digest, Sha256};

use super::{
    IdentityProvider, SelfTestResult, base64_std_encode, percent_encode,
    providers::{github::GitHubProvider, google::GoogleProvider},
    secrets::{SecretMetadataView, SecretStore},
};

pub const SETUP_SECTIONS: [&str; 5] = ["ml", "google", "github", "paypal", "cloud"];

/// Strict security rule:
/// - If `APP_ENV` is `"production"` (case-insensitive) => ALWAYS `false` (404).
/// - If `CONFIG_MODE` is not `"true"` (case-insensitive) => ALWAYS `false` (404).
pub fn is_config_mode_enabled() -> bool {
    let app_env = std::env::var("APP_ENV").ok();
    let config_mode = std::env::var("CONFIG_MODE").ok();
    is_config_mode_enabled_with(app_env.as_deref(), config_mode.as_deref())
}

pub fn is_config_mode_enabled_with(app_env: Option<&str>, config_mode: Option<&str>) -> bool {
    if let Some(env_val) = app_env
        && env_val.trim().eq_ignore_ascii_case("production")
    {
        return false;
    }
    config_mode
        .map(|val| val.trim().eq_ignore_ascii_case("true"))
        .unwrap_or(false)
}

pub fn current_app_env() -> String {
    std::env::var("APP_ENV")
        .ok()
        .map(|v| v.trim().to_owned())
        .filter(|v| !v.is_empty())
        .unwrap_or_else(|| "development".to_owned())
}

#[derive(Clone, Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct SetupSectionStatus {
    pub id: &'static str,
    pub label: &'static str,
    pub configured: bool,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub active_provider: Option<&'static str>,
    pub secrets: Vec<SecretMetadataView>,
}

#[derive(Clone, Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct SetupStatusResponse {
    pub config_mode: bool,
    pub app_env: String,
    pub sections: Vec<SetupSectionStatus>,
}

pub fn build_setup_status(secrets: &SecretStore) -> SetupStatusResponse {
    let sections = vec![
        SetupSectionStatus {
            id: "ml",
            label: "ML & ONNX Pipeline",
            configured: secrets.is_configured("ML_GITHUB_REPO")
                || secrets.is_configured("ML_ONNX_MODEL_PATH"),
            active_provider: None,
            secrets: secrets.list_metadata(Some("ml")),
        },
        SetupSectionStatus {
            id: "google",
            label: "Google OAuth 2.0",
            configured: secrets.is_configured("GOOGLE_CLIENT_ID")
                && secrets.is_configured("GOOGLE_CLIENT_SECRET"),
            active_provider: None,
            secrets: secrets.list_metadata(Some("google")),
        },
        SetupSectionStatus {
            id: "github",
            label: "GitHub OAuth",
            configured: secrets.is_configured("GITHUB_CLIENT_ID")
                && secrets.is_configured("GITHUB_CLIENT_SECRET"),
            active_provider: None,
            secrets: secrets.list_metadata(Some("github")),
        },
        SetupSectionStatus {
            id: "paypal",
            label: "PayPal Subscriptions",
            configured: secrets.is_configured("PAYPAL_CLIENT_ID")
                && secrets.is_configured("PAYPAL_CLIENT_SECRET")
                && secrets.is_configured("PAYPAL_PLAN_ID_PRO"),
            active_provider: Some(if is_paypal_live(secrets) {
                "live"
            } else {
                "sandbox"
            }),
            secrets: secrets.list_metadata(Some("paypal")),
        },
        SetupSectionStatus {
            id: "cloud",
            label: "Cloud Infrastructure (Azure / AWS)",
            configured: detect_cloud_provider(secrets).is_some(),
            active_provider: detect_cloud_provider(secrets),
            secrets: secrets.list_metadata(Some("cloud")),
        },
    ];

    SetupStatusResponse {
        config_mode: is_config_mode_enabled(),
        app_env: current_app_env(),
        sections,
    }
}

fn is_paypal_live(secrets: &SecretStore) -> bool {
    secrets
        .get("PAYPAL_ENV")
        .map(|v| v.eq_ignore_ascii_case("live") || v.eq_ignore_ascii_case("production"))
        .unwrap_or(false)
}

pub fn detect_cloud_provider(secrets: &SecretStore) -> Option<&'static str> {
    if let Some(explicit) = secrets.get("CLOUD_PROVIDER") {
        let lower = explicit.trim().to_ascii_lowercase();
        if lower == "azure" {
            return Some("azure");
        }
        if lower == "aws" {
            return Some("aws");
        }
    }
    if secrets.is_configured("AZURE_TENANT_ID")
        && secrets.is_configured("AZURE_CLIENT_ID")
        && secrets.is_configured("AZURE_CLIENT_SECRET")
    {
        return Some("azure");
    }
    if secrets.is_configured("AWS_ACCESS_KEY_ID") && secrets.is_configured("AWS_SECRET_ACCESS_KEY")
    {
        return Some("aws");
    }
    None
}

pub async fn run_section_test(
    section: &str,
    secrets: &SecretStore,
    http: &reqwest::Client,
) -> SelfTestResult {
    match section.trim().to_ascii_lowercase().as_str() {
        "ml" => test_ml(secrets, http).await,
        "google" => {
            GoogleProvider::from_secrets(secrets, http.clone())
                .self_test()
                .await
        }
        "github" => {
            GitHubProvider::from_secrets(secrets, http.clone())
                .self_test()
                .await
        }
        "paypal" => test_paypal(secrets, http).await,
        "cloud" => test_cloud(secrets, http).await,
        other => SelfTestResult::error(other, format!("Unknown setup section '{other}'"), None, 0),
    }
}

async fn test_ml(secrets: &SecretStore, http: &reqwest::Client) -> SelfTestResult {
    let started = Instant::now();
    let repo = secrets.get("ML_GITHUB_REPO");
    let branch = secrets
        .get("ML_GITHUB_BRANCH")
        .unwrap_or_else(|| "main".to_owned());
    let onnx_path = secrets.get("ML_ONNX_MODEL_PATH");

    if repo.is_none() && onnx_path.is_none() {
        return SelfTestResult::unconfigured(
            "ml",
            "Configure ML_GITHUB_REPO or ML_ONNX_MODEL_PATH to test the ML section.",
        );
    }

    let mut details = serde_json::Map::new();
    details.insert("branch".to_owned(), serde_json::json!(branch));

    if let Some(ref path_str) = onnx_path {
        let exists = Path::new(path_str).is_file();
        details.insert("onnxPath".to_owned(), serde_json::json!(path_str));
        details.insert("onnxFileExists".to_owned(), serde_json::json!(exists));
        if repo.is_none() {
            return if exists {
                SelfTestResult::ok(
                    "ml",
                    "Local ONNX model artifact exists and is readable.",
                    Some(serde_json::Value::Object(details)),
                    started.elapsed().as_millis() as u64,
                )
            } else {
                SelfTestResult::error(
                    "ml",
                    format!("ONNX model path '{path_str}' does not exist."),
                    Some(serde_json::Value::Object(details)),
                    started.elapsed().as_millis() as u64,
                )
            };
        }
    }

    if let Some(repo_raw) = repo {
        let slug = normalize_github_repo_slug(&repo_raw);
        let Some((owner, name)) = slug.split_once('/') else {
            return SelfTestResult::error(
                "ml",
                "ML_GITHUB_REPO must be in 'owner/repo' format.",
                Some(serde_json::Value::Object(details)),
                started.elapsed().as_millis() as u64,
            );
        };
        let url = format!("https://api.github.com/repos/{owner}/{name}");
        let mut req = http
            .get(&url)
            .header(reqwest::header::ACCEPT, "application/vnd.github+json")
            .header("X-GitHub-Api-Version", "2022-11-28");
        if let Some(token) = secrets.get("ML_GITHUB_TOKEN") {
            req = req.bearer_auth(token);
        }
        match req.send().await {
            Ok(resp) if resp.status().is_success() => {
                details.insert(
                    "repo".to_owned(),
                    serde_json::json!(format!("{owner}/{name}")),
                );
                SelfTestResult::ok(
                    "ml",
                    format!("ML GitHub repository '{owner}/{name}' is reachable."),
                    Some(serde_json::Value::Object(details)),
                    started.elapsed().as_millis() as u64,
                )
            }
            Ok(resp) => SelfTestResult::error(
                "ml",
                format!(
                    "GitHub repository '{owner}/{name}' returned HTTP {}",
                    resp.status()
                ),
                Some(serde_json::Value::Object(details)),
                started.elapsed().as_millis() as u64,
            ),
            Err(err) => SelfTestResult::error(
                "ml",
                format!("Failed to reach GitHub ML repository: {err}"),
                Some(serde_json::Value::Object(details)),
                started.elapsed().as_millis() as u64,
            ),
        }
    } else {
        SelfTestResult::ok(
            "ml",
            "ML configuration validated.",
            Some(serde_json::Value::Object(details)),
            started.elapsed().as_millis() as u64,
        )
    }
}

fn normalize_github_repo_slug(raw: &str) -> String {
    let trimmed = raw.trim().trim_end_matches(".git").trim_end_matches('/');
    if let Some(rest) = trimmed.strip_prefix("https://github.com/") {
        rest.to_owned()
    } else if let Some(rest) = trimmed.strip_prefix("http://github.com/") {
        rest.to_owned()
    } else {
        trimmed.to_owned()
    }
}

#[derive(Deserialize)]
struct PayPalOAuthResp {
    access_token: String,
    #[allow(dead_code)]
    token_type: Option<String>,
}

#[derive(Deserialize)]
struct PayPalPlanResp {
    id: String,
    name: Option<String>,
    status: Option<String>,
}

async fn test_paypal(secrets: &SecretStore, http: &reqwest::Client) -> SelfTestResult {
    let started = Instant::now();
    let (Some(client_id), Some(client_secret), Some(plan_id)) = (
        secrets.get("PAYPAL_CLIENT_ID"),
        secrets.get("PAYPAL_CLIENT_SECRET"),
        secrets.get("PAYPAL_PLAN_ID_PRO"),
    ) else {
        return SelfTestResult::unconfigured(
            "paypal",
            "PAYPAL_CLIENT_ID, PAYPAL_CLIENT_SECRET, and PAYPAL_PLAN_ID_PRO are required.",
        );
    };

    let base_url = if is_paypal_live(secrets) {
        "https://api-m.paypal.com"
    } else {
        "https://api-m.sandbox.paypal.com"
    };

    let basic = base64_std_encode(format!("{client_id}:{client_secret}").as_bytes());
    let token_resp = match http
        .post(format!("{base_url}/v1/oauth2/token"))
        .header(reqwest::header::AUTHORIZATION, format!("Basic {basic}"))
        .header(
            reqwest::header::CONTENT_TYPE,
            "application/x-www-form-urlencoded",
        )
        .body("grant_type=client_credentials")
        .send()
        .await
    {
        Ok(resp) => resp,
        Err(err) => {
            return SelfTestResult::error(
                "paypal",
                format!("Failed to connect to PayPal OAuth2 endpoint: {err}"),
                None,
                started.elapsed().as_millis() as u64,
            );
        }
    };

    if !token_resp.status().is_success() {
        return SelfTestResult::error(
            "paypal",
            format!(
                "PayPal OAuth2 authentication failed with HTTP {}",
                token_resp.status()
            ),
            None,
            started.elapsed().as_millis() as u64,
        );
    }

    let token_data: PayPalOAuthResp = match token_resp.json().await {
        Ok(parsed) => parsed,
        Err(err) => {
            return SelfTestResult::error(
                "paypal",
                format!("Invalid PayPal OAuth2 response: {err}"),
                None,
                started.elapsed().as_millis() as u64,
            );
        }
    };

    let plan_resp = match http
        .get(format!(
            "{base_url}/v1/billing/plans/{}",
            percent_encode(&plan_id)
        ))
        .bearer_auth(&token_data.access_token)
        .send()
        .await
    {
        Ok(resp) => resp,
        Err(err) => {
            return SelfTestResult::error(
                "paypal",
                format!("Failed to query PayPal Pro plan: {err}"),
                None,
                started.elapsed().as_millis() as u64,
            );
        }
    };

    if !plan_resp.status().is_success() {
        return SelfTestResult::error(
            "paypal",
            format!(
                "PayPal Pro plan '{plan_id}' verification failed with HTTP {}",
                plan_resp.status()
            ),
            None,
            started.elapsed().as_millis() as u64,
        );
    }

    let plan: PayPalPlanResp = match plan_resp.json().await {
        Ok(parsed) => parsed,
        Err(err) => {
            return SelfTestResult::error(
                "paypal",
                format!("Invalid PayPal plan response: {err}"),
                None,
                started.elapsed().as_millis() as u64,
            );
        }
    };

    SelfTestResult::ok(
        "paypal",
        format!(
            "PayPal OAuth2 token issued and Pro plan '{}' verified.",
            plan.id
        ),
        Some(serde_json::json!({
            "environment": if is_paypal_live(secrets) { "live" } else { "sandbox" },
            "planId": plan.id,
            "planName": plan.name,
            "planStatus": plan.status,
        })),
        started.elapsed().as_millis() as u64,
    )
}

async fn test_cloud(secrets: &SecretStore, http: &reqwest::Client) -> SelfTestResult {
    match detect_cloud_provider(secrets) {
        Some("azure") => test_azure(secrets, http).await,
        Some("aws") => test_aws_sts(secrets, http).await,
        _ => SelfTestResult::unconfigured(
            "cloud",
            "Configure either Azure (AZURE_TENANT_ID, AZURE_CLIENT_ID, AZURE_CLIENT_SECRET) or AWS (AWS_ACCESS_KEY_ID, AWS_SECRET_ACCESS_KEY, optional AWS_SESSION_TOKEN).",
        ),
    }
}

async fn test_azure(secrets: &SecretStore, http: &reqwest::Client) -> SelfTestResult {
    let started = Instant::now();
    let (Some(tenant_id), Some(client_id), Some(client_secret)) = (
        secrets.get("AZURE_TENANT_ID"),
        secrets.get("AZURE_CLIENT_ID"),
        secrets.get("AZURE_CLIENT_SECRET"),
    ) else {
        return SelfTestResult::unconfigured(
            "cloud",
            "AZURE_TENANT_ID, AZURE_CLIENT_ID, and AZURE_CLIENT_SECRET are required for Azure.",
        );
    };

    let url = format!(
        "https://login.microsoftonline.com/{}/oauth2/v2.0/token",
        percent_encode(&tenant_id)
    );
    let body = format!(
        "grant_type=client_credentials&client_id={}&client_secret={}&scope={}",
        percent_encode(&client_id),
        percent_encode(&client_secret),
        percent_encode("https://management.azure.com/.default"),
    );

    let resp = match http
        .post(&url)
        .header(
            reqwest::header::CONTENT_TYPE,
            "application/x-www-form-urlencoded",
        )
        .body(body)
        .send()
        .await
    {
        Ok(r) => r,
        Err(err) => {
            return SelfTestResult::error(
                "cloud",
                format!("Failed to reach Microsoft Entra ID token endpoint: {err}"),
                Some(serde_json::json!({ "provider": "azure" })),
                started.elapsed().as_millis() as u64,
            );
        }
    };

    let status = resp.status();
    if !status.is_success() {
        return SelfTestResult::error(
            "cloud",
            format!("Azure OAuth2 authentication failed with HTTP {status}"),
            Some(serde_json::json!({ "provider": "azure", "tenantId": tenant_id })),
            started.elapsed().as_millis() as u64,
        );
    }

    SelfTestResult::ok(
        "cloud",
        "Azure Service Principal OAuth2 token obtained successfully.",
        Some(serde_json::json!({
            "provider": "azure",
            "tenantId": tenant_id,
            "subscriptionId": secrets.get("AZURE_SUBSCRIPTION_ID"),
        })),
        started.elapsed().as_millis() as u64,
    )
}

#[derive(Clone, Debug, Eq, PartialEq)]
pub struct SignedAwsRequest {
    pub url: String,
    pub host: String,
    pub amz_date: String,
    pub authorization: String,
    pub security_token: Option<String>,
    pub signed_headers: String,
}

/// Signs an AWS STS `GetCallerIdentity` GET request using AWS Signature Version 4
/// (`ring::hmac` HMAC-SHA256 + `sha2::Sha256`), including `X-Amz-Security-Token`
/// whenever `session_token` is present (required for AWS Academy Learner Lab).
pub fn sign_aws_sigv4_sts_request(
    access_key_id: &str,
    secret_access_key: &str,
    session_token: Option<&str>,
    region: &str,
    now: DateTime<Utc>,
) -> SignedAwsRequest {
    let host = "sts.amazonaws.com";
    let canonical_uri = "/";
    let canonical_query = "Action=GetCallerIdentity&Version=2011-06-15";
    let service = "sts";
    let amz_date = now.format("%Y%m%dT%H%M%SZ").to_string();
    let date_stamp = now.format("%Y%m%d").to_string();
    let payload_hash = sha256_hex(b"");

    let clean_session_token = session_token
        .map(str::trim)
        .filter(|s| !s.is_empty())
        .map(str::to_owned);

    let (canonical_headers, signed_headers) = if let Some(ref token) = clean_session_token {
        (
            format!("host:{host}\nx-amz-date:{amz_date}\nx-amz-security-token:{token}\n"),
            "host;x-amz-date;x-amz-security-token".to_owned(),
        )
    } else {
        (
            format!("host:{host}\nx-amz-date:{amz_date}\n"),
            "host;x-amz-date".to_owned(),
        )
    };

    let canonical_request = format!(
        "GET\n{canonical_uri}\n{canonical_query}\n{canonical_headers}\n{signed_headers}\n{payload_hash}"
    );
    let credential_scope = format!("{date_stamp}/{region}/{service}/aws4_request");
    let string_to_sign = format!(
        "AWS4-HMAC-SHA256\n{amz_date}\n{credential_scope}\n{}",
        sha256_hex(canonical_request.as_bytes())
    );

    let k_date = hmac_sha256(
        format!("AWS4{secret_access_key}").as_bytes(),
        date_stamp.as_bytes(),
    );
    let k_region = hmac_sha256(&k_date, region.as_bytes());
    let k_service = hmac_sha256(&k_region, service.as_bytes());
    let k_signing = hmac_sha256(&k_service, b"aws4_request");
    let signature = hex::encode(hmac_sha256(&k_signing, string_to_sign.as_bytes()));

    let authorization = format!(
        "AWS4-HMAC-SHA256 Credential={access_key_id}/{credential_scope}, SignedHeaders={signed_headers}, Signature={signature}"
    );

    SignedAwsRequest {
        url: format!("https://{host}{canonical_uri}?{canonical_query}"),
        host: host.to_owned(),
        amz_date,
        authorization,
        security_token: clean_session_token,
        signed_headers,
    }
}

fn sha256_hex(bytes: &[u8]) -> String {
    hex::encode(Sha256::digest(bytes))
}

fn hmac_sha256(key: &[u8], data: &[u8]) -> Vec<u8> {
    let signing_key = hmac::Key::new(hmac::HMAC_SHA256, key);
    hmac::sign(&signing_key, data).as_ref().to_vec()
}

async fn test_aws_sts(secrets: &SecretStore, http: &reqwest::Client) -> SelfTestResult {
    let started = Instant::now();
    let (Some(access_key), Some(secret_key)) = (
        secrets.get("AWS_ACCESS_KEY_ID"),
        secrets.get("AWS_SECRET_ACCESS_KEY"),
    ) else {
        return SelfTestResult::unconfigured(
            "cloud",
            "AWS_ACCESS_KEY_ID and AWS_SECRET_ACCESS_KEY are required for AWS.",
        );
    };
    let session_token = secrets.get("AWS_SESSION_TOKEN");
    let region = secrets
        .get("AWS_REGION")
        .unwrap_or_else(|| "us-east-1".to_owned());

    let signed = sign_aws_sigv4_sts_request(
        &access_key,
        &secret_key,
        session_token.as_deref(),
        &region,
        Utc::now(),
    );

    let mut req = http
        .get(&signed.url)
        .header("Host", &signed.host)
        .header("X-Amz-Date", &signed.amz_date)
        .header(reqwest::header::AUTHORIZATION, &signed.authorization)
        .header(reqwest::header::ACCEPT, "application/json");
    if let Some(ref token) = signed.security_token {
        req = req.header("X-Amz-Security-Token", token);
    }

    let resp = match req.send().await {
        Ok(r) => r,
        Err(err) => {
            return SelfTestResult::error(
                "cloud",
                format!("Failed to call AWS STS GetCallerIdentity: {err}"),
                Some(serde_json::json!({ "provider": "aws", "region": region })),
                started.elapsed().as_millis() as u64,
            );
        }
    };

    let status = resp.status();
    if !status.is_success() {
        return SelfTestResult::error(
            "cloud",
            format!("AWS STS GetCallerIdentity failed with HTTP {status}"),
            Some(serde_json::json!({
                "provider": "aws",
                "region": region,
                "usedSessionToken": signed.security_token.is_some(),
            })),
            started.elapsed().as_millis() as u64,
        );
    }

    let body = resp.text().await.unwrap_or_default();
    let arn = extract_xml_or_json_field(&body, "Arn");
    let account = extract_xml_or_json_field(&body, "Account");

    SelfTestResult::ok(
        "cloud",
        "AWS STS GetCallerIdentity succeeded.",
        Some(serde_json::json!({
            "provider": "aws",
            "region": region,
            "account": account,
            "arn": arn,
            "usedSessionToken": signed.security_token.is_some(),
        })),
        started.elapsed().as_millis() as u64,
    )
}

fn extract_xml_or_json_field(body: &str, field: &str) -> Option<String> {
    if let Ok(json) = serde_json::from_str::<serde_json::Value>(body)
        && let Some(val) = json
            .pointer(&format!(
                "/GetCallerIdentityResponse/GetCallerIdentityResult/{field}"
            ))
            .and_then(|v| v.as_str())
    {
        return Some(val.to_owned());
    }
    let open = format!("<{field}>");
    let close = format!("</{field}>");
    let start = body.find(&open)? + open.len();
    let end = body[start..].find(&close)? + start;
    Some(body[start..end].to_owned())
}

#[cfg(test)]
mod tests {
    use chrono::TimeZone;

    use super::{is_config_mode_enabled_with, sign_aws_sigv4_sts_request};

    #[test]
    fn config_mode_guard_blocks_production_and_false_and_allows_dev_true() {
        // Production MUST ALWAYS be blocked (404), regardless of CONFIG_MODE
        assert!(!is_config_mode_enabled_with(
            Some("production"),
            Some("true")
        ));
        assert!(!is_config_mode_enabled_with(
            Some("PRODUCTION"),
            Some("TRUE")
        ));
        assert!(!is_config_mode_enabled_with(
            Some(" Production "),
            Some("true")
        ));

        // CONFIG_MODE=false or missing MUST ALWAYS be blocked (404)
        assert!(!is_config_mode_enabled_with(
            Some("development"),
            Some("false")
        ));
        assert!(!is_config_mode_enabled_with(
            Some("development"),
            Some("FALSE")
        ));
        assert!(!is_config_mode_enabled_with(Some("development"), None));
        assert!(!is_config_mode_enabled_with(None, None));

        // CONFIG_MODE=true in non-production is allowed
        assert!(is_config_mode_enabled_with(
            Some("development"),
            Some("true")
        ));
        assert!(is_config_mode_enabled_with(Some("dev"), Some("TRUE")));
        assert!(is_config_mode_enabled_with(None, Some("True")));
    }

    #[test]
    fn aws_sigv4_includes_security_token_in_signed_headers_when_present() {
        let fixed_time = chrono::Utc
            .with_ymd_and_hms(2026, 4, 1, 12, 0, 0)
            .single()
            .expect("valid timestamp");

        let with_token = sign_aws_sigv4_sts_request(
            "ASIAIOSFODNN7EXAMPLE",
            "wJalrXUtnFEMI/K7MDENG/bPxRfiCYEXAMPLEKEY",
            Some("IQoJb3JpZ2luX2VjEEXAMPLETOKEN"),
            "us-east-1",
            fixed_time,
        );
        assert_eq!(with_token.amz_date, "20260401T120000Z");
        assert_eq!(
            with_token.signed_headers,
            "host;x-amz-date;x-amz-security-token"
        );
        assert_eq!(
            with_token.security_token.as_deref(),
            Some("IQoJb3JpZ2luX2VjEEXAMPLETOKEN")
        );
        assert!(with_token.authorization.starts_with(
            "AWS4-HMAC-SHA256 Credential=ASIAIOSFODNN7EXAMPLE/20260401/us-east-1/sts/aws4_request, SignedHeaders=host;x-amz-date;x-amz-security-token, Signature="
        ));

        let without_token = sign_aws_sigv4_sts_request(
            "AKIAIOSFODNN7EXAMPLE",
            "wJalrXUtnFEMI/K7MDENG/bPxRfiCYEXAMPLEKEY",
            None,
            "us-east-1",
            fixed_time,
        );
        assert_eq!(without_token.signed_headers, "host;x-amz-date");
        assert!(without_token.security_token.is_none());
        assert_ne!(with_token.authorization, without_token.authorization);
    }
}
