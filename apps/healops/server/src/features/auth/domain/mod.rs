use std::time::Duration;

use uuid::Uuid;

pub const ACCESS_TOKEN_LIFETIME: Duration = Duration::from_secs(15 * 60);
pub const REFRESH_TOKEN_LIFETIME: Duration = Duration::from_secs(7 * 24 * 60 * 60);
pub const MAX_BCRYPT_PASSWORD_BYTES: usize = 72;

#[derive(Clone, Copy, Debug, Eq, PartialEq)]
pub enum AioPsRole {
    Admin,
    Desarrollador,
    Operador,
}

impl AioPsRole {
    pub fn is_admin_or_dev(self) -> bool {
        matches!(self, Self::Admin | Self::Desarrollador)
    }

    pub fn is_developer(self) -> bool {
        matches!(self, Self::Desarrollador)
    }

    pub fn as_str(self) -> &'static str {
        match self {
            Self::Admin => "ADMIN",
            Self::Desarrollador => "DESARROLLADOR",
            Self::Operador => "OPERADOR",
        }
    }
}

#[derive(Clone, Debug, Eq, PartialEq)]
pub struct AuthenticatedUser {
    pub id: Uuid,
    pub username: String,
    pub role: AioPsRole,
}

#[derive(Clone, Debug, Eq, PartialEq)]
pub struct ManagedAioPsUser {
    pub id: Uuid,
    pub username: String,
    pub display_name: Option<String>,
    pub role: AioPsRole,
    pub active: bool,
    pub created_at_unix_ms: u64,
}

#[derive(Clone, Debug, Eq, PartialEq)]
pub struct NewAdministrator {
    pub id: Uuid,
    pub username: String,
    pub normalized_username: String,
    pub password_hash: String,
    pub created_at_unix_ms: u64,
}

#[derive(Clone, Debug, Eq, PartialEq)]
pub struct IssuedAccessToken {
    pub value: String,
    pub issued_at_unix_ms: u64,
    pub expires_at_unix_ms: u64,
}

#[derive(Clone, Debug, Eq, PartialEq)]
pub struct AuthSession {
    pub user: AuthenticatedUser,
    pub access_token: IssuedAccessToken,
    pub refresh_token: String,
}

#[derive(Clone, Debug, Eq, PartialEq)]
pub enum RefreshRotation {
    Rotated(AuthenticatedUser),
    Invalid,
    Reused,
}

#[derive(Clone, Copy, Debug, Eq, PartialEq)]
pub enum AuthError {
    BootstrapRejected,
    BootstrapAlreadyUsed,
    BootstrapUnavailable,
    InvalidCredentials,
    InvalidRefreshToken,
    InvalidPassword,
    InvalidUsername,
    UserAlreadyExists,
    UserNotFound,
    LastActiveAdministrator,
    LastActiveDeveloper,
    CannotDeactivateSelf,
    Storage,
    Token,
}

#[derive(Clone, Debug, Eq, PartialEq)]
pub struct BootstrappedAdministrator {
    pub id: Uuid,
    pub username: String,
    pub role: AioPsRole,
}

pub fn normalize_username(username: &str) -> Result<String, AuthError> {
    if username.trim().is_empty() || username.len() > 128 {
        return Err(AuthError::InvalidUsername);
    }
    Ok(username.to_lowercase())
}

pub fn validate_password(raw_password: &str) -> Result<(), AuthError> {
    if raw_password.is_empty() || raw_password.len() > MAX_BCRYPT_PASSWORD_BYTES {
        return Err(AuthError::InvalidPassword);
    }
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn role_names_remain_distinct_and_explicit() {
        assert_ne!(AioPsRole::Admin, AioPsRole::Operador);
    }

    #[test]
    fn username_normalization_is_case_insensitive_without_trimming_identity() {
        assert_eq!(normalize_username("Admin.User").unwrap(), "admin.user");
        assert_eq!(normalize_username("  "), Err(AuthError::InvalidUsername));
        assert_eq!(
            normalize_username(&"a".repeat(129)),
            Err(AuthError::InvalidUsername)
        );
    }

    #[test]
    fn password_validation_uses_utf8_byte_limit() {
        assert!(validate_password(&"a".repeat(72)).is_ok());
        assert_eq!(
            validate_password(&"a".repeat(73)),
            Err(AuthError::InvalidPassword)
        );
        assert_eq!(
            validate_password(&"é".repeat(37)),
            Err(AuthError::InvalidPassword)
        );
        assert_eq!(validate_password(""), Err(AuthError::InvalidPassword));
    }
}
