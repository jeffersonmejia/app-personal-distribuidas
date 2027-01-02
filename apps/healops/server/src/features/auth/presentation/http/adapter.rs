use std::sync::Arc;

use async_trait::async_trait;
use uuid::Uuid;

use crate::features::auth::{
    application::{
        ports::{
            AccessTokenIssuer, ActiveSessionRecord, AioPsUserAdministration,
            BootstrapSecretVerifier, Clock, InitialAdministratorRepository, PasswordHasher,
            RefreshTokenRepository, RefreshTokenValueGenerator, UserAuthenticator,
        },
        services::{
            AioPsUserAdministrationService, AuthSessionService, BootstrapAdministratorService,
        },
    },
    domain::{
        AioPsRole, AuthError, AuthSession, AuthenticatedUser, BootstrappedAdministrator,
        ManagedAioPsUser, RoleModulePermissions,
    },
};

/// Application boundary consumed by the HTTP adapters.
///
/// The runtime composes this trait using the feature's application services and
/// infrastructure ports; handlers never reach into PostgreSQL directly.
#[async_trait]
pub trait AuthHttpApi: Send + Sync {
    async fn is_user_active(&self, user_id: Uuid) -> Result<bool, AuthError>;

    async fn bootstrap(
        &self,
        username: &str,
        password: &str,
        bootstrap_secret: &str,
        correlation_id: Uuid,
    ) -> Result<BootstrappedAdministrator, AuthError>;

    async fn login(
        &self,
        username: &str,
        password: &str,
        correlation_id: Uuid,
    ) -> Result<AuthSession, AuthError>;

    async fn refresh(
        &self,
        refresh_token: &str,
        correlation_id: Uuid,
    ) -> Result<AuthSession, AuthError>;

    async fn logout(&self, refresh_token: &str, correlation_id: Uuid) -> Result<(), AuthError>;

    async fn list_users(&self) -> Result<Vec<ManagedAioPsUser>, AuthError> {
        Ok(Vec::new())
    }

    async fn create_user(
        &self,
        username: &str,
        password: &str,
        role: AioPsRole,
        actor_id: Uuid,
        correlation_id: Uuid,
    ) -> Result<ManagedAioPsUser, AuthError>;

    async fn deactivate_user(
        &self,
        user_id: Uuid,
        actor_id: Uuid,
        correlation_id: Uuid,
    ) -> Result<ManagedAioPsUser, AuthError>;

    async fn update_user_role(
        &self,
        _user_id: Uuid,
        _role: AioPsRole,
        _actor_id: Uuid,
        _correlation_id: Uuid,
    ) -> Result<ManagedAioPsUser, AuthError> {
        Err(AuthError::UserNotFound)
    }

    async fn set_user_active(
        &self,
        _user_id: Uuid,
        _active: bool,
        _actor_id: Uuid,
        _correlation_id: Uuid,
    ) -> Result<ManagedAioPsUser, AuthError> {
        Err(AuthError::UserNotFound)
    }

    async fn get_user_module_permissions(
        &self,
        _user_id: Uuid,
    ) -> Result<Option<Vec<String>>, AuthError> {
        Ok(None)
    }

    async fn update_user_permissions(
        &self,
        _user_id: Uuid,
        _module_permissions: Option<Vec<String>>,
        _actor: &AuthenticatedUser,
        _correlation_id: Uuid,
    ) -> Result<ManagedAioPsUser, AuthError> {
        Err(AuthError::UserNotFound)
    }

    async fn list_role_permissions(&self) -> Result<Vec<RoleModulePermissions>, AuthError> {
        Ok(Vec::new())
    }

    async fn update_role_permissions(
        &self,
        _role: AioPsRole,
        _module_permissions: Option<Vec<String>>,
        _actor: &AuthenticatedUser,
        _correlation_id: Uuid,
    ) -> Result<RoleModulePermissions, AuthError> {
        Err(AuthError::Storage)
    }

    async fn record_session_metadata(
        &self,
        _raw_refresh_token: &str,
        _user_agent: Option<&str>,
        _client_ip: Option<&str>,
    ) -> Result<(), AuthError> {
        Ok(())
    }

    async fn list_sessions(
        &self,
        _user_id: Uuid,
        _current_refresh_token: Option<&str>,
    ) -> Result<Vec<ActiveSessionRecord>, AuthError> {
        Ok(Vec::new())
    }

    async fn revoke_session(&self, _user_id: Uuid, _session_id: Uuid) -> Result<bool, AuthError> {
        Ok(false)
    }
}

/// Owned adapter around application services; clone the shared infrastructure
/// ports into this value when composing the root HTTP router.
#[derive(Clone)]
pub struct AuthApplicationDependencies {
    pub bootstrap_secret: Arc<dyn BootstrapSecretVerifier>,
    pub password_hasher: Arc<dyn PasswordHasher>,
    pub initial_administrator: Arc<dyn InitialAdministratorRepository>,
    pub authenticator: Arc<dyn UserAuthenticator>,
    pub access_tokens: Arc<dyn AccessTokenIssuer>,
    pub refresh_tokens: Arc<dyn RefreshTokenRepository>,
    pub refresh_values: Arc<dyn RefreshTokenValueGenerator>,
    pub users: Arc<dyn AioPsUserAdministration>,
    pub clock: Arc<dyn Clock>,
}

pub struct AuthApplicationHttpAdapter {
    dependencies: AuthApplicationDependencies,
}

impl AuthApplicationHttpAdapter {
    pub fn new(dependencies: AuthApplicationDependencies) -> Self {
        Self { dependencies }
    }
}

#[async_trait]
impl AuthHttpApi for AuthApplicationHttpAdapter {
    async fn is_user_active(&self, user_id: Uuid) -> Result<bool, AuthError> {
        self.dependencies.users.is_user_active(user_id).await
    }

    async fn bootstrap(
        &self,
        username: &str,
        password: &str,
        bootstrap_secret: &str,
        correlation_id: Uuid,
    ) -> Result<BootstrappedAdministrator, AuthError> {
        BootstrapAdministratorService {
            secret_verifier: self.dependencies.bootstrap_secret.as_ref(),
            password_hasher: self.dependencies.password_hasher.as_ref(),
            repository: self.dependencies.initial_administrator.as_ref(),
            clock: self.dependencies.clock.as_ref(),
        }
        .bootstrap(username, password, bootstrap_secret, correlation_id)
        .await
    }

    async fn login(
        &self,
        username: &str,
        password: &str,
        correlation_id: Uuid,
    ) -> Result<AuthSession, AuthError> {
        AuthSessionService {
            authenticator: self.dependencies.authenticator.as_ref(),
            access_tokens: self.dependencies.access_tokens.as_ref(),
            refresh_tokens: self.dependencies.refresh_tokens.as_ref(),
            refresh_values: self.dependencies.refresh_values.as_ref(),
            clock: self.dependencies.clock.as_ref(),
        }
        .login(username, password, correlation_id)
        .await
    }

    async fn refresh(
        &self,
        refresh_token: &str,
        correlation_id: Uuid,
    ) -> Result<AuthSession, AuthError> {
        AuthSessionService {
            authenticator: self.dependencies.authenticator.as_ref(),
            access_tokens: self.dependencies.access_tokens.as_ref(),
            refresh_tokens: self.dependencies.refresh_tokens.as_ref(),
            refresh_values: self.dependencies.refresh_values.as_ref(),
            clock: self.dependencies.clock.as_ref(),
        }
        .refresh(refresh_token, correlation_id)
        .await
    }

    async fn logout(&self, refresh_token: &str, correlation_id: Uuid) -> Result<(), AuthError> {
        AuthSessionService {
            authenticator: self.dependencies.authenticator.as_ref(),
            access_tokens: self.dependencies.access_tokens.as_ref(),
            refresh_tokens: self.dependencies.refresh_tokens.as_ref(),
            refresh_values: self.dependencies.refresh_values.as_ref(),
            clock: self.dependencies.clock.as_ref(),
        }
        .logout(refresh_token, correlation_id)
        .await
    }

    async fn list_users(&self) -> Result<Vec<ManagedAioPsUser>, AuthError> {
        AioPsUserAdministrationService {
            users: self.dependencies.users.as_ref(),
            password_hasher: self.dependencies.password_hasher.as_ref(),
            clock: self.dependencies.clock.as_ref(),
        }
        .list()
        .await
    }

    async fn create_user(
        &self,
        username: &str,
        password: &str,
        role: AioPsRole,
        actor_id: Uuid,
        correlation_id: Uuid,
    ) -> Result<ManagedAioPsUser, AuthError> {
        AioPsUserAdministrationService {
            users: self.dependencies.users.as_ref(),
            password_hasher: self.dependencies.password_hasher.as_ref(),
            clock: self.dependencies.clock.as_ref(),
        }
        .create(username, password, role, actor_id, correlation_id)
        .await
    }

    async fn deactivate_user(
        &self,
        user_id: Uuid,
        actor_id: Uuid,
        correlation_id: Uuid,
    ) -> Result<ManagedAioPsUser, AuthError> {
        AioPsUserAdministrationService {
            users: self.dependencies.users.as_ref(),
            password_hasher: self.dependencies.password_hasher.as_ref(),
            clock: self.dependencies.clock.as_ref(),
        }
        .deactivate(user_id, actor_id, correlation_id)
        .await
    }

    async fn update_user_role(
        &self,
        user_id: Uuid,
        role: AioPsRole,
        actor_id: Uuid,
        correlation_id: Uuid,
    ) -> Result<ManagedAioPsUser, AuthError> {
        AioPsUserAdministrationService {
            users: self.dependencies.users.as_ref(),
            password_hasher: self.dependencies.password_hasher.as_ref(),
            clock: self.dependencies.clock.as_ref(),
        }
        .update_role(user_id, role, actor_id, correlation_id)
        .await
    }

    async fn set_user_active(
        &self,
        user_id: Uuid,
        active: bool,
        actor_id: Uuid,
        correlation_id: Uuid,
    ) -> Result<ManagedAioPsUser, AuthError> {
        AioPsUserAdministrationService {
            users: self.dependencies.users.as_ref(),
            password_hasher: self.dependencies.password_hasher.as_ref(),
            clock: self.dependencies.clock.as_ref(),
        }
        .set_active(user_id, active, actor_id, correlation_id)
        .await
    }

    async fn get_user_module_permissions(
        &self,
        user_id: Uuid,
    ) -> Result<Option<Vec<String>>, AuthError> {
        AioPsUserAdministrationService {
            users: self.dependencies.users.as_ref(),
            password_hasher: self.dependencies.password_hasher.as_ref(),
            clock: self.dependencies.clock.as_ref(),
        }
        .get_module_permissions(user_id)
        .await
    }

    async fn update_user_permissions(
        &self,
        user_id: Uuid,
        module_permissions: Option<Vec<String>>,
        actor: &AuthenticatedUser,
        correlation_id: Uuid,
    ) -> Result<ManagedAioPsUser, AuthError> {
        AioPsUserAdministrationService {
            users: self.dependencies.users.as_ref(),
            password_hasher: self.dependencies.password_hasher.as_ref(),
            clock: self.dependencies.clock.as_ref(),
        }
        .update_permissions(user_id, module_permissions, actor, correlation_id)
        .await
    }

    async fn list_role_permissions(&self) -> Result<Vec<RoleModulePermissions>, AuthError> {
        AioPsUserAdministrationService {
            users: self.dependencies.users.as_ref(),
            password_hasher: self.dependencies.password_hasher.as_ref(),
            clock: self.dependencies.clock.as_ref(),
        }
        .list_role_permissions()
        .await
    }

    async fn update_role_permissions(
        &self,
        role: AioPsRole,
        module_permissions: Option<Vec<String>>,
        actor: &AuthenticatedUser,
        correlation_id: Uuid,
    ) -> Result<RoleModulePermissions, AuthError> {
        AioPsUserAdministrationService {
            users: self.dependencies.users.as_ref(),
            password_hasher: self.dependencies.password_hasher.as_ref(),
            clock: self.dependencies.clock.as_ref(),
        }
        .update_role_permissions(role, module_permissions, actor, correlation_id)
        .await
    }

    async fn record_session_metadata(
        &self,
        raw_refresh_token: &str,
        user_agent: Option<&str>,
        client_ip: Option<&str>,
    ) -> Result<(), AuthError> {
        let token_hash = self.dependencies.refresh_values.hash(raw_refresh_token)?;
        self.dependencies
            .refresh_tokens
            .record_session_metadata(&token_hash, user_agent, client_ip)
            .await
    }

    async fn list_sessions(
        &self,
        user_id: Uuid,
        current_refresh_token: Option<&str>,
    ) -> Result<Vec<ActiveSessionRecord>, AuthError> {
        let current_hash =
            current_refresh_token.and_then(|raw| self.dependencies.refresh_values.hash(raw).ok());
        self.dependencies
            .refresh_tokens
            .list_active_sessions(user_id, current_hash.as_deref())
            .await
    }

    async fn revoke_session(&self, user_id: Uuid, session_id: Uuid) -> Result<bool, AuthError> {
        let now = self.dependencies.clock.now_unix_ms()?;
        self.dependencies
            .refresh_tokens
            .revoke_session_family(user_id, session_id, now)
            .await
    }
}
