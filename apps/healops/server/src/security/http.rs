use std::{collections::HashMap, sync::Arc};

use axum::{
    Json, Router,
    body::Body,
    extract::{Path, Query, Request, State},
    http::{HeaderMap, StatusCode, header},
    middleware::{self, Next},
    response::{IntoResponse, Redirect, Response},
    routing::{get, post, put},
};
use serde::{Deserialize, Serialize};
use uuid::Uuid;

use crate::features::auth::domain::OnboardingStatus;

use super::{
    SecurityError, SecurityService,
    session::apply_session_cookies,
    setup::{self, build_setup_status, run_section_test},
};

pub fn oauth_router(state: Arc<SecurityService>) -> Router {
    Router::new()
        .route("/providers", get(list_providers))
        .route("/{provider}/start", get(start_oauth))
        .route("/{provider}/callback", get(oauth_callback))
        .with_state(state)
}

pub fn setup_router(state: Arc<SecurityService>) -> Router {
    Router::new()
        .route("/status", get(setup_status))
        .route("/secrets", put(update_setup_secrets))
        .route("/test/{section}", post(test_setup_section))
        .route_layer(middleware::from_fn(require_config_mode_guard))
        .with_state(state)
}

async fn require_config_mode_guard(request: Request<Body>, next: Next) -> Response {
    if !setup::is_config_mode_enabled() {
        return StatusCode::NOT_FOUND.into_response();
    }
    next.run(request).await
}

#[derive(Serialize)]
struct ProvidersResponse {
    providers: Vec<super::ProviderSummary>,
}

async fn list_providers(State(state): State<Arc<SecurityService>>) -> Response {
    Json(ProvidersResponse {
        providers: state.list_providers(),
    })
    .into_response()
}

#[derive(Deserialize)]
struct OAuthStartQuery {
    mode: Option<String>,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
struct OAuthStartJsonResponse {
    authorization_url: String,
}

async fn start_oauth(
    State(state): State<Arc<SecurityService>>,
    Path(provider): Path<String>,
    Query(query): Query<OAuthStartQuery>,
) -> Response {
    match state.start_oauth(&provider) {
        Ok(url) => {
            if query
                .mode
                .as_deref()
                .is_some_and(|m| m.eq_ignore_ascii_case("json"))
            {
                Json(OAuthStartJsonResponse {
                    authorization_url: url,
                })
                .into_response()
            } else {
                Redirect::temporary(&url).into_response()
            }
        }
        Err(err) => security_error_response(err),
    }
}

#[derive(Deserialize)]
struct OAuthCallbackQuery {
    code: Option<String>,
    state: Option<String>,
    error: Option<String>,
}

async fn oauth_callback(
    State(service): State<Arc<SecurityService>>,
    Path(provider): Path<String>,
    headers: HeaderMap,
    Query(query): Query<OAuthCallbackQuery>,
) -> Response {
    if let Some(oauth_err) = query.error {
        let base = service.frontend_base_url();
        let target = format!(
            "{base}/login?oauth_error={}",
            super::percent_encode(&oauth_err)
        );
        return Redirect::temporary(&target).into_response();
    }

    let Some(code) = query.code.as_deref().filter(|c| !c.trim().is_empty()) else {
        return security_error_response(SecurityError::InvalidCode);
    };
    let Some(oauth_state) = query.state.as_deref().filter(|s| !s.trim().is_empty()) else {
        return security_error_response(SecurityError::InvalidState);
    };

    let correlation_id = Uuid::new_v4();
    let user_agent = headers
        .get(header::USER_AGENT)
        .and_then(|v| v.to_str().ok())
        .map(|s| s.chars().take(500).collect::<String>());
    let client_ip = headers
        .get("x-forwarded-for")
        .and_then(|v| v.to_str().ok())
        .and_then(|v| v.split(',').next())
        .map(|s| s.trim().to_owned());

    match service
        .complete_oauth_callback(
            &provider,
            code,
            oauth_state,
            correlation_id,
            user_agent.as_deref(),
            client_ip.as_deref(),
        )
        .await
    {
        Ok(outcome) => {
            let route = match outcome.onboarding_status {
                OnboardingStatus::PendingWorkspace => "/onboarding/workspace",
                OnboardingStatus::PendingPlan => "/onboarding/plan",
                OnboardingStatus::Active => "/",
            };
            let base = service.frontend_base_url();
            let redirect_target = format!("{base}{route}");
            let mut response = Redirect::temporary(&redirect_target).into_response();
            apply_session_cookies(&mut response, &outcome.issued_session);
            response
        }
        Err(err) => security_error_response(err),
    }
}

async fn setup_status(State(state): State<Arc<SecurityService>>) -> Response {
    Json(build_setup_status(&state.secrets)).into_response()
}

#[derive(Deserialize)]
struct UpdateSetupSecretsRequest {
    secrets: HashMap<String, String>,
}

#[derive(Serialize)]
struct UpdateSetupSecretsResponse {
    updated: usize,
    status: setup::SetupStatusResponse,
}

async fn update_setup_secrets(
    State(state): State<Arc<SecurityService>>,
    payload: Result<Json<UpdateSetupSecretsRequest>, axum::extract::rejection::JsonRejection>,
) -> Response {
    let Json(req) = match payload {
        Ok(p) => p,
        Err(_) => {
            return (
                StatusCode::BAD_REQUEST,
                Json(serde_json::json!({ "error": "Invalid JSON body" })),
            )
                .into_response();
        }
    };
    if req.secrets.is_empty() {
        return (
            StatusCode::BAD_REQUEST,
            Json(serde_json::json!({ "error": "secrets map cannot be empty" })),
        )
            .into_response();
    }
    let count = req.secrets.len();
    match state.secrets.upsert_secrets(req.secrets, None).await {
        Ok(_) => Json(UpdateSetupSecretsResponse {
            updated: count,
            status: build_setup_status(&state.secrets),
        })
        .into_response(),
        Err(err) => security_error_response(err),
    }
}

async fn test_setup_section(
    State(state): State<Arc<SecurityService>>,
    Path(section): Path<String>,
) -> Response {
    if !setup::SETUP_SECTIONS
        .iter()
        .any(|s| s.eq_ignore_ascii_case(&section))
    {
        return (
            StatusCode::BAD_REQUEST,
            Json(serde_json::json!({ "error": format!("Unknown section '{section}'") })),
        )
            .into_response();
    }
    let result = run_section_test(&section, &state.secrets, &state.http_client).await;
    Json(result).into_response()
}

fn security_error_response(err: SecurityError) -> Response {
    let status = match &err {
        SecurityError::ProviderNotFound(_) => StatusCode::NOT_FOUND,
        SecurityError::ProviderNotConfigured(_) => StatusCode::SERVICE_UNAVAILABLE,
        SecurityError::InvalidState
        | SecurityError::InvalidCode
        | SecurityError::InvalidInput(_) => StatusCode::BAD_REQUEST,
        SecurityError::EmailNotVerified | SecurityError::IdTokenValidationFailed(_) => {
            StatusCode::FORBIDDEN
        }
        SecurityError::TokenExchangeFailed(_) | SecurityError::ProfileFetchFailed(_) => {
            StatusCode::BAD_GATEWAY
        }
        SecurityError::SecretStore(_)
        | SecurityError::Session(_)
        | SecurityError::Database(_)
        | SecurityError::HttpClient(_) => StatusCode::INTERNAL_SERVER_ERROR,
    };
    (
        status,
        Json(serde_json::json!({
            "error": err.to_string(),
        })),
    )
        .into_response()
}
