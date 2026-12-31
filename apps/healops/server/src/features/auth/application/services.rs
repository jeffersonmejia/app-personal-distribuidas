use uuid::Uuid;

use crate::features::auth::{
    application::ports::{
        AccessTokenIssuer, AioPsUserAdministration, BootstrapSecretVerifier, Clock,
        InitialAdministratorRepository, NewAioPsUser, PasswordHasher, RefreshTokenRepository,
        RefreshTokenValueGenerator, UserAuthenticator,
    },
    domain::{
        ACCESS_TOKEN_LIFETIME, AioPsRole, AuthError, AuthSession, AuthenticatedUser,
        BootstrappedAdministrator, ManagedAioPsUser, NewAdministrator, REFRESH_TOKEN_LIFETIME,
        RefreshRotation, RoleModulePermissions, normalize_username,
        validate_and_normalize_module_permissions, validate_password,
    },
};

pub struct BootstrapAdministratorService<'a> {
    pub secret_verifier: &'a dyn BootstrapSecretVerifier,
    pub password_hasher: &'a dyn PasswordHasher,
    pub repository: &'a dyn InitialAdministratorRepository,
    pub clock: &'a dyn Clock,
}

impl BootstrapAdministratorService<'_> {
    pub async fn bootstrap(
        &self,
        username: &str,
        raw_password: &str,
        presented_secret: &str,
        correlation_id: Uuid,
    ) -> Result<BootstrappedAdministrator, AuthError> {
        if !self.secret_verifier.matches(presented_secret) {
            return Err(AuthError::BootstrapRejected);
        }
        validate_password(raw_password)?;
        let normalized_username = normalize_username(username)?;
        let now = self.clock.now_unix_ms()?;
        let id = Uuid::new_v4();
        let administrator = NewAdministrator {
            id,
            username: username.to_owned(),
            normalized_username,
            password_hash: self.password_hasher.hash(raw_password)?,
            created_at_unix_ms: now,
        };
        self.repository
            .create_if_not_initialized(administrator, correlation_id)
            .await?;
        Ok(BootstrappedAdministrator {
            id,
            username: username.to_owned(),
            role: AioPsRole::Admin,
        })
    }
}

pub struct AuthSessionService<'a> {
    pub authenticator: &'a dyn UserAuthenticator,
    pub access_tokens: &'a dyn AccessTokenIssuer,
    pub refresh_tokens: &'a dyn RefreshTokenRepository,
    pub refresh_values: &'a dyn RefreshTokenValueGenerator,
    pub clock: &'a dyn Clock,
}

impl AuthSessionService<'_> {
    pub async fn login(
        &self,
        username: &str,
        password: &str,
        correlation_id: Uuid,
    ) -> Result<AuthSession, AuthError> {
        validate_password(password).map_err(|_| AuthError::InvalidCredentials)?;
        let user = self
            .authenticator
            .authenticate(username, password)
            .await?
            .ok_or(AuthError::InvalidCredentials)?;
        self.issue_session(user, correlation_id).await
    }

    pub async fn refresh(
        &self,
        current_refresh_token: &str,
        correlation_id: Uuid,
    ) -> Result<AuthSession, AuthError> {
        if current_refresh_token.is_empty() {
            return Err(AuthError::InvalidRefreshToken);
        }
        let replacement = self.refresh_values.generate()?;
        let now = self.clock.now_unix_ms()?;
        let current_hash = self.refresh_values.hash(current_refresh_token)?;
        let replacement_hash = self.refresh_values.hash(&replacement)?;
        let expiry = now.saturating_add(REFRESH_TOKEN_LIFETIME.as_millis() as u64);
        let user = match self
            .refresh_tokens
            .rotate(
                &current_hash,
                &replacement_hash,
                now,
                expiry,
                correlation_id,
            )
            .await?
        {
            RefreshRotation::Rotated(user) => user,
            RefreshRotation::Invalid | RefreshRotation::Reused => {
                return Err(AuthError::InvalidRefreshToken);
            }
        };
        let access_token = self
            .access_tokens
            .issue(&user, now, ACCESS_TOKEN_LIFETIME.as_secs())?;
        Ok(AuthSession {
            user,
            access_token,
            refresh_token: replacement,
        })
    }

    pub async fn logout(
        &self,
        current_refresh_token: &str,
        correlation_id: Uuid,
    ) -> Result<(), AuthError> {
        if current_refresh_token.is_empty() {
            return Ok(());
        }
        let hash = self.refresh_values.hash(current_refresh_token)?;
        self.refresh_tokens
            .revoke_family(&hash, self.clock.now_unix_ms()?, correlation_id)
            .await
    }

    async fn issue_session(
        &self,
        user: AuthenticatedUser,
        correlation_id: Uuid,
    ) -> Result<AuthSession, AuthError> {
        let now = self.clock.now_unix_ms()?;
        let access_token = self
            .access_tokens
            .issue(&user, now, ACCESS_TOKEN_LIFETIME.as_secs())?;
        let refresh_token = self.refresh_values.generate()?;
        let hash = self.refresh_values.hash(&refresh_token)?;
        let expiry = now.saturating_add(REFRESH_TOKEN_LIFETIME.as_millis() as u64);
        self.refresh_tokens
            .create_family(user.id, &hash, now, expiry, correlation_id)
            .await?;
        Ok(AuthSession {
            user,
            access_token,
            refresh_token,
        })
    }
}

pub struct AioPsUserAdministrationService<'a> {
    pub users: &'a dyn AioPsUserAdministration,
    pub password_hasher: &'a dyn PasswordHasher,
    pub clock: &'a dyn Clock,
}

impl AioPsUserAdministrationService<'_> {
    pub async fn list(&self) -> Result<Vec<ManagedAioPsUser>, AuthError> {
        self.users.list_users().await
    }

    pub async fn create(
        &self,
        username: &str,
        raw_password: &str,
        role: AioPsRole,
        actor_id: Uuid,
        correlation_id: Uuid,
    ) -> Result<ManagedAioPsUser, AuthError> {
        validate_password(raw_password)?;
        let normalized_username = normalize_username(username)?;
        let password_hash = self.password_hasher.hash(raw_password)?;
        self.users
            .create_user(NewAioPsUser {
                user_id: Uuid::new_v4(),
                username: username.to_owned(),
                normalized_username,
                password_hash,
                role,
                actor_id,
                correlation_id,
                now_unix_ms: self.clock.now_unix_ms()?,
            })
            .await
    }

    pub async fn deactivate(
        &self,
        user_id: Uuid,
        actor_id: Uuid,
        correlation_id: Uuid,
    ) -> Result<ManagedAioPsUser, AuthError> {
        // The adapter performs the mutation lock + last-ADMIN check in one transaction.
        self.users
            .deactivate_user(user_id, actor_id, correlation_id, self.clock.now_unix_ms()?)
            .await
    }

    pub async fn update_role(
        &self,
        user_id: Uuid,
        role: AioPsRole,
        actor_id: Uuid,
        correlation_id: Uuid,
    ) -> Result<ManagedAioPsUser, AuthError> {
        self.users
            .update_user_role(
                user_id,
                role,
                actor_id,
                correlation_id,
                self.clock.now_unix_ms()?,
            )
            .await
    }

    pub async fn set_active(
        &self,
        user_id: Uuid,
        active: bool,
        actor_id: Uuid,
        correlation_id: Uuid,
    ) -> Result<ManagedAioPsUser, AuthError> {
        if !active && user_id == actor_id {
            return Err(AuthError::CannotDeactivateSelf);
        }
        self.users
            .set_user_active(
                user_id,
                active,
                actor_id,
                correlation_id,
                self.clock.now_unix_ms()?,
            )
            .await
    }

    pub async fn get_module_permissions(
        &self,
        user_id: Uuid,
    ) -> Result<Option<Vec<String>>, AuthError> {
        self.users.get_user_module_permissions(user_id).await
    }

    pub async fn update_permissions(
        &self,
        user_id: Uuid,
        module_permissions: Option<Vec<String>>,
        actor: &AuthenticatedUser,
        correlation_id: Uuid,
    ) -> Result<ManagedAioPsUser, AuthError> {
        let normalized = validate_and_normalize_module_permissions(module_permissions)?;
        if user_id == actor.id
            && let Some(ref modules) = normalized
            && !modules.iter().any(|m| m == "management")
        {
            return Err(AuthError::CannotRemoveOwnManagement);
        }
        self.users
            .update_user_permissions(
                user_id,
                normalized,
                actor.id,
                &actor.username,
                actor.role,
                correlation_id,
                self.clock.now_unix_ms()?,
            )
            .await
    }

    pub async fn list_role_permissions(&self) -> Result<Vec<RoleModulePermissions>, AuthError> {
        self.users.list_role_permissions().await
    }

    pub async fn update_role_permissions(
        &self,
        role: AioPsRole,
        module_permissions: Option<Vec<String>>,
        actor: &AuthenticatedUser,
        correlation_id: Uuid,
    ) -> Result<RoleModulePermissions, AuthError> {
        let is_reset = module_permissions.is_none();
        let mut resolved = match validate_and_normalize_module_permissions(module_permissions)? {
            Some(modules) => modules,
            None => role.default_module_permissions(),
        };
        if role.is_developer() && resolved != AioPsRole::Desarrollador.default_module_permissions()
        {
            return Err(AuthError::CannotModifyDeveloperRole);
        }
        if !role.is_developer() {
            resolved.retain(|key| key != "model");
        }
        if role == AioPsRole::Operador {
            resolved.retain(|key| key != "management");
        }
        self.users
            .update_role_permissions(
                role,
                resolved,
                is_reset,
                actor.id,
                &actor.username,
                actor.role,
                correlation_id,
                self.clock.now_unix_ms()?,
            )
            .await
    }
}

#[cfg(test)]
mod tests {
    use std::sync::Mutex;

    use super::*;
    use crate::features::auth::application::ports::{
        BootstrapSecretVerifier, Clock, InitialAdministratorRepository, PasswordHasher,
    };
    use async_trait::async_trait;

    struct FixedClock(u64);
    impl Clock for FixedClock {
        fn now_unix_ms(&self) -> Result<u64, AuthError> {
            Ok(self.0)
        }
    }

    struct Secret(bool);
    impl BootstrapSecretVerifier for Secret {
        fn matches(&self, _presented_secret: &str) -> bool {
            self.0
        }
    }

    struct Hash;
    impl PasswordHasher for Hash {
        fn hash(&self, raw_password: &str) -> Result<String, AuthError> {
            Ok(format!("test-hash:{}", raw_password.len()))
        }
    }

    #[derive(Default)]
    struct BootstrapStore(Mutex<Option<NewAdministrator>>);
    #[async_trait]
    impl InitialAdministratorRepository for BootstrapStore {
        async fn create_if_not_initialized(
            &self,
            administrator: NewAdministrator,
            _correlation_id: Uuid,
        ) -> Result<(), AuthError> {
            let mut state = self.0.lock().expect("bootstrap state lock");
            if state.is_some() {
                return Err(AuthError::BootstrapAlreadyUsed);
            }
            *state = Some(administrator);
            Ok(())
        }
    }

    #[tokio::test]
    async fn bootstrap_requires_secret_hashes_password_and_creates_admin_once() {
        let secret = Secret(true);
        let hash = Hash;
        let store = BootstrapStore::default();
        let clock = FixedClock(1234);
        let service = BootstrapAdministratorService {
            secret_verifier: &secret,
            password_hasher: &hash,
            repository: &store,
            clock: &clock,
        };
        let correlation = Uuid::new_v4();
        let created = service
            .bootstrap("First.Admin", "correct horse", "secret", correlation)
            .await
            .unwrap();
        assert_eq!(created.role, AioPsRole::Admin);
        let persisted = store.0.lock().unwrap().clone().unwrap();
        assert_eq!(persisted.normalized_username, "first.admin");
        assert_eq!(persisted.password_hash, "test-hash:13");
        assert_eq!(persisted.created_at_unix_ms, 1234);
        assert_eq!(
            service
                .bootstrap("Other", "correct horse", "secret", correlation)
                .await,
            Err(AuthError::BootstrapAlreadyUsed)
        );
    }

    #[tokio::test]
    async fn bootstrap_rejects_wrong_secret_before_persisting() {
        let secret = Secret(false);
        let hash = Hash;
        let store = BootstrapStore::default();
        let clock = FixedClock(1234);
        let service = BootstrapAdministratorService {
            secret_verifier: &secret,
            password_hasher: &hash,
            repository: &store,
            clock: &clock,
        };
        assert_eq!(
            service
                .bootstrap("admin", "valid password", "wrong", Uuid::new_v4())
                .await,
            Err(AuthError::BootstrapRejected)
        );
        assert!(store.0.lock().unwrap().is_none());
    }
}
