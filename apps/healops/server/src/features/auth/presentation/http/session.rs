use std::sync::Arc;

use axum::{
    Json,
    extract::State,
    http::{HeaderMap, StatusCode, header},
    response::{IntoResponse, Response},
};
use uuid::Uuid;

use crate::features::auth::domain::{AuthSession, AuthenticatedUser};

use super::{
    AuthHttpState,
    errors::ApiError,
    helpers::{
        CORRELATION_HEADER, CSRF_COOKIE, REFRESH_COOKIE, REFRESH_MAX_AGE_SECONDS,
        base64_url_no_pad, cookie_value, correlation_id, json_with_correlation,
        json_with_correlation_and_cookie, random_32, refresh_cookie, set_header, validate_csrf,
    },
    network::{extract_client_ip, resolve_network_info},
    types::{
        AccessTokenResponse, ActiveSessionListResponse, ActiveSessionResponse, BootstrapRequest,
        BootstrapResponse, CsrfResponse, CurrentUserResponse, LoginRequest, role_name,
        valid_username,
    },
};

pub(super) async fn bootstrap(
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

pub(super) async fn csrf(headers: HeaderMap) -> Response {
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

pub(super) async fn login(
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

pub(super) async fn refresh(State(state): State<AuthHttpState>, headers: HeaderMap) -> Response {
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

pub(super) async fn logout(State(state): State<AuthHttpState>, headers: HeaderMap) -> Response {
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

pub(super) async fn current_user(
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

pub(super) async fn list_sessions(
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

pub(super) async fn revoke_session(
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
