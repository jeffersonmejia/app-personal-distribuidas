use serde::{Deserialize, Serialize};
use thiserror::Error;
use uuid::Uuid;

pub use crate::features::auth::domain::{OnboardingStatus, PlanTier, WorkspaceAccessState};

pub const MIN_WORKSPACE_NAME_CHARS: usize = 2;
pub const MAX_WORKSPACE_NAME_CHARS: usize = 120;
pub const MIN_WORKSPACE_SLUG_LEN: usize = 2;
pub const MAX_WORKSPACE_SLUG_LEN: usize = 64;

#[derive(Clone, Copy, Debug, Eq, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "SCREAMING_SNAKE_CASE")]
pub enum GatedFeature {
    MlDiagnosis,
    AutoRemediation,
    TelegramAlerts,
}

impl GatedFeature {
    pub fn as_str(self) -> &'static str {
        match self {
            Self::MlDiagnosis => "ML_DIAGNOSIS",
            Self::AutoRemediation => "AUTO_REMEDIATION",
            Self::TelegramAlerts => "TELEGRAM_ALERTS",
        }
    }

    pub fn is_enabled(self, limits: &PlanLimits) -> bool {
        match self {
            Self::MlDiagnosis => limits.ml_diagnosis_enabled,
            Self::AutoRemediation => limits.auto_remediation_enabled,
            Self::TelegramAlerts => limits.telegram_enabled,
        }
    }
}

#[derive(Clone, Debug, Eq, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct PlanLimits {
    pub plan_tier: PlanTier,
    pub max_applications: u32,
    pub max_services: u32,
    pub max_custom_rules: Option<u32>,
    pub max_lab_vus: u32,
    pub chaos_lab_enabled: bool,
    pub ml_diagnosis_enabled: bool,
    pub auto_remediation_enabled: bool,
    pub telegram_enabled: bool,
    pub retention_days: u32,
}

impl PlanLimits {
    pub const fn for_tier(plan_tier: PlanTier) -> Self {
        match plan_tier {
            PlanTier::Free => Self {
                plan_tier: PlanTier::Free,
                max_applications: 1,
                max_services: 3,
                max_custom_rules: Some(5),
                max_lab_vus: 50,
                chaos_lab_enabled: false,
                ml_diagnosis_enabled: false,
                auto_remediation_enabled: false,
                telegram_enabled: false,
                retention_days: 7,
            },
            PlanTier::Pro => Self {
                plan_tier: PlanTier::Pro,
                max_applications: 10,
                max_services: 50,
                max_custom_rules: None,
                max_lab_vus: 2_000,
                chaos_lab_enabled: true,
                ml_diagnosis_enabled: true,
                auto_remediation_enabled: true,
                telegram_enabled: true,
                retention_days: 30,
            },
        }
    }
}

#[derive(Clone, Debug, Eq, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct WorkspaceUsage {
    pub applications_count: u32,
    pub services_count: u32,
    pub custom_rules_count: u32,
}

#[derive(Clone, Debug, Eq, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct PlanQuotaSummary {
    pub workspace_id: Uuid,
    pub workspace_name: String,
    pub workspace_slug: String,
    pub plan_tier: PlanTier,
    pub subscription_status: String,
    pub cancel_at_period_end: bool,
    pub current_period_end: Option<String>,
    pub limits: PlanLimits,
    pub usage: WorkspaceUsage,
}

#[derive(Clone, Debug, Eq, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct OnboardingStateResponse {
    pub user_id: Uuid,
    pub username: String,
    pub display_name: Option<String>,
    pub email: String,
    pub email_verified: bool,
    pub avatar_url: String,
    pub onboarding_status: OnboardingStatus,
    pub workspace_id: Option<Uuid>,
    pub workspace_name: Option<String>,
    pub workspace_slug: Option<String>,
    pub plan_tier: PlanTier,
    pub subscription_status: String,
    pub cancel_at_period_end: bool,
    pub current_period_end: Option<String>,
}

#[derive(Clone, Debug, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct CreateWorkspaceRequest {
    pub name: String,
    pub accept_legal: bool,
}

#[derive(Clone, Debug, Eq, PartialEq, Error)]
pub enum WorkspaceError {
    #[error("Workspace name must be between 2 and 120 characters")]
    InvalidWorkspaceName,

    #[error("Legal terms and privacy notice must be accepted to create a workspace")]
    LegalNotAccepted,

    #[error("Workspace already exists for this user")]
    WorkspaceAlreadyExists,

    #[error("Workspace was not found")]
    WorkspaceNotFound,

    #[error("User was not found")]
    UserNotFound,

    #[error("Onboarding is incomplete (current status: {current_status:?})")]
    OnboardingIncomplete { current_status: OnboardingStatus },

    #[error(
        "Quota exceeded for {resource}: current {current}, limit {limit} on plan {plan_tier:?}"
    )]
    QuotaExceeded {
        resource: &'static str,
        limit: u32,
        current: u32,
        plan_tier: PlanTier,
    },

    #[error("Feature {feature:?} is not enabled on plan {plan_tier:?}")]
    FeatureNotAvailable {
        feature: GatedFeature,
        plan_tier: PlanTier,
    },

    #[error("Lab execution rejected on plan {plan_tier:?}: {detail}")]
    LabQuotaExceeded { detail: String, plan_tier: PlanTier },

    #[error("Workspace storage error: {0}")]
    Storage(String),
}

pub fn validate_workspace_name(raw: &str) -> Result<String, WorkspaceError> {
    let trimmed = raw.trim();
    let len = trimmed.chars().count();
    if !(MIN_WORKSPACE_NAME_CHARS..=MAX_WORKSPACE_NAME_CHARS).contains(&len) {
        return Err(WorkspaceError::InvalidWorkspaceName);
    }
    Ok(trimmed.to_owned())
}

pub fn generate_workspace_slug(name: &str) -> String {
    let mut slug = String::with_capacity(name.len().min(MAX_WORKSPACE_SLUG_LEN));
    let mut prev_hyphen = true;

    for ch in name.chars() {
        let mapped = match ch {
            'a'..='z' | '0'..='9' => Some(ch),
            'A'..='Z' => Some(ch.to_ascii_lowercase()),
            'á' | 'à' | 'ä' | 'â' | 'ã' | 'å' | 'Á' | 'À' | 'Ä' | 'Â' | 'Ã' | 'Å' => {
                Some('a')
            }
            'é' | 'è' | 'ë' | 'ê' | 'É' | 'È' | 'Ë' | 'Ê' => Some('e'),
            'í' | 'ì' | 'ï' | 'î' | 'Í' | 'Ì' | 'Ï' | 'Î' => Some('i'),
            'ó' | 'ò' | 'ö' | 'ô' | 'õ' | 'Ó' | 'Ò' | 'Ö' | 'Ô' | 'Õ' => Some('o'),
            'ú' | 'ù' | 'ü' | 'û' | 'Ú' | 'Ù' | 'Ü' | 'Û' => Some('u'),
            'ñ' | 'Ñ' => Some('n'),
            'ç' | 'Ç' => Some('c'),
            _ => None,
        };

        if let Some(ascii) = mapped {
            slug.push(ascii);
            prev_hyphen = false;
        } else if !prev_hyphen {
            slug.push('-');
            prev_hyphen = true;
        }

        if slug.len() >= 56 {
            break;
        }
    }

    while slug.ends_with('-') {
        slug.pop();
    }

    if slug.is_empty() {
        "workspace".to_owned()
    } else if slug.len() < MIN_WORKSPACE_SLUG_LEN {
        format!("{slug}-ws")
    } else {
        slug
    }
}

pub fn slug_with_suffix(base: &str, suffix: &str) -> String {
    let clean_suffix: String = suffix
        .chars()
        .filter(|ch| ch.is_ascii_alphanumeric())
        .map(|ch| ch.to_ascii_lowercase())
        .take(12)
        .collect();
    if clean_suffix.is_empty() {
        return generate_workspace_slug(base);
    }

    let normalized_base = generate_workspace_slug(base);
    let max_base_len = MAX_WORKSPACE_SLUG_LEN.saturating_sub(clean_suffix.len() + 1);
    let mut prefix: String = normalized_base.chars().take(max_base_len).collect();
    while prefix.ends_with('-') {
        prefix.pop();
    }
    if prefix.is_empty() {
        prefix = "ws".to_owned();
    }
    format!("{prefix}-{clean_suffix}")
}

pub fn is_valid_workspace_slug(slug: &str) -> bool {
    let bytes = slug.as_bytes();
    if !(MIN_WORKSPACE_SLUG_LEN..=MAX_WORKSPACE_SLUG_LEN).contains(&bytes.len()) {
        return false;
    }
    let starts_valid = bytes[0].is_ascii_lowercase() || bytes[0].is_ascii_digit();
    let ends_valid =
        bytes[bytes.len() - 1].is_ascii_lowercase() || bytes[bytes.len() - 1].is_ascii_digit();
    starts_valid
        && ends_valid
        && bytes
            .iter()
            .all(|byte| byte.is_ascii_lowercase() || byte.is_ascii_digit() || *byte == b'-')
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn free_and_pro_plan_limits_match_specification() {
        let free = PlanLimits::for_tier(PlanTier::Free);
        assert_eq!(free.plan_tier, PlanTier::Free);
        assert_eq!(free.max_applications, 1);
        assert_eq!(free.max_services, 3);
        assert_eq!(free.max_custom_rules, Some(5));
        assert_eq!(free.max_lab_vus, 50);
        assert!(!free.chaos_lab_enabled);
        assert!(!free.ml_diagnosis_enabled);
        assert!(!free.auto_remediation_enabled);
        assert!(!free.telegram_enabled);
        assert_eq!(free.retention_days, 7);

        let pro = PlanLimits::for_tier(PlanTier::Pro);
        assert_eq!(pro.plan_tier, PlanTier::Pro);
        assert_eq!(pro.max_applications, 10);
        assert_eq!(pro.max_services, 50);
        assert_eq!(pro.max_custom_rules, None);
        assert_eq!(pro.max_lab_vus, 2_000);
        assert!(pro.chaos_lab_enabled);
        assert!(pro.ml_diagnosis_enabled);
        assert!(pro.auto_remediation_enabled);
        assert!(pro.telegram_enabled);
        assert_eq!(pro.retention_days, 30);
    }

    #[test]
    fn workspace_name_validation_enforces_trimmed_length_bounds() {
        assert_eq!(validate_workspace_name("  Acme Ops  ").unwrap(), "Acme Ops");
        assert_eq!(
            validate_workspace_name("A"),
            Err(WorkspaceError::InvalidWorkspaceName)
        );
        assert_eq!(
            validate_workspace_name("   "),
            Err(WorkspaceError::InvalidWorkspaceName)
        );
        assert!(validate_workspace_name(&"x".repeat(120)).is_ok());
        assert_eq!(
            validate_workspace_name(&"x".repeat(121)),
            Err(WorkspaceError::InvalidWorkspaceName)
        );
    }

    #[test]
    fn slug_generation_normalizes_accents_punctuation_and_edge_cases() {
        let slug = generate_workspace_slug("  Producción & Ingeniería — Ñandú 2027! ");
        assert_eq!(slug, "produccion-ingenieria-nandu-2027");
        assert!(is_valid_workspace_slug(&slug));

        let fallback = generate_workspace_slug("🚀✨");
        assert_eq!(fallback, "workspace");
        assert!(is_valid_workspace_slug(&fallback));

        let short = generate_workspace_slug("a!");
        assert_eq!(short, "a-ws");
        assert!(is_valid_workspace_slug(&short));

        let long_name =
            "super-long-workspace-name-with-many-segments-for-distributed-observability-testing";
        let suffixed = slug_with_suffix(long_name, "a1b2c3");
        assert!(suffixed.len() <= MAX_WORKSPACE_SLUG_LEN);
        assert!(suffixed.ends_with("-a1b2c3"));
        assert!(is_valid_workspace_slug(&suffixed));
    }

    #[test]
    fn onboarding_state_serializes_in_camel_case() {
        let response = OnboardingStateResponse {
            user_id: Uuid::nil(),
            username: "alice".to_owned(),
            display_name: Some("Alice Doe".to_owned()),
            email: "alice@example.com".to_owned(),
            email_verified: true,
            avatar_url: String::new(),
            onboarding_status: OnboardingStatus::PendingPlan,
            workspace_id: Some(Uuid::nil()),
            workspace_name: Some("Acme".to_owned()),
            workspace_slug: Some("acme".to_owned()),
            plan_tier: PlanTier::Free,
            subscription_status: "ACTIVE".to_owned(),
            cancel_at_period_end: false,
            current_period_end: None,
        };

        let value = serde_json::to_value(&response).unwrap();
        assert!(value.get("userId").is_some());
        assert!(value.get("displayName").is_some());
        assert!(value.get("emailVerified").is_some());
        assert!(value.get("avatarUrl").is_some());
        assert!(value.get("onboardingStatus").is_some());
        assert!(value.get("workspaceId").is_some());
        assert!(value.get("workspaceName").is_some());
        assert!(value.get("workspaceSlug").is_some());
        assert!(value.get("planTier").is_some());
        assert!(value.get("subscriptionStatus").is_some());
        assert!(value.get("cancelAtPeriodEnd").is_some());
        assert!(value.get("currentPeriodEnd").is_some());
        assert_eq!(value["onboardingStatus"], "PENDING_PLAN");
        assert_eq!(value["planTier"], "FREE");
    }
}
