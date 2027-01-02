use serde::{Deserialize, Serialize};
use uuid::Uuid;

use crate::features::auth::domain::{AioPsRole, ManagedAioPsUser, RoleModulePermissions};

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
pub(super) struct BootstrapRequest {
    pub(super) username: String,
    pub(super) password: String,
}

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
pub(super) struct LoginRequest {
    pub(super) username: String,
    pub(super) password: String,
}

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
pub(super) struct CreateUserRequest {
    pub(super) username: String,
    pub(super) password: String,
    pub(super) role: String,
}

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
pub(super) struct UpdateUserRoleRequest {
    pub(super) role: String,
}

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
pub(super) struct SetUserActiveRequest {
    pub(super) active: bool,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub(super) struct UpdateUserPermissionsRequest {
    pub(super) module_permissions: Option<Vec<String>>,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub(super) struct BootstrapResponse {
    pub(super) id: Uuid,
    pub(super) username: String,
    pub(super) role: &'static str,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub(super) struct CsrfResponse {
    pub(super) token: String,
    pub(super) header_name: &'static str,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub(super) struct AccessTokenResponse {
    pub(super) access_token: String,
    pub(super) token_type: &'static str,
    pub(super) expires_in_seconds: u64,
    pub(super) user_id: Uuid,
    pub(super) username: String,
    pub(super) role: &'static str,
    pub(super) module_permissions: Option<Vec<String>>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub(super) workspace_id: Option<Uuid>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub(super) workspace_name: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub(super) workspace_slug: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub(super) onboarding_status: Option<crate::features::auth::domain::OnboardingStatus>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub(super) plan_tier: Option<crate::features::auth::domain::PlanTier>,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub(super) struct ActiveSessionResponse {
    pub(super) id: Uuid,
    pub(super) started_at: String,
    pub(super) last_active_at: String,
    pub(super) expires_at: String,
    pub(super) user_agent: Option<String>,
    pub(super) client_ip: Option<String>,
    pub(super) public_ip: Option<String>,
    pub(super) isp: Option<String>,
    pub(super) location_label: Option<String>,
    pub(super) location_source: Option<&'static str>,
    pub(super) current: bool,
}

#[derive(Serialize)]
pub(super) struct ActiveSessionListResponse {
    pub(super) items: Vec<ActiveSessionResponse>,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub(super) struct CurrentUserResponse {
    pub(super) id: Uuid,
    pub(super) username: String,
    pub(super) role: &'static str,
    pub(super) module_permissions: Option<Vec<String>>,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub(super) struct ManagedUserResponse {
    pub(super) id: Uuid,
    pub(super) username: String,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub(super) display_name: Option<String>,
    pub(super) role: &'static str,
    pub(super) active: bool,
    pub(super) created_at: String,
    pub(super) module_permissions: Option<Vec<String>>,
}

#[derive(Serialize)]
pub(super) struct ManagedUserListResponse {
    pub(super) items: Vec<ManagedUserResponse>,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub(super) struct RolePermissionsResponse {
    pub(super) role: &'static str,
    pub(super) module_permissions: Vec<String>,
    pub(super) user_count: u64,
    pub(super) is_customized: bool,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub(super) updated_at: Option<String>,
}

#[derive(Serialize)]
pub(super) struct RolePermissionsListResponse {
    pub(super) items: Vec<RolePermissionsResponse>,
}

impl From<ManagedAioPsUser> for ManagedUserResponse {
    fn from(user: ManagedAioPsUser) -> Self {
        Self {
            id: user.id,
            username: user.username,
            display_name: user.display_name,
            role: role_name(user.role),
            active: user.active,
            created_at: chrono_rfc3339(user.created_at_unix_ms),
            module_permissions: user.module_permissions,
        }
    }
}

impl From<RoleModulePermissions> for RolePermissionsResponse {
    fn from(item: RoleModulePermissions) -> Self {
        Self {
            role: role_name(item.role),
            module_permissions: item.module_permissions,
            user_count: item.user_count,
            is_customized: item.is_customized,
            updated_at: item.updated_at_unix_ms.map(chrono_rfc3339),
        }
    }
}

pub(super) fn chrono_rfc3339(unix_ms: u64) -> String {
    let seconds = unix_ms / 1000;
    let millis = unix_ms % 1000;
    let days = (seconds / 86_400) as i64;
    let second_of_day = seconds % 86_400;
    let z = days + 719_468;
    let era = if z >= 0 { z } else { z - 146_096 } / 146_097;
    let day_of_era = z - era * 146_097;
    let year_of_era =
        (day_of_era - day_of_era / 1_460 + day_of_era / 36_524 - day_of_era / 146_096) / 365;
    let mut year = year_of_era + era * 400;
    let day_of_year = day_of_era - (365 * year_of_era + year_of_era / 4 - year_of_era / 100);
    let month_prime = (5 * day_of_year + 2) / 153;
    let day = day_of_year - (153 * month_prime + 2) / 5 + 1;
    let month = month_prime + if month_prime < 10 { 3 } else { -9 };
    year += i64::from(month <= 2);
    let hour = second_of_day / 3_600;
    let minute = (second_of_day % 3_600) / 60;
    let second = second_of_day % 60;
    format!("{year:04}-{month:02}-{day:02}T{hour:02}:{minute:02}:{second:02}.{millis:03}Z")
}

pub(super) fn role_name(role: AioPsRole) -> &'static str {
    match role {
        AioPsRole::Admin => "ADMIN",
        AioPsRole::Desarrollador => "DESARROLLADOR",
        AioPsRole::Operador => "OPERADOR",
    }
}

pub(super) fn parse_role(value: &str) -> Option<AioPsRole> {
    match value {
        "ADMIN" => Some(AioPsRole::Admin),
        "DESARROLLADOR" => Some(AioPsRole::Desarrollador),
        "OPERADOR" => Some(AioPsRole::Operador),
        _ => None,
    }
}

pub(super) fn valid_username(username: &str) -> bool {
    (3..=64).contains(&username.len())
        && username.bytes().enumerate().all(|(index, byte)| {
            byte.is_ascii_alphanumeric() || (index > 0 && b"._-".contains(&byte))
        })
}
