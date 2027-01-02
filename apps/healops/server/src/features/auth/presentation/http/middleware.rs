use axum::{
    body::Body,
    extract::{Request, State},
    http::{HeaderMap, header},
    middleware::Next,
    response::{IntoResponse, Response},
};
use uuid::Uuid;

use crate::features::auth::domain::{AuthError, AuthenticatedUser};

use super::{
    AuthHttpState,
    errors::ApiError,
    helpers::{correlation_from_request, validate_csrf},
};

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
