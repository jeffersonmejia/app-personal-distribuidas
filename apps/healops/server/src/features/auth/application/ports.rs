use async_trait::async_trait;
use uuid::Uuid;

use crate::features::auth::domain::{
    AuthError, AuthenticatedUser, IssuedAccessToken, ManagedAioPsUser, NewAdministrator,
    RefreshRotation, RoleModulePermissions,
};

pub trait BootstrapSecretVerifier: Send + Sync {
    fn matches(&self, presented_secret: &str) -> bool;
}

pub trait PasswordHasher: Send + Sync {
    fn hash(&self, raw_password: &str) -> Result<String, AuthError>;
}

#[async_trait]
pub trait InitialAdministratorRepository: Send + Sync {
    /// Must atomically reject a second bootstrap, even across concurrent requests.
    async fn create_if_not_initialized(
        &self,
        administrator: NewAdministrator,
        correlation_id: Uuid,
    ) -> Result<(), AuthError>;
}

#[async_trait]
pub trait UserAuthenticator: Send + Sync {
    async fn authenticate(
        &self,
        username: &str,
        raw_password: &str,
    ) -> Result<Option<AuthenticatedUser>, AuthError>;
}

pub trait AccessTokenIssuer: Send + Sync {
    fn issue(
        &self,
        user: &AuthenticatedUser,
        issued_at_unix_ms: u64,
        lifetime_seconds: u64,
    ) -> Result<IssuedAccessToken, AuthError>;
}

#[derive(Clone, Debug, Eq, PartialEq)]
pub struct ActiveSessionRecord {
    pub family_id: Uuid,
    pub started_at: String,
    pub last_active_at: String,
    pub expires_at: String,
    pub user_agent: Option<String>,
    pub client_ip: Option<String>,
    pub is_current: bool,
}

#[async_trait]
pub trait RefreshTokenRepository: Send + Sync {
    async fn create_family(
        &self,
        user_id: Uuid,
        token_hash: &str,
        issued_at_unix_ms: u64,
        expires_at_unix_ms: u64,
        correlation_id: Uuid,
    ) -> Result<(), AuthError>;

    /// Rotation, replay detection and family revocation must be one atomic storage operation.
    async fn rotate(
        &self,
        current_token_hash: &str,
        replacement_token_hash: &str,
        issued_at_unix_ms: u64,
        replacement_expires_at_unix_ms: u64,
        correlation_id: Uuid,
    ) -> Result<RefreshRotation, AuthError>;

    async fn revoke_family(
        &self,
        token_hash: &str,
        revoked_at_unix_ms: u64,
        correlation_id: Uuid,
    ) -> Result<(), AuthError>;

    async fn record_session_metadata(
        &self,
        _token_hash: &str,
        _user_agent: Option<&str>,
        _client_ip: Option<&str>,
    ) -> Result<(), AuthError> {
        Ok(())
    }

    async fn list_active_sessions(
        &self,
        _user_id: Uuid,
        _current_token_hash: Option<&str>,
    ) -> Result<Vec<ActiveSessionRecord>, AuthError> {
        Ok(Vec::new())
    }

    async fn revoke_session_family(
        &self,
        _user_id: Uuid,
        _family_id: Uuid,
        _revoked_at_unix_ms: u64,
    ) -> Result<bool, AuthError> {
        Ok(false)
    }
}

pub trait RefreshTokenValueGenerator: Send + Sync {
    fn generate(&self) -> Result<String, AuthError>;
    fn hash(&self, raw_token: &str) -> Result<String, AuthError>;
}

#[async_trait]
pub trait AioPsUserAdministration: Send + Sync {
    async fn is_user_active(&self, user_id: Uuid) -> Result<bool, AuthError>;

    async fn list_users(&self) -> Result<Vec<ManagedAioPsUser>, AuthError>;

    async fn create_user(&self, user: NewAioPsUser) -> Result<ManagedAioPsUser, AuthError>;

    /// This operation must lock concurrent mutations and preserve the last active ADMIN/DESARROLLADOR atomically.
    async fn deactivate_user(
        &self,
        user_id: Uuid,
        actor_id: Uuid,
        correlation_id: Uuid,
        now_unix_ms: u64,
    ) -> Result<ManagedAioPsUser, AuthError>;

    async fn update_user_role(
        &self,
        user_id: Uuid,
        role: crate::features::auth::domain::AioPsRole,
        actor_id: Uuid,
        correlation_id: Uuid,
        now_unix_ms: u64,
    ) -> Result<ManagedAioPsUser, AuthError>;

    async fn set_user_active(
        &self,
        user_id: Uuid,
        active: bool,
        actor_id: Uuid,
        correlation_id: Uuid,
        now_unix_ms: u64,
    ) -> Result<ManagedAioPsUser, AuthError>;

    async fn get_user_module_permissions(
        &self,
        user_id: Uuid,
    ) -> Result<Option<Vec<String>>, AuthError>;

    #[allow(clippy::too_many_arguments)]
    async fn update_user_permissions(
        &self,
        user_id: Uuid,
        module_permissions: Option<Vec<String>>,
        actor_id: Uuid,
        actor_username: &str,
        actor_role: crate::features::auth::domain::AioPsRole,
        correlation_id: Uuid,
        now_unix_ms: u64,
    ) -> Result<ManagedAioPsUser, AuthError>;

    async fn list_role_permissions(&self) -> Result<Vec<RoleModulePermissions>, AuthError>;

    #[allow(clippy::too_many_arguments)]
    async fn update_role_permissions(
        &self,
        role: crate::features::auth::domain::AioPsRole,
        module_permissions: Vec<String>,
        is_reset: bool,
        actor_id: Uuid,
        actor_username: &str,
        actor_role: crate::features::auth::domain::AioPsRole,
        correlation_id: Uuid,
        now_unix_ms: u64,
    ) -> Result<RoleModulePermissions, AuthError>;
}

pub struct NewAioPsUser {
    pub user_id: Uuid,
    pub username: String,
    pub normalized_username: String,
    pub password_hash: String,
    pub role: crate::features::auth::domain::AioPsRole,
    pub actor_id: Uuid,
    pub correlation_id: Uuid,
    pub now_unix_ms: u64,
}

pub trait Clock: Send + Sync {
    fn now_unix_ms(&self) -> Result<u64, AuthError>;
}
