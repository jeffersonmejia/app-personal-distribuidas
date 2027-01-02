mod adapter;
mod errors;
mod helpers;
mod middleware;
mod network;
mod session;
mod token_verifier;
mod types;
mod users;

use std::sync::Arc;

use axum::{
    Router, middleware as axum_middleware,
    response::{IntoResponse, Response},
    routing::{delete, get, patch, post},
};
use uuid::Uuid;

pub use adapter::{AuthApplicationDependencies, AuthApplicationHttpAdapter, AuthHttpApi};
pub use middleware::{
    csrf_is_valid, require_admin, require_authenticated, require_csrf, require_developer,
};
pub use token_verifier::{AccessTokenVerifier, Hs256TokenVerifier};

use errors::ApiError;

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
        .route("/bootstrap", post(session::bootstrap))
        .route("/csrf", get(session::csrf))
        .route("/login", post(session::login))
        .route("/refresh", post(session::refresh))
        .route("/logout", post(session::logout))
        .route(
            "/me",
            get(session::current_user).route_layer(axum_middleware::from_fn_with_state(
                state.clone(),
                require_authenticated,
            )),
        )
        .route(
            "/sessions",
            get(session::list_sessions).route_layer(axum_middleware::from_fn_with_state(
                state.clone(),
                require_authenticated,
            )),
        )
        .route(
            "/sessions/{session_id}",
            delete(session::revoke_session).route_layer(axum_middleware::from_fn_with_state(
                state.clone(),
                require_authenticated,
            )),
        )
        .route(
            "/users",
            get(users::list_users)
                .route_layer(axum_middleware::from_fn_with_state(
                    state.clone(),
                    require_developer,
                ))
                .merge(
                    post(users::create_user).route_layer(axum_middleware::from_fn_with_state(
                        state.clone(),
                        require_developer,
                    )),
                ),
        )
        .route(
            "/users/{user_id}",
            delete(users::deactivate_user).route_layer(axum_middleware::from_fn_with_state(
                state.clone(),
                require_developer,
            )),
        )
        .route(
            "/users/{user_id}/role",
            patch(users::update_user_role).route_layer(axum_middleware::from_fn_with_state(
                state.clone(),
                require_developer,
            )),
        )
        .route(
            "/users/{user_id}/active",
            patch(users::set_user_active).route_layer(axum_middleware::from_fn_with_state(
                state.clone(),
                require_developer,
            )),
        )
        .route(
            "/users/{user_id}/permissions",
            patch(users::update_user_permissions).route_layer(axum_middleware::from_fn_with_state(
                state.clone(),
                require_developer,
            )),
        )
        .route(
            "/roles/permissions",
            get(users::list_role_permissions).route_layer(axum_middleware::from_fn_with_state(
                state.clone(),
                require_developer,
            )),
        )
        .route(
            "/roles/{role}/permissions",
            patch(users::update_role_permissions).route_layer(axum_middleware::from_fn_with_state(
                state.clone(),
                require_developer,
            )),
        )
        .with_state(state)
        .fallback(route_not_found)
}

async fn route_not_found() -> Response {
    ApiError::not_found(Uuid::new_v4()).into_response()
}
