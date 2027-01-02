use std::{
    collections::HashMap,
    net::IpAddr,
    path::PathBuf,
    sync::{Arc, Mutex, OnceLock},
    time::{Duration, Instant},
};

use async_trait::async_trait;
use axum::{
    Json, Router,
    body::Body,
    extract::{Request, State},
    http::{HeaderMap, HeaderName, HeaderValue, StatusCode, header},
    middleware::{self, Next},
    response::{IntoResponse, Response},
    routing::{delete, get, patch, post},
};
use jsonwebtoken::{Algorithm, DecodingKey, Validation, decode};
use serde::{Deserialize, Serialize};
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

const AUTH_PATH: &str = "/api/v1/auth";
const REFRESH_COOKIE: &str = "aiops_refresh";
const CSRF_COOKIE: &str = "XSRF-TOKEN";
const REFRESH_MAX_AGE_SECONDS: u64 = 7 * 24 * 60 * 60;
const REFRESH_PATH: &str = "/api/v1/auth";
const CSRF_HEADER: &str = "x-csrf-token";
const CORRELATION_HEADER: &str = "x-correlation-id";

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

pub trait AccessTokenVerifier: Send + Sync {
    fn verify(&self, token: &str) -> Result<AuthenticatedUser, AuthError>;
}

#[derive(Clone)]
pub struct Hs256TokenVerifier {
    key: DecodingKey,
    issuer: String,
}

impl Hs256TokenVerifier {
    pub fn from_env() -> Result<Self, AuthError> {
        let path = std::env::var_os("AIOPS_JWT_SIGNING_KEY_FILE")
            .map(PathBuf::from)
            .unwrap_or_else(|| PathBuf::from(".secrets/aiops-jwt-signing-key"));
        let issuer = std::env::var("AIOPS_JWT_ISSUER").unwrap_or_else(|_| "aiops".to_owned());
        Self::from_local_key_file(path, issuer)
    }

    pub fn from_local_key_file(
        path: impl Into<PathBuf>,
        issuer: impl Into<String>,
    ) -> Result<Self, AuthError> {
        let path = path.into();
        let metadata = std::fs::symlink_metadata(&path).map_err(|_| AuthError::Token)?;
        if !metadata.file_type().is_file() {
            return Err(AuthError::Token);
        }
        let mut key = std::fs::read(path).map_err(|_| AuthError::Token)?;
        while key.last().is_some_and(u8::is_ascii_whitespace) {
            key.pop();
        }
        while key.first().is_some_and(u8::is_ascii_whitespace) {
            key.remove(0);
        }
        if key.len() < 32 {
            return Err(AuthError::BootstrapUnavailable);
        }
        Ok(Self {
            key: DecodingKey::from_secret(&key).map_err(|_| AuthError::Token)?,
            issuer: issuer.into(),
        })
    }
}

#[derive(Deserialize)]
struct AccessClaims {
    iss: String,
    sub: String,
    uid: Uuid,
    name: String,
    role: String,
    roles: Vec<String>,
}

impl AccessTokenVerifier for Hs256TokenVerifier {
    fn verify(&self, token: &str) -> Result<AuthenticatedUser, AuthError> {
        if token.is_empty() || token.len() > 8_192 {
            return Err(AuthError::InvalidCredentials);
        }
        let mut validation = Validation::new(Algorithm::HS256);
        validation.set_issuer(&[self.issuer.as_str()]);
        validation.validate_exp = true;
        let claims = decode::<AccessClaims>(token, &self.key, &validation)
            .map_err(|_| AuthError::InvalidCredentials)?
            .claims;
        if claims.iss != self.issuer
            || claims.uid.is_nil()
            || claims.sub != claims.name.to_ascii_lowercase()
        {
            return Err(AuthError::InvalidCredentials);
        }
        let role = match claims.role.as_str() {
            "ADMIN" => AioPsRole::Admin,
            "DESARROLLADOR" => AioPsRole::Desarrollador,
            "OPERADOR" => AioPsRole::Operador,
            _ => return Err(AuthError::InvalidCredentials),
        };
        if claims.roles.len() != 1 || claims.roles[0] != claims.role {
            return Err(AuthError::InvalidCredentials);
        }
        Ok(AuthenticatedUser {
            id: claims.uid,
            username: claims.name,
            role,
            module_permissions: None,
        })
    }
}

#[derive(Clone)]
pub struct AuthHttpState {
    api: Arc<dyn AuthHttpApi>,
    verifier: Arc<dyn AccessTokenVerifier>,
    quota_guard: Option<Arc<crate::features::workspaces::QuotaGuard>>,
}

impl AuthHttpState {
    pub fn new(api: Arc<dyn AuthHttpApi>, verifier: Arc<dyn AccessTokenVerifier>) -> Self {
        Self {
            api,
            verifier,
            quota_guard: None,
        }
    }

    pub fn with_quota_guard(
        mut self,
        quota_guard: Arc<crate::features::workspaces::QuotaGuard>,
    ) -> Self {
        self.quota_guard = Some(quota_guard);
        self
    }
}

pub fn auth_router(state: AuthHttpState) -> Router {
    Router::new()
        .route("/bootstrap", post(bootstrap))
        .route("/csrf", get(csrf))
        .route("/login", post(login))
        .route("/refresh", post(refresh))
        .route("/logout", post(logout))
        .route(
            "/me",
            get(current_user).route_layer(middleware::from_fn_with_state(
                state.clone(),
                require_authenticated,
            )),
        )
        .route(
            "/sessions",
            get(list_sessions).route_layer(middleware::from_fn_with_state(
                state.clone(),
                require_authenticated,
            )),
        )
        .route(
            "/sessions/{session_id}",
            delete(revoke_session).route_layer(middleware::from_fn_with_state(
                state.clone(),
                require_authenticated,
            )),
        )
        .route(
            "/users",
            get(list_users)
                .route_layer(middleware::from_fn_with_state(
                    state.clone(),
                    require_developer,
                ))
                .merge(
                    post(create_user).route_layer(middleware::from_fn_with_state(
                        state.clone(),
                        require_developer,
                    )),
                ),
        )
        .route(
            "/users/{user_id}",
            delete(deactivate_user).route_layer(middleware::from_fn_with_state(
                state.clone(),
                require_developer,
            )),
        )
        .route(
            "/users/{user_id}/role",
            patch(update_user_role).route_layer(middleware::from_fn_with_state(
                state.clone(),
                require_developer,
            )),
        )
        .route(
            "/users/{user_id}/active",
            patch(set_user_active).route_layer(middleware::from_fn_with_state(
                state.clone(),
                require_developer,
            )),
        )
        .route(
            "/users/{user_id}/permissions",
            patch(update_user_permissions).route_layer(middleware::from_fn_with_state(
                state.clone(),
                require_developer,
            )),
        )
        .route(
            "/roles/permissions",
            get(list_role_permissions).route_layer(middleware::from_fn_with_state(
                state.clone(),
                require_developer,
            )),
        )
        .route(
            "/roles/{role}/permissions",
            patch(update_role_permissions).route_layer(middleware::from_fn_with_state(
                state.clone(),
                require_developer,
            )),
        )
        .with_state(state)
        .fallback(route_not_found)
}

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct BootstrapRequest {
    username: String,
    password: String,
}

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct LoginRequest {
    username: String,
    password: String,
}

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct CreateUserRequest {
    username: String,
    password: String,
    role: String,
}

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct UpdateUserRoleRequest {
    role: String,
}

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct SetUserActiveRequest {
    active: bool,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
struct UpdateUserPermissionsRequest {
    module_permissions: Option<Vec<String>>,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
struct BootstrapResponse {
    id: Uuid,
    username: String,
    role: &'static str,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
struct CsrfResponse {
    token: String,
    header_name: &'static str,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
struct AccessTokenResponse {
    access_token: String,
    token_type: &'static str,
    expires_in_seconds: u64,
    user_id: Uuid,
    username: String,
    role: &'static str,
    module_permissions: Option<Vec<String>>,
    #[serde(skip_serializing_if = "Option::is_none")]
    workspace_id: Option<Uuid>,
    #[serde(skip_serializing_if = "Option::is_none")]
    workspace_name: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    workspace_slug: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    onboarding_status: Option<crate::features::auth::domain::OnboardingStatus>,
    #[serde(skip_serializing_if = "Option::is_none")]
    plan_tier: Option<crate::features::auth::domain::PlanTier>,
}

#[derive(Clone, Debug, Default)]
struct ResolvedNetworkInfo {
    public_ip: Option<String>,
    isp: Option<String>,
    location_label: Option<String>,
}

#[derive(Deserialize)]
struct IpWhoConnection {
    isp: Option<String>,
    org: Option<String>,
}

#[derive(Deserialize)]
struct IpWhoResponse {
    success: Option<bool>,
    ip: Option<String>,
    city: Option<String>,
    region: Option<String>,
    country: Option<String>,
    connection: Option<IpWhoConnection>,
}

fn trust_proxy_enabled() -> bool {
    std::env::var("HEALOPS_TRUST_PROXY")
        .ok()
        .map(|v| {
            let norm = v.trim().to_ascii_lowercase();
            !matches!(norm.as_str(), "0" | "false" | "no" | "off")
        })
        .unwrap_or(true)
}

fn parse_forwarded_ip_token(raw: &str) -> Option<String> {
    let mut token = raw.trim().trim_matches('"').trim();
    if token.is_empty() || token.eq_ignore_ascii_case("unknown") {
        return None;
    }
    if let Some(rest) = token.strip_prefix('[') {
        if let Some((ipv6, _)) = rest.split_once(']') {
            token = ipv6;
        }
    } else if token.matches(':').count() == 1
        && let Some((ipv4, port)) = token.split_once(':')
        && port.chars().all(|c| c.is_ascii_digit())
    {
        token = ipv4;
    }
    token.parse::<IpAddr>().ok().map(|ip| ip.to_string())
}

fn extract_client_ip(headers: &HeaderMap) -> Option<String> {
    if !trust_proxy_enabled() {
        return None;
    }
    if let Some(xff) = headers.get("x-forwarded-for").and_then(|v| v.to_str().ok()) {
        for part in xff.split(',') {
            if let Some(valid_ip) = parse_forwarded_ip_token(part) {
                return Some(valid_ip);
            }
        }
    }
    if let Some(real_ip) = headers.get("x-real-ip").and_then(|v| v.to_str().ok())
        && let Some(valid_ip) = parse_forwarded_ip_token(real_ip)
    {
        return Some(valid_ip);
    }
    if let Some(forwarded) = headers.get(header::FORWARDED).and_then(|v| v.to_str().ok()) {
        for entry in forwarded.split(',') {
            for param in entry.split(';') {
                if let Some(val) = param
                    .trim()
                    .strip_prefix("for=")
                    .or_else(|| param.trim().strip_prefix("FOR="))
                    && let Some(valid_ip) = parse_forwarded_ip_token(val)
                {
                    return Some(valid_ip);
                }
            }
        }
    }
    None
}

fn is_local_or_private_ip(raw: &str) -> bool {
    let trimmed = raw.trim();
    if trimmed.is_empty() || trimmed.eq_ignore_ascii_case("localhost") {
        return true;
    }
    match trimmed.parse::<IpAddr>() {
        Ok(IpAddr::V4(v4)) => {
            v4.is_loopback() || v4.is_private() || v4.is_link_local() || v4.is_unspecified()
        }
        Ok(IpAddr::V6(v6)) => {
            v6.is_loopback()
                || v6.is_unspecified()
                || v6.is_unique_local()
                || v6.is_unicast_link_local()
        }
        Err(_) => true,
    }
}

async fn resolve_network_info(raw_ip: Option<&str>) -> ResolvedNetworkInfo {
    const CACHE_TTL: Duration = Duration::from_secs(900);
    static CACHE: OnceLock<Mutex<HashMap<String, (Instant, ResolvedNetworkInfo)>>> =
        OnceLock::new();

    let raw_trimmed = raw_ip.map(str::trim).filter(|s| !s.is_empty());
    let is_local = raw_trimmed.is_none_or(is_local_or_private_ip);
    let cache_key = if is_local {
        "__self__".to_owned()
    } else {
        raw_trimmed.unwrap_or("__self__").to_owned()
    };

    let cache = CACHE.get_or_init(|| Mutex::new(HashMap::new()));
    if let Ok(guard) = cache.lock()
        && let Some((ts, cached)) = guard.get(&cache_key)
        && ts.elapsed() < CACHE_TTL
    {
        return cached.clone();
    }

    let url = if is_local {
        "https://ipwho.is/?lang=es".to_owned()
    } else {
        format!("https://ipwho.is/{}?lang=es", cache_key)
    };

    let fallback = ResolvedNetworkInfo {
        public_ip: raw_trimmed.map(str::to_owned),
        isp: None,
        location_label: None,
    };

    let client = match reqwest::Client::builder()
        .timeout(Duration::from_secs(3))
        .build()
    {
        Ok(c) => c,
        Err(_) => return fallback,
    };

    let resolved = match client.get(&url).send().await {
        Ok(resp) if resp.status().is_success() => match resp.json::<IpWhoResponse>().await {
            Ok(data) if data.success != Some(false) => {
                let public_ip = data
                    .ip
                    .as_deref()
                    .map(str::trim)
                    .filter(|s| !s.is_empty())
                    .map(str::to_owned)
                    .or_else(|| raw_trimmed.map(str::to_owned));
                let isp = data
                    .connection
                    .as_ref()
                    .and_then(|c| c.isp.as_deref().or(c.org.as_deref()))
                    .map(str::trim)
                    .filter(|s| !s.is_empty())
                    .map(|s| s.chars().take(80).collect::<String>());
                let city = data
                    .city
                    .as_deref()
                    .map(str::trim)
                    .filter(|s| !s.is_empty());
                let region = data
                    .region
                    .as_deref()
                    .map(str::trim)
                    .filter(|s| !s.is_empty());
                let country = data
                    .country
                    .as_deref()
                    .map(str::trim)
                    .filter(|s| !s.is_empty());
                let location_label = match (city.or(region), country) {
                    (Some(place), Some(c)) if !place.eq_ignore_ascii_case(c) => {
                        Some(format!("{place}, {c}"))
                    }
                    (Some(place), _) => Some(place.to_owned()),
                    (None, Some(c)) => Some(c.to_owned()),
                    (None, None) => None,
                };
                ResolvedNetworkInfo {
                    public_ip,
                    isp,
                    location_label,
                }
            }
            _ => fallback.clone(),
        },
        _ => fallback.clone(),
    };

    if let Ok(mut guard) = cache.lock() {
        guard.insert(cache_key, (Instant::now(), resolved.clone()));
    }
    resolved
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
struct ActiveSessionResponse {
    id: Uuid,
    started_at: String,
    last_active_at: String,
    expires_at: String,
    user_agent: Option<String>,
    client_ip: Option<String>,
    public_ip: Option<String>,
    isp: Option<String>,
    location_label: Option<String>,
    location_source: Option<&'static str>,
    current: bool,
}

#[derive(Serialize)]
struct ActiveSessionListResponse {
    items: Vec<ActiveSessionResponse>,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
struct CurrentUserResponse {
    id: Uuid,
    username: String,
    role: &'static str,
    module_permissions: Option<Vec<String>>,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
struct ManagedUserResponse {
    id: Uuid,
    username: String,
    #[serde(skip_serializing_if = "Option::is_none")]
    display_name: Option<String>,
    role: &'static str,
    active: bool,
    created_at: String,
    module_permissions: Option<Vec<String>>,
}

#[derive(Serialize)]
struct ManagedUserListResponse {
    items: Vec<ManagedUserResponse>,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
struct RolePermissionsResponse {
    role: &'static str,
    module_permissions: Vec<String>,
    user_count: u64,
    is_customized: bool,
    #[serde(skip_serializing_if = "Option::is_none")]
    updated_at: Option<String>,
}

#[derive(Serialize)]
struct RolePermissionsListResponse {
    items: Vec<RolePermissionsResponse>,
}

#[derive(Serialize)]
struct ApiProblem {
    #[serde(rename = "type")]
    problem_type: &'static str,
    title: &'static str,
    status: u16,
    code: &'static str,
    detail: &'static str,
    instance: String,
    #[serde(rename = "correlationId")]
    correlation_id: Uuid,
}

fn correlation_id(headers: &HeaderMap) -> Result<Uuid, ApiError> {
    match headers.get(CORRELATION_HEADER) {
        None => Ok(Uuid::new_v4()),
        Some(value) => value
            .to_str()
            .ok()
            .and_then(|value| Uuid::parse_str(value).ok())
            .filter(|id| !id.is_nil())
            .ok_or_else(|| ApiError::bad_request(Uuid::new_v4())),
    }
}

async fn bootstrap(
    State(state): State<AuthHttpState>,
    headers: HeaderMap,
    request: Result<Json<BootstrapRequest>, axum::extract::rejection::JsonRejection>,
) -> Response {
    let id = match correlation_id(&headers) {
        Ok(id) => id,
        Err(error) => return error.into_response(),
    };
    let secret = match headers
        .get("x-aiops-bootstrap-key")
        .and_then(|v| v.to_str().ok())
    {
        Some(secret) if (32..=128).contains(&secret.len()) => secret,
        _ => return ApiError::bad_request(id).into_response(),
    };
    let Json(request) = match request {
        Ok(request) => request,
        Err(_) => return ApiError::bad_request(id).into_response(),
    };
    if !valid_username(&request.username) || !(14..=72).contains(&request.password.len()) {
        return ApiError::bad_request(id).into_response();
    }
    match state
        .api
        .bootstrap(&request.username, &request.password, secret, id)
        .await
    {
        Ok(user) => json_with_correlation(
            StatusCode::CREATED,
            BootstrapResponse {
                id: user.id,
                username: user.username,
                role: role_name(user.role),
            },
            id,
        ),
        Err(error) => ApiError::from_auth(error, id).into_response(),
    }
}

async fn csrf(headers: HeaderMap) -> Response {
    let id = match correlation_id(&headers) {
        Ok(id) => id,
        Err(error) => return error.into_response(),
    };
    let secret = random_32();
    let mask = random_32();
    let masked: Vec<u8> = secret.iter().zip(mask.iter()).map(|(a, b)| a ^ b).collect();
    let mut body = mask.to_vec();
    body.extend(masked);
    let token = base64_url_no_pad(&body);
    let cookie = format!(
        "{CSRF_COOKIE}={}; Path=/; Secure; HttpOnly; SameSite=Strict",
        base64_url_no_pad(&secret)
    );
    json_with_correlation_and_cookie(
        StatusCode::OK,
        CsrfResponse {
            token,
            header_name: "X-CSRF-TOKEN",
        },
        id,
        &cookie,
    )
}

async fn login(
    State(state): State<AuthHttpState>,
    headers: HeaderMap,
    request: Result<Json<LoginRequest>, axum::extract::rejection::JsonRejection>,
) -> Response {
    let id = match correlation_id(&headers) {
        Ok(id) => id,
        Err(error) => return error.into_response(),
    };
    if let Err(error) = validate_csrf(&headers, id) {
        return error.into_response();
    }
    let Json(request) = match request {
        Ok(request) => request,
        Err(_) => return ApiError::bad_request(id).into_response(),
    };
    if !valid_username(&request.username) || !(14..=72).contains(&request.password.len()) {
        return ApiError::bad_request(id).into_response();
    }
    match state
        .api
        .login(&request.username, &request.password, id)
        .await
    {
        Ok(session) => {
            let user_agent = headers
                .get(header::USER_AGENT)
                .and_then(|v| v.to_str().ok())
                .map(|s| s.chars().take(500).collect::<String>());
            let raw_ip = extract_client_ip(&headers);
            let net_info = resolve_network_info(raw_ip.as_deref()).await;
            let client_ip = net_info
                .public_ip
                .or(raw_ip)
                .or_else(|| Some("127.0.0.1".to_owned()));
            let _ = state
                .api
                .record_session_metadata(
                    &session.refresh_token,
                    user_agent.as_deref(),
                    client_ip.as_deref(),
                )
                .await;
            session_response(session, id, state.quota_guard.as_ref()).await
        }
        Err(error) => ApiError::from_auth(error, id).into_response(),
    }
}

async fn refresh(State(state): State<AuthHttpState>, headers: HeaderMap) -> Response {
    let id = match correlation_id(&headers) {
        Ok(id) => id,
        Err(error) => return error.into_response(),
    };
    if let Err(error) = validate_csrf(&headers, id) {
        return error.into_response();
    }
    let Some(token) = cookie_value(&headers, REFRESH_COOKIE) else {
        return ApiError::invalid_authentication(id).into_response();
    };
    match state.api.refresh(&token, id).await {
        Ok(session) => session_response(session, id, state.quota_guard.as_ref()).await,
        Err(error) => ApiError::from_auth(error, id).into_response(),
    }
}

async fn logout(State(state): State<AuthHttpState>, headers: HeaderMap) -> Response {
    let id = match correlation_id(&headers) {
        Ok(id) => id,
        Err(error) => return error.into_response(),
    };
    if let Err(error) = validate_csrf(&headers, id) {
        return error.into_response();
    }
    let token = cookie_value(&headers, REFRESH_COOKIE).unwrap_or_default();
    if let Err(error) = state.api.logout(&token, id).await {
        return ApiError::from_auth(error, id).into_response();
    }
    let mut response = StatusCode::NO_CONTENT.into_response();
    set_header(&mut response, CORRELATION_HEADER, &id.to_string());
    set_header(
        &mut response,
        header::SET_COOKIE.as_str(),
        &refresh_cookie("", 0),
    );
    response
}

async fn current_user(
    State(state): State<AuthHttpState>,
    headers: HeaderMap,
    axum::Extension(user): axum::Extension<AuthenticatedUser>,
) -> Response {
    let id = match correlation_id(&headers) {
        Ok(id) => id,
        Err(error) => return error.into_response(),
    };
    let module_permissions = match state.api.get_user_module_permissions(user.id).await {
        Ok(perms) => perms,
        Err(error) => return ApiError::from_auth(error, id).into_response(),
    };
    json_with_correlation(
        StatusCode::OK,
        CurrentUserResponse {
            id: user.id,
            username: user.username,
            role: role_name(user.role),
            module_permissions,
        },
        id,
    )
}

async fn list_sessions(
    State(state): State<AuthHttpState>,
    headers: HeaderMap,
    axum::Extension(user): axum::Extension<AuthenticatedUser>,
) -> Response {
    let id = match correlation_id(&headers) {
        Ok(id) => id,
        Err(error) => return error.into_response(),
    };
    let current_token = cookie_value(&headers, REFRESH_COOKIE);
    match state
        .api
        .list_sessions(user.id, current_token.as_deref())
        .await
    {
        Ok(records) => {
            let mut items = Vec::with_capacity(records.len());
            for rec in records {
                let net_info = resolve_network_info(rec.client_ip.as_deref()).await;
                let public_ip = net_info.public_ip.or_else(|| rec.client_ip.clone());
                let location_source = net_info.location_label.as_ref().map(|_| "ip");
                items.push(ActiveSessionResponse {
                    id: rec.family_id,
                    started_at: rec.started_at,
                    last_active_at: rec.last_active_at,
                    expires_at: rec.expires_at,
                    user_agent: rec.user_agent,
                    client_ip: public_ip.clone().or(rec.client_ip),
                    public_ip,
                    isp: net_info.isp,
                    location_label: net_info.location_label,
                    location_source,
                    current: rec.is_current,
                });
            }
            json_with_correlation(StatusCode::OK, ActiveSessionListResponse { items }, id)
        }
        Err(error) => ApiError::from_auth(error, id).into_response(),
    }
}

async fn revoke_session(
    State(state): State<AuthHttpState>,
    headers: HeaderMap,
    axum::Extension(user): axum::Extension<AuthenticatedUser>,
    session_id: Result<axum::extract::Path<Uuid>, axum::extract::rejection::PathRejection>,
) -> Response {
    let id = match correlation_id(&headers) {
        Ok(id) => id,
        Err(error) => return error.into_response(),
    };
    if let Err(error) = validate_csrf(&headers, id) {
        return error.into_response();
    }
    let Ok(axum::extract::Path(session_id)) = session_id else {
        return ApiError::bad_request(id).into_response();
    };
    match state.api.revoke_session(user.id, session_id).await {
        Ok(true) => {
            let mut response = StatusCode::NO_CONTENT.into_response();
            set_header(&mut response, CORRELATION_HEADER, &id.to_string());
            response
        }
        Ok(false) => ApiError::not_found(id).into_response(),
        Err(error) => ApiError::from_auth(error, id).into_response(),
    }
}

async fn list_users(State(state): State<AuthHttpState>, headers: HeaderMap) -> Response {
    let id = match correlation_id(&headers) {
        Ok(id) => id,
        Err(error) => return error.into_response(),
    };
    match state.api.list_users().await {
        Ok(users) => {
            let items = users.into_iter().map(ManagedUserResponse::from).collect();
            json_with_correlation(StatusCode::OK, ManagedUserListResponse { items }, id)
        }
        Err(error) => ApiError::from_auth(error, id).into_response(),
    }
}

async fn create_user(
    State(state): State<AuthHttpState>,
    headers: HeaderMap,
    axum::Extension(actor): axum::Extension<AuthenticatedUser>,
    request: Result<Json<CreateUserRequest>, axum::extract::rejection::JsonRejection>,
) -> Response {
    let id = match correlation_id(&headers) {
        Ok(id) => id,
        Err(error) => return error.into_response(),
    };
    if let Err(error) = validate_csrf(&headers, id) {
        return error.into_response();
    }
    let Json(request) = match request {
        Ok(request) => request,
        Err(_) => return ApiError::bad_request(id).into_response(),
    };
    let Some(role) = parse_role(&request.role) else {
        return ApiError::bad_request(id).into_response();
    };
    if !valid_username(&request.username) || !(14..=72).contains(&request.password.len()) {
        return ApiError::bad_request(id).into_response();
    }
    match state
        .api
        .create_user(&request.username, &request.password, role, actor.id, id)
        .await
    {
        Ok(user) => {
            let response_body = ManagedUserResponse::from(user);
            let user_id = response_body.id;
            let mut response = json_with_correlation(StatusCode::CREATED, response_body, id);
            set_header(
                &mut response,
                header::LOCATION.as_str(),
                &format!("/api/v1/auth/users/{user_id}"),
            );
            response
        }
        Err(error) => ApiError::from_auth(error, id).into_response(),
    }
}

async fn deactivate_user(
    State(state): State<AuthHttpState>,
    headers: HeaderMap,
    axum::Extension(actor): axum::Extension<AuthenticatedUser>,
    user_id: Result<axum::extract::Path<Uuid>, axum::extract::rejection::PathRejection>,
) -> Response {
    let id = match correlation_id(&headers) {
        Ok(id) => id,
        Err(error) => return error.into_response(),
    };
    if let Err(error) = validate_csrf(&headers, id) {
        return error.into_response();
    }
    let axum::extract::Path(user_id) = match user_id {
        Ok(user_id) => user_id,
        Err(_) => return ApiError::bad_request(id).into_response(),
    };
    match state.api.deactivate_user(user_id, actor.id, id).await {
        Ok(user) => json_with_correlation(StatusCode::OK, ManagedUserResponse::from(user), id),
        Err(error) => ApiError::from_auth(error, id).into_response(),
    }
}

async fn update_user_role(
    State(state): State<AuthHttpState>,
    headers: HeaderMap,
    axum::Extension(actor): axum::Extension<AuthenticatedUser>,
    user_id: Result<axum::extract::Path<Uuid>, axum::extract::rejection::PathRejection>,
    request: Result<Json<UpdateUserRoleRequest>, axum::extract::rejection::JsonRejection>,
) -> Response {
    let id = match correlation_id(&headers) {
        Ok(id) => id,
        Err(error) => return error.into_response(),
    };
    if let Err(error) = validate_csrf(&headers, id) {
        return error.into_response();
    }
    let axum::extract::Path(user_id) = match user_id {
        Ok(user_id) => user_id,
        Err(_) => return ApiError::bad_request(id).into_response(),
    };
    let Json(request) = match request {
        Ok(request) => request,
        Err(_) => return ApiError::bad_request(id).into_response(),
    };
    let Some(role) = parse_role(&request.role) else {
        return ApiError::bad_request(id).into_response();
    };
    match state
        .api
        .update_user_role(user_id, role, actor.id, id)
        .await
    {
        Ok(user) => json_with_correlation(StatusCode::OK, ManagedUserResponse::from(user), id),
        Err(error) => ApiError::from_auth(error, id).into_response(),
    }
}

async fn set_user_active(
    State(state): State<AuthHttpState>,
    headers: HeaderMap,
    axum::Extension(actor): axum::Extension<AuthenticatedUser>,
    user_id: Result<axum::extract::Path<Uuid>, axum::extract::rejection::PathRejection>,
    request: Result<Json<SetUserActiveRequest>, axum::extract::rejection::JsonRejection>,
) -> Response {
    let id = match correlation_id(&headers) {
        Ok(id) => id,
        Err(error) => return error.into_response(),
    };
    if let Err(error) = validate_csrf(&headers, id) {
        return error.into_response();
    }
    let axum::extract::Path(user_id) = match user_id {
        Ok(user_id) => user_id,
        Err(_) => return ApiError::bad_request(id).into_response(),
    };
    let Json(request) = match request {
        Ok(request) => request,
        Err(_) => return ApiError::bad_request(id).into_response(),
    };
    match state
        .api
        .set_user_active(user_id, request.active, actor.id, id)
        .await
    {
        Ok(user) => json_with_correlation(StatusCode::OK, ManagedUserResponse::from(user), id),
        Err(error) => ApiError::from_auth(error, id).into_response(),
    }
}

async fn update_user_permissions(
    State(state): State<AuthHttpState>,
    headers: HeaderMap,
    axum::Extension(actor): axum::Extension<AuthenticatedUser>,
    user_id: Result<axum::extract::Path<Uuid>, axum::extract::rejection::PathRejection>,
    request: Result<Json<UpdateUserPermissionsRequest>, axum::extract::rejection::JsonRejection>,
) -> Response {
    let id = match correlation_id(&headers) {
        Ok(id) => id,
        Err(error) => return error.into_response(),
    };
    if let Err(error) = validate_csrf(&headers, id) {
        return error.into_response();
    }
    let axum::extract::Path(user_id) = match user_id {
        Ok(user_id) => user_id,
        Err(_) => return ApiError::bad_request(id).into_response(),
    };
    let Json(request) = match request {
        Ok(request) => request,
        Err(_) => return ApiError::bad_request(id).into_response(),
    };
    match state
        .api
        .update_user_permissions(user_id, request.module_permissions, &actor, id)
        .await
    {
        Ok(user) => json_with_correlation(StatusCode::OK, ManagedUserResponse::from(user), id),
        Err(error) => ApiError::from_auth(error, id).into_response(),
    }
}

async fn list_role_permissions(State(state): State<AuthHttpState>, headers: HeaderMap) -> Response {
    let id = match correlation_id(&headers) {
        Ok(id) => id,
        Err(error) => return error.into_response(),
    };
    match state.api.list_role_permissions().await {
        Ok(roles) => {
            let items = roles
                .into_iter()
                .map(RolePermissionsResponse::from)
                .collect();
            json_with_correlation(StatusCode::OK, RolePermissionsListResponse { items }, id)
        }
        Err(error) => ApiError::from_auth(error, id).into_response(),
    }
}

async fn update_role_permissions(
    State(state): State<AuthHttpState>,
    headers: HeaderMap,
    axum::Extension(actor): axum::Extension<AuthenticatedUser>,
    role: Result<axum::extract::Path<String>, axum::extract::rejection::PathRejection>,
    request: Result<Json<UpdateUserPermissionsRequest>, axum::extract::rejection::JsonRejection>,
) -> Response {
    let id = match correlation_id(&headers) {
        Ok(id) => id,
        Err(error) => return error.into_response(),
    };
    if let Err(error) = validate_csrf(&headers, id) {
        return error.into_response();
    }
    let axum::extract::Path(raw_role) = match role {
        Ok(role) => role,
        Err(_) => return ApiError::bad_request(id).into_response(),
    };
    let Some(role) = parse_role(&raw_role.to_ascii_uppercase()) else {
        return ApiError::bad_request(id).into_response();
    };
    let Json(request) = match request {
        Ok(request) => request,
        Err(_) => return ApiError::bad_request(id).into_response(),
    };
    match state
        .api
        .update_role_permissions(role, request.module_permissions, &actor, id)
        .await
    {
        Ok(updated) => {
            json_with_correlation(StatusCode::OK, RolePermissionsResponse::from(updated), id)
        }
        Err(error) => ApiError::from_auth(error, id).into_response(),
    }
}

pub async fn require_authenticated(
    State(state): State<AuthHttpState>,
    mut request: Request<Body>,
    next: Next,
) -> Response {
    let correlation_id = correlation_from_request(&request);
    let token = request
        .headers()
        .get(header::AUTHORIZATION)
        .and_then(|value| value.to_str().ok())
        .and_then(|value| value.strip_prefix("Bearer "));
    match token {
        Some(token) => match active_user(&state, token).await {
            Ok(user) => {
                request.extensions_mut().insert(user);
                next.run(request).await
            }
            Err(error) => ApiError::from_auth_middleware(error, correlation_id).into_response(),
        },
        None => ApiError::authentication_required(correlation_id).into_response(),
    }
}

pub async fn require_admin(
    State(state): State<AuthHttpState>,
    mut request: Request<Body>,
    next: Next,
) -> Response {
    let correlation_id = correlation_from_request(&request);
    let token = request
        .headers()
        .get(header::AUTHORIZATION)
        .and_then(|value| value.to_str().ok())
        .and_then(|value| value.strip_prefix("Bearer "));
    match token {
        Some(token) => match active_user(&state, token).await {
            Ok(user) if user.role.is_admin_or_dev() => {
                request.extensions_mut().insert(user);
                next.run(request).await
            }
            Ok(_) => ApiError::forbidden(correlation_id).into_response(),
            Err(error) => ApiError::from_auth_middleware(error, correlation_id).into_response(),
        },
        None => ApiError::authentication_required(correlation_id).into_response(),
    }
}

pub async fn require_developer(
    State(state): State<AuthHttpState>,
    mut request: Request<Body>,
    next: Next,
) -> Response {
    let correlation_id = correlation_from_request(&request);
    let token = request
        .headers()
        .get(header::AUTHORIZATION)
        .and_then(|value| value.to_str().ok())
        .and_then(|value| value.strip_prefix("Bearer "));
    match token {
        Some(token) => match active_user(&state, token).await {
            Ok(user) if user.role.is_developer() => {
                request.extensions_mut().insert(user);
                next.run(request).await
            }
            Ok(_) => ApiError::forbidden(correlation_id).into_response(),
            Err(error) => ApiError::from_auth_middleware(error, correlation_id).into_response(),
        },
        None => ApiError::authentication_required(correlation_id).into_response(),
    }
}

async fn active_user(state: &AuthHttpState, token: &str) -> Result<AuthenticatedUser, AuthError> {
    let user = state.verifier.verify(token)?;
    if !state.api.is_user_active(user.id).await? {
        return Err(AuthError::InvalidCredentials);
    }
    Ok(user)
}

async fn route_not_found() -> Response {
    ApiError::not_found(Uuid::new_v4()).into_response()
}

/// Reusable route middleware for state-changing browser requests across features.
pub async fn require_csrf(request: Request<Body>, next: Next) -> Response {
    let method = request.method();
    let path = request.uri().path();
    if matches!(
        *method,
        axum::http::Method::GET
            | axum::http::Method::HEAD
            | axum::http::Method::OPTIONS
            | axum::http::Method::TRACE
    ) || (method == axum::http::Method::POST && path == "/api/v1/auth/bootstrap")
        || (method == axum::http::Method::POST && path.starts_with("/api/v1/training/colab/"))
        || (method == axum::http::Method::POST && path == "/api/v1/billing/webhooks/paypal")
        || path.starts_with("/api/v1/setup/")
    {
        return next.run(request).await;
    }
    let id = correlation_from_request(&request);
    if let Err(error) = validate_csrf(request.headers(), id) {
        return error.into_response();
    }
    next.run(request).await
}

pub fn csrf_is_valid(headers: &HeaderMap) -> bool {
    validate_csrf(headers, Uuid::nil()).is_ok()
}

async fn session_response(
    session: AuthSession,
    id: Uuid,
    quota_guard: Option<&Arc<crate::features::workspaces::QuotaGuard>>,
) -> Response {
    let access = match quota_guard {
        Some(guard) => guard.resolve_user_access(session.user.id).await.ok(),
        None => None,
    };
    let response = AccessTokenResponse {
        access_token: session.access_token.value,
        token_type: "Bearer",
        expires_in_seconds: 900,
        user_id: session.user.id,
        username: session.user.username,
        role: role_name(session.user.role),
        module_permissions: session.user.module_permissions,
        workspace_id: access.as_ref().and_then(|item| item.workspace_id),
        workspace_name: access.as_ref().and_then(|item| item.workspace_name.clone()),
        workspace_slug: access.as_ref().and_then(|item| item.workspace_slug.clone()),
        onboarding_status: access.as_ref().map(|item| item.onboarding_status),
        plan_tier: access.as_ref().map(|item| item.plan_tier),
    };
    json_with_correlation_and_cookie(
        StatusCode::OK,
        response,
        id,
        &refresh_cookie(&session.refresh_token, REFRESH_MAX_AGE_SECONDS),
    )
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

fn chrono_rfc3339(unix_ms: u64) -> String {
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

fn role_name(role: AioPsRole) -> &'static str {
    match role {
        AioPsRole::Admin => "ADMIN",
        AioPsRole::Desarrollador => "DESARROLLADOR",
        AioPsRole::Operador => "OPERADOR",
    }
}

fn parse_role(value: &str) -> Option<AioPsRole> {
    match value {
        "ADMIN" => Some(AioPsRole::Admin),
        "DESARROLLADOR" => Some(AioPsRole::Desarrollador),
        "OPERADOR" => Some(AioPsRole::Operador),
        _ => None,
    }
}

fn valid_username(username: &str) -> bool {
    (3..=64).contains(&username.len())
        && username.bytes().enumerate().all(|(index, byte)| {
            byte.is_ascii_alphanumeric() || (index > 0 && b"._-".contains(&byte))
        })
}

fn validate_csrf(headers: &HeaderMap, id: Uuid) -> Result<(), ApiError> {
    let Some(header_token) = headers
        .get(CSRF_HEADER)
        .and_then(|value| value.to_str().ok())
    else {
        return Err(ApiError::forbidden(id));
    };
    let Some(cookie) = cookie_value(headers, CSRF_COOKIE) else {
        return Err(ApiError::forbidden(id));
    };
    let (Some(masked), Some(secret)) =
        (base64_url_decode(header_token), base64_url_decode(&cookie))
    else {
        return Err(ApiError::forbidden(id));
    };
    if masked.len() != 64 || secret.len() != 32 {
        return Err(ApiError::forbidden(id));
    }
    let (mask, masked_secret) = masked.split_at(32);
    let decoded: Vec<u8> = mask
        .iter()
        .zip(masked_secret.iter())
        .map(|(a, b)| a ^ b)
        .collect();
    if constant_time_eq(&decoded, &secret) {
        Ok(())
    } else {
        Err(ApiError::forbidden(id))
    }
}

fn cookie_value(headers: &HeaderMap, name: &str) -> Option<String> {
    headers
        .get_all(header::COOKIE)
        .iter()
        .filter_map(|value| value.to_str().ok())
        .flat_map(|value| value.split(';'))
        .filter_map(|cookie| cookie.trim().split_once('='))
        .find_map(|(cookie_name, value)| (cookie_name == name).then(|| value.to_owned()))
}

fn refresh_cookie(value: &str, max_age: u64) -> String {
    format!(
        "{REFRESH_COOKIE}={value}; Path={REFRESH_PATH}; Max-Age={max_age}; HttpOnly; Secure; SameSite=Strict"
    )
}

fn json_with_correlation<T: Serialize>(status: StatusCode, body: T, id: Uuid) -> Response {
    let mut response = (status, Json(body)).into_response();
    set_header(&mut response, CORRELATION_HEADER, &id.to_string());
    response
}

fn json_with_correlation_and_cookie<T: Serialize>(
    status: StatusCode,
    body: T,
    id: Uuid,
    cookie: &str,
) -> Response {
    let mut response = json_with_correlation(status, body, id);
    set_header(&mut response, header::SET_COOKIE.as_str(), cookie);
    response
}

fn set_header(response: &mut Response, name: &str, value: &str) {
    if let (Ok(name), Ok(value)) = (
        HeaderName::from_bytes(name.as_bytes()),
        HeaderValue::try_from(value),
    ) {
        response.headers_mut().append(name, value);
    }
}

fn correlation_from_request(request: &Request<Body>) -> Uuid {
    request
        .headers()
        .get(CORRELATION_HEADER)
        .and_then(|value| value.to_str().ok())
        .and_then(|value| Uuid::parse_str(value).ok())
        .unwrap_or_else(Uuid::new_v4)
}

#[derive(Clone, Copy)]
struct ApiError {
    status: StatusCode,
    code: &'static str,
    title: &'static str,
    detail: &'static str,
    correlation_id: Uuid,
}

impl ApiError {
    fn bad_request(correlation_id: Uuid) -> Self {
        Self::new(
            StatusCode::BAD_REQUEST,
            "INVALID_REQUEST",
            "Invalid request",
            "The request does not satisfy the required input constraints.",
            correlation_id,
        )
    }

    fn authentication_required(correlation_id: Uuid) -> Self {
        Self::new(
            StatusCode::UNAUTHORIZED,
            "AUTHENTICATION_REQUIRED",
            "Authentication required",
            "A valid access token is required.",
            correlation_id,
        )
    }

    fn invalid_authentication(correlation_id: Uuid) -> Self {
        Self::new(
            StatusCode::UNAUTHORIZED,
            "INVALID_AUTHENTICATION",
            "Authentication failed",
            "The supplied credentials or refresh token are invalid.",
            correlation_id,
        )
    }

    fn forbidden(correlation_id: Uuid) -> Self {
        Self::new(
            StatusCode::FORBIDDEN,
            "ACCESS_DENIED",
            "Access denied",
            "The actor is not allowed to perform this operation.",
            correlation_id,
        )
    }

    fn not_found(correlation_id: Uuid) -> Self {
        Self::new(
            StatusCode::NOT_FOUND,
            "NOT_FOUND",
            "Not found",
            "The requested resource was not found.",
            correlation_id,
        )
    }

    fn from_auth(error: AuthError, correlation_id: Uuid) -> Self {
        match error {
            AuthError::BootstrapRejected => Self::new(
                StatusCode::FORBIDDEN,
                "BOOTSTRAP_REJECTED",
                "Bootstrap rejected",
                "The bootstrap authorization was rejected.",
                correlation_id,
            ),
            AuthError::InvalidCredentials | AuthError::InvalidRefreshToken => {
                Self::invalid_authentication(correlation_id)
            }
            AuthError::BootstrapAlreadyUsed => Self::new(
                StatusCode::CONFLICT,
                "BOOTSTRAP_ALREADY_USED",
                "Bootstrap already used",
                "The initial administrator has already been created.",
                correlation_id,
            ),
            AuthError::UserAlreadyExists => Self::new(
                StatusCode::CONFLICT,
                "USERNAME_ALREADY_EXISTS",
                "Username already exists",
                "A user with the supplied username already exists.",
                correlation_id,
            ),
            AuthError::LastActiveAdministrator => Self::new(
                StatusCode::CONFLICT,
                "LAST_ADMINISTRATOR_PROTECTED",
                "Last administrator is protected",
                "The last active administrator cannot be deactivated.",
                correlation_id,
            ),
            AuthError::LastActiveDeveloper => Self::new(
                StatusCode::CONFLICT,
                "LAST_DEVELOPER_PROTECTED",
                "Last developer is protected",
                "The last active developer cannot be demoted or deactivated.",
                correlation_id,
            ),
            AuthError::CannotDeactivateSelf => Self::new(
                StatusCode::CONFLICT,
                "CANNOT_DEACTIVATE_SELF",
                "Cannot deactivate own account",
                "You cannot deactivate your own active account.",
                correlation_id,
            ),
            AuthError::CannotRemoveOwnManagement => Self::new(
                StatusCode::CONFLICT,
                "CANNOT_REMOVE_OWN_MANAGEMENT",
                "Cannot remove own management permission",
                "You cannot remove the management module from your own account.",
                correlation_id,
            ),
            AuthError::CannotModifyDeveloperRole => Self::new(
                StatusCode::CONFLICT,
                "CANNOT_MODIFY_DEVELOPER_ROLE",
                "Developer role is protected",
                "The developer role always retains full platform access.",
                correlation_id,
            ),
            AuthError::InvalidModulePermissions => Self::new(
                StatusCode::BAD_REQUEST,
                "INVALID_MODULE_PERMISSIONS",
                "Invalid module permissions",
                "One or more module keys are invalid.",
                correlation_id,
            ),
            AuthError::InvalidPassword | AuthError::InvalidUsername => {
                Self::bad_request(correlation_id)
            }
            AuthError::BootstrapUnavailable => Self::new(
                StatusCode::SERVICE_UNAVAILABLE,
                "BOOTSTRAP_UNAVAILABLE",
                "Bootstrap unavailable",
                "Bootstrap authorization is not configured.",
                correlation_id,
            ),
            AuthError::UserNotFound => Self::new(
                StatusCode::NOT_FOUND,
                "USER_NOT_FOUND",
                "User not found",
                "The requested user does not exist.",
                correlation_id,
            ),
            AuthError::Storage => Self::new(
                StatusCode::SERVICE_UNAVAILABLE,
                "SERVICE_UNAVAILABLE",
                "Service unavailable",
                "The request could not be completed.",
                correlation_id,
            ),
            AuthError::Token => Self::new(
                StatusCode::INTERNAL_SERVER_ERROR,
                "INTERNAL_ERROR",
                "Internal server error",
                "The request could not be completed.",
                correlation_id,
            ),
        }
    }

    fn from_auth_middleware(error: AuthError, correlation_id: Uuid) -> Self {
        if error == AuthError::Storage {
            Self::from_auth(error, correlation_id)
        } else {
            Self::authentication_required(correlation_id)
        }
    }

    fn new(
        status: StatusCode,
        code: &'static str,
        title: &'static str,
        detail: &'static str,
        correlation_id: Uuid,
    ) -> Self {
        Self {
            status,
            code,
            title,
            detail,
            correlation_id,
        }
    }
}

impl IntoResponse for ApiError {
    fn into_response(self) -> Response {
        let status = self.status;
        let body = ApiProblem {
            problem_type: "about:blank",
            title: self.title,
            status: status.as_u16(),
            code: self.code,
            detail: self.detail,
            instance: AUTH_PATH.to_owned(),
            correlation_id: self.correlation_id,
        };
        let mut response = (
            status,
            [(header::CONTENT_TYPE, "application/problem+json")],
            Json(body),
        )
            .into_response();
        set_header(
            &mut response,
            CORRELATION_HEADER,
            &self.correlation_id.to_string(),
        );
        response
    }
}

fn random_32() -> [u8; 32] {
    let mut bytes = [0_u8; 32];
    bytes[..16].copy_from_slice(Uuid::new_v4().as_bytes());
    bytes[16..].copy_from_slice(Uuid::new_v4().as_bytes());
    bytes
}

fn constant_time_eq(left: &[u8], right: &[u8]) -> bool {
    let mut diff = left.len() ^ right.len();
    for index in 0..left.len().max(right.len()) {
        diff |= usize::from(
            left.get(index).copied().unwrap_or(0) ^ right.get(index).copied().unwrap_or(0),
        );
    }
    diff == 0
}

fn base64_url_no_pad(bytes: &[u8]) -> String {
    const TABLE: &[u8; 64] = b"ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-_";
    let mut result = String::with_capacity((bytes.len() * 4).div_ceil(3));
    for chunk in bytes.chunks(3) {
        let value = (u32::from(chunk[0]) << 16)
            | (u32::from(*chunk.get(1).unwrap_or(&0)) << 8)
            | u32::from(*chunk.get(2).unwrap_or(&0));
        result.push(TABLE[((value >> 18) & 63) as usize] as char);
        result.push(TABLE[((value >> 12) & 63) as usize] as char);
        if chunk.len() > 1 {
            result.push(TABLE[((value >> 6) & 63) as usize] as char);
        }
        if chunk.len() > 2 {
            result.push(TABLE[(value & 63) as usize] as char);
        }
    }
    result
}

fn base64_url_decode(value: &str) -> Option<Vec<u8>> {
    fn decode_byte(value: u8) -> Option<u8> {
        match value {
            b'A'..=b'Z' => Some(value - b'A'),
            b'a'..=b'z' => Some(value - b'a' + 26),
            b'0'..=b'9' => Some(value - b'0' + 52),
            b'-' => Some(62),
            b'_' => Some(63),
            _ => None,
        }
    }
    if value.len() % 4 == 1 {
        return None;
    }
    let mut result = Vec::with_capacity(value.len() * 3 / 4);
    let mut bits = 0_u32;
    let mut count = 0_u8;
    for byte in value.bytes() {
        bits = (bits << 6) | u32::from(decode_byte(byte)?);
        count += 6;
        if count >= 8 {
            count -= 8;
            result.push((bits >> count) as u8);
        }
    }
    Some(result)
}
