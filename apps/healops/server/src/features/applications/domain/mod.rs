use std::collections::BTreeSet;

use serde::{Deserialize, Serialize};
use thiserror::Error;
use uuid::Uuid;

use crate::features::rules::domain::{RuleThresholds, RuleValidationError};

#[derive(Clone, Copy, Debug, Eq, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "SCREAMING_SNAKE_CASE")]
pub enum ApplicationEnvironment {
    Local,
    Development,
    Staging,
    Production,
}

impl ApplicationEnvironment {
    pub const fn as_db_str(self) -> &'static str {
        match self {
            Self::Local => "LOCAL",
            Self::Development => "DEVELOPMENT",
            Self::Staging => "STAGING",
            Self::Production => "PRODUCTION",
        }
    }

    pub fn from_db_str(value: &str) -> Option<Self> {
        match value {
            "LOCAL" => Some(Self::Local),
            "DEVELOPMENT" => Some(Self::Development),
            "STAGING" => Some(Self::Staging),
            "PRODUCTION" => Some(Self::Production),
            _ => None,
        }
    }
}

#[derive(Clone, Copy, Debug, Eq, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "SCREAMING_SNAKE_CASE")]
pub enum SupervisedServiceKind {
    Application,
    Service,
    Database,
}

impl SupervisedServiceKind {
    pub const fn as_db_str(self) -> &'static str {
        match self {
            Self::Application => "APPLICATION",
            Self::Service => "SERVICE",
            Self::Database => "DATABASE",
        }
    }

    pub fn from_db_str(value: &str) -> Option<Self> {
        match value {
            "APPLICATION" => Some(Self::Application),
            "SERVICE" => Some(Self::Service),
            "DATABASE" => Some(Self::Database),
            _ => None,
        }
    }
}

#[derive(Clone, Debug, PartialEq, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct SupervisedServiceInput {
    pub service_key: String,
    pub display_name: String,
    pub kind: SupervisedServiceKind,
    pub base_url: String,
    pub health_path: String,
    pub metrics_path: String,
    #[serde(default)]
    pub depends_on: Vec<String>,
}

#[derive(Clone, Debug, PartialEq, Serialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct SupervisedServiceConfig {
    pub id: Uuid,
    pub service_key: String,
    pub display_name: String,
    pub kind: SupervisedServiceKind,
    pub base_url: String,
    pub health_path: String,
    pub metrics_path: String,
    pub depends_on: Vec<String>,
}

pub const DEFAULT_ACCENT_COLOR: &str = "#007AFF";

fn default_accent_color() -> String {
    DEFAULT_ACCENT_COLOR.to_owned()
}

#[derive(Clone, Debug, PartialEq, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct UpsertSupervisedApplicationRequest {
    pub slug: String,
    pub name: String,
    #[serde(default)]
    pub description: Option<String>,
    pub environment: ApplicationEnvironment,
    pub enabled: bool,
    #[serde(default = "default_accent_color")]
    pub accent_color: String,
    pub prometheus_base_url: String,
    pub scrape_interval_seconds: i32,
    pub thresholds: RuleThresholds,
    pub services: Vec<SupervisedServiceInput>,
}

#[derive(Clone, Debug, Eq, PartialEq, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct UpdateApplicationAccentColorRequest {
    pub accent_color: String,
}

#[derive(Clone, Debug, Eq, PartialEq, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct UpdateApplicationRefreshIntervalRequest {
    pub scrape_interval_seconds: i32,
}

#[derive(Clone, Debug, PartialEq, Serialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct SupervisedApplicationSummary {
    pub id: Uuid,
    pub slug: String,
    pub name: String,
    pub description: Option<String>,
    pub environment: ApplicationEnvironment,
    pub enabled: bool,
    pub accent_color: String,
    pub prometheus_base_url: String,
    pub scrape_interval_seconds: i32,
    pub service_count: usize,
    pub secret_count: usize,
    pub updated_at: String,
}

#[derive(Clone, Debug, PartialEq, Serialize)]
#[serde(deny_unknown_fields)]
pub struct SupervisedApplicationList {
    pub items: Vec<SupervisedApplicationSummary>,
}

#[derive(Clone, Debug, PartialEq, Serialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct SupervisedApplicationDetail {
    pub id: Uuid,
    pub slug: String,
    pub name: String,
    pub description: Option<String>,
    pub environment: ApplicationEnvironment,
    pub enabled: bool,
    pub accent_color: String,
    pub prometheus_base_url: String,
    pub scrape_interval_seconds: i32,
    pub service_count: usize,
    pub secret_count: usize,
    pub thresholds: RuleThresholds,
    pub services: Vec<SupervisedServiceConfig>,
    pub secrets: Vec<ApplicationSecretMetadata>,
    pub created_at: String,
    pub updated_at: String,
}

#[derive(Clone, Debug, Eq, PartialEq, Serialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct ApplicationSecretMetadata {
    pub id: Uuid,
    pub secret_key: String,
    pub description: Option<String>,
    pub masked_preview: String,
    pub key_version: i32,
    pub created_at: String,
    pub updated_at: String,
}

#[derive(Clone, Debug, Eq, PartialEq, Serialize)]
#[serde(deny_unknown_fields)]
pub struct ApplicationSecretList {
    pub items: Vec<ApplicationSecretMetadata>,
}

#[derive(Clone, Debug, Eq, PartialEq, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct UpsertApplicationSecretRequest {
    pub value: String,
    #[serde(default)]
    pub description: Option<String>,
}

#[derive(Clone, Debug, Error, Eq, PartialEq)]
pub enum ApplicationValidationError {
    #[error("slug inválido; debe tener 2..64 caracteres en minúsculas, dígitos o guiones")]
    InvalidSlug,
    #[error("nombre inválido")]
    InvalidName,
    #[error("descripción excede el límite permitido")]
    InvalidDescription,
    #[error("color de acento inválido; usa formato hexadecimal #RRGGBB")]
    InvalidAccentColor,
    #[error("URL inválida o bloqueada por política SSRF")]
    InvalidUrl,
    #[error("scrapeIntervalSeconds debe estar entre 1 y 3600")]
    InvalidScrapeInterval,
    #[error("umbrales de regla inválidos")]
    InvalidThresholds(#[from] RuleValidationError),
    #[error("debe configurar entre 1 y 20 servicios por aplicación")]
    InvalidServiceCount,
    #[error("serviceKey inválido o duplicado")]
    InvalidServiceKey,
    #[error("ruta de salud o métricas inválida")]
    InvalidServicePath,
    #[error("dependencia de servicio inválida o autorreferenciada")]
    InvalidServiceDependency,
    #[error("secretKey inválido")]
    InvalidSecretKey,
    #[error("valor de secreto inválido o fuera de rango (1..8192)")]
    InvalidSecretValue,
}

pub fn validate_slug(slug: &str) -> Result<(), ApplicationValidationError> {
    let bytes = slug.as_bytes();
    if !(2..=64).contains(&bytes.len()) {
        return Err(ApplicationValidationError::InvalidSlug);
    }
    let valid_edge = |b: u8| b.is_ascii_lowercase() || b.is_ascii_digit();
    if !valid_edge(bytes[0]) || !valid_edge(bytes[bytes.len() - 1]) {
        return Err(ApplicationValidationError::InvalidSlug);
    }
    if !bytes
        .iter()
        .all(|b| b.is_ascii_lowercase() || b.is_ascii_digit() || *b == b'-')
    {
        return Err(ApplicationValidationError::InvalidSlug);
    }
    Ok(())
}

pub fn validate_service_key(key: &str) -> Result<(), ApplicationValidationError> {
    let bytes = key.as_bytes();
    if !(2..=64).contains(&bytes.len()) {
        return Err(ApplicationValidationError::InvalidServiceKey);
    }
    if !(bytes[0].is_ascii_lowercase() || bytes[0].is_ascii_digit()) {
        return Err(ApplicationValidationError::InvalidServiceKey);
    }
    if !bytes[1..]
        .iter()
        .all(|b| b.is_ascii_lowercase() || b.is_ascii_digit() || matches!(*b, b'.' | b'_' | b'-'))
    {
        return Err(ApplicationValidationError::InvalidServiceKey);
    }
    Ok(())
}

pub fn validate_secret_key(key: &str) -> Result<(), ApplicationValidationError> {
    let bytes = key.as_bytes();
    if !(2..=128).contains(&bytes.len()) {
        return Err(ApplicationValidationError::InvalidSecretKey);
    }
    if !bytes[0].is_ascii_alphanumeric() {
        return Err(ApplicationValidationError::InvalidSecretKey);
    }
    if !bytes[1..]
        .iter()
        .all(|b| b.is_ascii_alphanumeric() || matches!(*b, b'.' | b'_' | b'-'))
    {
        return Err(ApplicationValidationError::InvalidSecretKey);
    }
    Ok(())
}

/// Validates a service or Prometheus URL via `reqwest::Url` parsing with strict SSRF controls:
/// - rejects userinfo (`username`/`password`), query strings, and fragments;
/// - allows `http` only for exact `127.0.0.1` or `localhost` hosts;
/// - allows `https` for any non-empty host.
pub fn validate_service_url(raw: &str) -> Result<String, ApplicationValidationError> {
    if raw.is_empty() || raw.len() > 512 || raw != raw.trim() {
        return Err(ApplicationValidationError::InvalidUrl);
    }
    let url = reqwest::Url::parse(raw).map_err(|_| ApplicationValidationError::InvalidUrl)?;
    if !url.username().is_empty()
        || url.password().is_some()
        || url.query().is_some()
        || url.fragment().is_some()
    {
        return Err(ApplicationValidationError::InvalidUrl);
    }
    let host = url
        .host_str()
        .filter(|h| !h.is_empty())
        .ok_or(ApplicationValidationError::InvalidUrl)?;
    match url.scheme() {
        "http" => {
            if host != "127.0.0.1" && host != "localhost" {
                return Err(ApplicationValidationError::InvalidUrl);
            }
        }
        "https" => {}
        _ => return Err(ApplicationValidationError::InvalidUrl),
    }
    if url.path() == "/" {
        Ok(raw.trim_end_matches('/').to_owned())
    } else {
        Ok(raw.to_owned())
    }
}

pub fn validate_endpoint_path(path: &str) -> Result<(), ApplicationValidationError> {
    if !(1..=256).contains(&path.len())
        || !path.starts_with('/')
        || path.contains('?')
        || path.contains('#')
        || path
            .bytes()
            .any(|b| b.is_ascii_whitespace() || b.is_ascii_control())
        || path.split('/').any(|segment| segment == "..")
    {
        return Err(ApplicationValidationError::InvalidServicePath);
    }
    Ok(())
}

pub fn validate_accent_color(raw: &str) -> Result<String, ApplicationValidationError> {
    let trimmed = raw.trim();
    let bytes = trimmed.as_bytes();
    if bytes.len() != 7 || bytes[0] != b'#' || !bytes[1..].iter().all(u8::is_ascii_hexdigit) {
        return Err(ApplicationValidationError::InvalidAccentColor);
    }
    Ok(trimmed.to_ascii_uppercase())
}

pub fn validate_upsert_request(
    req: &mut UpsertSupervisedApplicationRequest,
) -> Result<(), ApplicationValidationError> {
    validate_slug(&req.slug)?;
    let trimmed_name = req.name.trim();
    if trimmed_name.is_empty() || trimmed_name.chars().count() > 120 {
        return Err(ApplicationValidationError::InvalidName);
    }
    req.name = trimmed_name.to_owned();
    req.accent_color = validate_accent_color(&req.accent_color)?;

    if let Some(desc) = req.description.as_mut() {
        let trimmed = desc.trim();
        if trimmed.chars().count() > 1_000 {
            return Err(ApplicationValidationError::InvalidDescription);
        }
        if trimmed.is_empty() {
            req.description = None;
        } else {
            *desc = trimmed.to_owned();
        }
    }

    req.prometheus_base_url = validate_service_url(&req.prometheus_base_url)?;
    if !(1..=3600).contains(&req.scrape_interval_seconds) {
        return Err(ApplicationValidationError::InvalidScrapeInterval);
    }
    req.thresholds.validate()?;

    if !(1..=20).contains(&req.services.len()) {
        return Err(ApplicationValidationError::InvalidServiceCount);
    }

    let mut service_keys = BTreeSet::new();
    for service in &mut req.services {
        validate_service_key(&service.service_key)?;
        if !service_keys.insert(service.service_key.clone()) {
            return Err(ApplicationValidationError::InvalidServiceKey);
        }
        let trimmed_display = service.display_name.trim();
        if trimmed_display.is_empty() || trimmed_display.chars().count() > 120 {
            return Err(ApplicationValidationError::InvalidName);
        }
        service.display_name = trimmed_display.to_owned();
        service.base_url = validate_service_url(&service.base_url)?;
        validate_endpoint_path(&service.health_path)?;
        validate_endpoint_path(&service.metrics_path)?;
    }

    for service in &mut req.services {
        let mut seen_deps = BTreeSet::new();
        for dep in &service.depends_on {
            if dep == &service.service_key || !service_keys.contains(dep) {
                return Err(ApplicationValidationError::InvalidServiceDependency);
            }
            if !seen_deps.insert(dep.clone()) {
                return Err(ApplicationValidationError::InvalidServiceDependency);
            }
        }
    }
    Ok(())
}

pub fn validate_secret_request(
    secret_key: &str,
    req: &mut UpsertApplicationSecretRequest,
) -> Result<(), ApplicationValidationError> {
    validate_secret_key(secret_key)?;
    let value_len = req.value.chars().count();
    if value_len == 0 || value_len > 8_192 {
        return Err(ApplicationValidationError::InvalidSecretValue);
    }
    if let Some(desc) = req.description.as_mut() {
        let trimmed = desc.trim();
        if trimmed.chars().count() > 500 {
            return Err(ApplicationValidationError::InvalidDescription);
        }
        if trimmed.is_empty() {
            req.description = None;
        } else {
            *desc = trimmed.to_owned();
        }
    }
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::{
        ApplicationEnvironment, ApplicationValidationError, SupervisedServiceInput,
        SupervisedServiceKind, UpsertSupervisedApplicationRequest, validate_secret_key,
        validate_service_url, validate_slug, validate_upsert_request,
    };
    use crate::features::rules::domain::RuleThresholds;

    #[test]
    fn slug_validation_enforces_pattern_and_bounds() {
        assert!(validate_slug("microservices-lab").is_ok());
        assert!(validate_slug("a1").is_ok());
        for bad in [
            "a",
            "-abc",
            "abc-",
            "Microservices",
            "my_app",
            "bad slug",
            &"a".repeat(65),
        ] {
            assert_eq!(
                validate_slug(bad),
                Err(ApplicationValidationError::InvalidSlug)
            );
        }
    }

    #[test]
    fn url_validation_blocks_ssrf_spoofs_userinfo_queries_and_non_loopback_http() {
        assert_eq!(
            validate_service_url("http://127.0.0.1:9090").as_deref(),
            Ok("http://127.0.0.1:9090")
        );
        assert_eq!(
            validate_service_url("http://localhost:18082").as_deref(),
            Ok("http://localhost:18082")
        );
        assert!(validate_service_url("https://prometheus.example.com/metrics").is_ok());

        for blocked in [
            "http://127.0.0.1.evil.com:9090",
            "http://169.254.169.254/latest/meta-data",
            "http://10.0.0.5:8080",
            "http://user:pass@127.0.0.1:9090",
            "https://user@example.com",
            "http://127.0.0.1:9090/?q=1",
            "http://127.0.0.1:9090/#frag",
            "ftp://127.0.0.1:21",
            "javascript:alert(1)",
        ] {
            assert_eq!(
                validate_service_url(blocked),
                Err(ApplicationValidationError::InvalidUrl),
                "URL must be blocked: {blocked}"
            );
        }
    }

    #[test]
    fn secret_key_validation_accepts_env_like_names_and_rejects_bad_chars() {
        assert!(validate_secret_key("LAB_AUTH_BOOTSTRAP_KEY").is_ok());
        assert!(validate_secret_key("db.password-v1").is_ok());
        assert!(validate_secret_key("x").is_err());
        assert!(validate_secret_key("-bad").is_err());
        assert!(validate_secret_key("bad/key").is_err());
    }

    #[test]
    fn upsert_validation_rejects_self_or_missing_dependencies() {
        let mut req = UpsertSupervisedApplicationRequest {
            slug: "billing-app".to_owned(),
            name: "Billing App".to_owned(),
            description: Some("  ".to_owned()),
            environment: ApplicationEnvironment::Local,
            enabled: true,
            accent_color: "#007AFF".to_owned(),
            prometheus_base_url: "http://127.0.0.1:9090".to_owned(),
            scrape_interval_seconds: 5,
            thresholds: RuleThresholds::default(),
            services: vec![SupervisedServiceInput {
                service_key: "billing-api".to_owned(),
                display_name: "Billing API".to_owned(),
                kind: SupervisedServiceKind::Service,
                base_url: "http://127.0.0.1:18090".to_owned(),
                health_path: "/actuator/health".to_owned(),
                metrics_path: "/actuator/prometheus".to_owned(),
                depends_on: vec!["billing-api".to_owned()],
            }],
        };
        assert_eq!(
            validate_upsert_request(&mut req),
            Err(ApplicationValidationError::InvalidServiceDependency)
        );

        req.services[0].depends_on = vec!["nonexistent".to_owned()];
        assert_eq!(
            validate_upsert_request(&mut req),
            Err(ApplicationValidationError::InvalidServiceDependency)
        );

        req.services[0].depends_on.clear();
        assert!(validate_upsert_request(&mut req).is_ok());
        assert_eq!(req.description, None);
    }
}
