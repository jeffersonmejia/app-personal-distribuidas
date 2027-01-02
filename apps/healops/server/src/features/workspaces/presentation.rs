use std::sync::Arc;

use axum::{
    Extension, Json, Router,
    extract::{State, rejection::JsonRejection},
    http::{HeaderMap, HeaderName, HeaderValue, StatusCode, header},
    response::{IntoResponse, Response},
    routing::{get, post},
};
use deadpool_postgres::Pool;
use serde::Serialize;
use uuid::Uuid;

use crate::features::{
    auth::domain::AuthenticatedUser,
    workspaces::{
        domain::{CreateWorkspaceRequest, WorkspaceError},
        postgres::PostgresWorkspaceRepository,
        quota::QuotaGuard,
    },
};

const CORRELATION_HEADER: &str = "x-correlation-id";

#[derive(Clone)]
pub struct WorkspacesHttpState {
    repository: Arc<PostgresWorkspaceRepository>,
    quota_guard: Arc<QuotaGuard>,
}

impl WorkspacesHttpState {
    pub fn new(pool: Pool) -> Self {
        Self {
            repository: Arc::new(PostgresWorkspaceRepository::new(pool.clone())),
            quota_guard: Arc::new(QuotaGuard::new(pool)),
        }
    }

    pub fn from_parts(
        repository: Arc<PostgresWorkspaceRepository>,
        quota_guard: Arc<QuotaGuard>,
    ) -> Self {
        Self {
            repository,
            quota_guard,
        }
    }

    pub fn quota_guard(&self) -> &Arc<QuotaGuard> {
        &self.quota_guard
    }
}

pub fn router(state: WorkspacesHttpState) -> Router {
    Router::new()
        .route("/api/v1/onboarding/state", get(get_onboarding_state))
        .route(
            "/api/v1/onboarding/workspace",
            post(create_onboarding_workspace),
        )
        .route(
            "/api/v1/onboarding/select-free-plan",
            post(select_free_plan),
        )
        .route("/api/v1/workspaces/quotas", get(get_workspace_quotas))
        .with_state(state)
}

async fn get_onboarding_state(
    State(state): State<WorkspacesHttpState>,
    Extension(user): Extension<AuthenticatedUser>,
    headers: HeaderMap,
) -> Result<Response, ApiError> {
    let correlation_id = correlation_id(&headers);
    let onboarding = state
        .repository
        .get_onboarding_state(user.id)
        .await
        .map_err(|err| ApiError::from_workspace(err, "/api/v1/onboarding/state", correlation_id))?;

    Ok(json_response(StatusCode::OK, onboarding, correlation_id))
}

async fn create_onboarding_workspace(
    State(state): State<WorkspacesHttpState>,
    Extension(user): Extension<AuthenticatedUser>,
    headers: HeaderMap,
    body: Result<Json<CreateWorkspaceRequest>, JsonRejection>,
) -> Result<Response, ApiError> {
    let correlation_id = correlation_id(&headers);
    let Json(request) = body.map_err(|_| {
        ApiError::new(
            StatusCode::BAD_REQUEST,
            "INVALID_REQUEST",
            "Invalid request",
            "Request body must contain workspace name and legal acceptance flag.".to_owned(),
            "/api/v1/onboarding/workspace",
            correlation_id,
        )
    })?;

    let onboarding = state
        .repository
        .create_onboarding_workspace(user.id, &request.name, request.accept_legal)
        .await
        .map_err(|err| {
            ApiError::from_workspace(err, "/api/v1/onboarding/workspace", correlation_id)
        })?;

    Ok(json_response(
        StatusCode::CREATED,
        onboarding,
        correlation_id,
    ))
}

async fn select_free_plan(
    State(state): State<WorkspacesHttpState>,
    Extension(user): Extension<AuthenticatedUser>,
    headers: HeaderMap,
) -> Result<Response, ApiError> {
    let correlation_id = correlation_id(&headers);
    let onboarding = state
        .repository
        .select_free_plan(user.id)
        .await
        .map_err(|err| {
            ApiError::from_workspace(err, "/api/v1/onboarding/select-free-plan", correlation_id)
        })?;

    Ok(json_response(StatusCode::OK, onboarding, correlation_id))
}

async fn get_workspace_quotas(
    State(state): State<WorkspacesHttpState>,
    Extension(user): Extension<AuthenticatedUser>,
    headers: HeaderMap,
) -> Result<Response, ApiError> {
    let correlation_id = correlation_id(&headers);
    let summary = state
        .quota_guard
        .get_user_quota_summary(user.id)
        .await
        .map_err(|err| {
            ApiError::from_workspace(err, "/api/v1/workspaces/quotas", correlation_id)
        })?;

    Ok(json_response(StatusCode::OK, summary, correlation_id))
}

fn correlation_id(headers: &HeaderMap) -> Uuid {
    headers
        .get(CORRELATION_HEADER)
        .and_then(|value| value.to_str().ok())
        .and_then(|value| Uuid::parse_str(value).ok())
        .filter(|id| !id.is_nil())
        .unwrap_or_else(Uuid::new_v4)
}

fn json_response<T: Serialize>(status: StatusCode, body: T, correlation_id: Uuid) -> Response {
    let mut response = (status, Json(body)).into_response();
    if let (Ok(name), Ok(value)) = (
        HeaderName::from_bytes(CORRELATION_HEADER.as_bytes()),
        HeaderValue::try_from(correlation_id.to_string()),
    ) {
        response.headers_mut().append(name, value);
    }
    response
}

#[derive(Serialize)]
struct ApiProblem {
    #[serde(rename = "type")]
    problem_type: &'static str,
    title: &'static str,
    status: u16,
    code: &'static str,
    detail: String,
    instance: &'static str,
    #[serde(rename = "correlationId")]
    correlation_id: Uuid,
}

struct ApiError {
    status: StatusCode,
    code: &'static str,
    title: &'static str,
    detail: String,
    instance: &'static str,
    correlation_id: Uuid,
}

impl ApiError {
    fn new(
        status: StatusCode,
        code: &'static str,
        title: &'static str,
        detail: String,
        instance: &'static str,
        correlation_id: Uuid,
    ) -> Self {
        Self {
            status,
            code,
            title,
            detail,
            instance,
            correlation_id,
        }
    }

    fn from_workspace(error: WorkspaceError, instance: &'static str, correlation_id: Uuid) -> Self {
        match error {
            WorkspaceError::InvalidWorkspaceName => Self::new(
                StatusCode::BAD_REQUEST,
                "INVALID_WORKSPACE_NAME",
                "Invalid workspace name",
                error.to_string(),
                instance,
                correlation_id,
            ),
            WorkspaceError::LegalNotAccepted => Self::new(
                StatusCode::BAD_REQUEST,
                "LEGAL_NOT_ACCEPTED",
                "Legal acceptance required",
                error.to_string(),
                instance,
                correlation_id,
            ),
            WorkspaceError::WorkspaceAlreadyExists => Self::new(
                StatusCode::CONFLICT,
                "WORKSPACE_ALREADY_EXISTS",
                "Workspace already exists",
                error.to_string(),
                instance,
                correlation_id,
            ),
            WorkspaceError::WorkspaceNotFound => Self::new(
                StatusCode::NOT_FOUND,
                "WORKSPACE_NOT_FOUND",
                "Workspace not found",
                error.to_string(),
                instance,
                correlation_id,
            ),
            WorkspaceError::UserNotFound => Self::new(
                StatusCode::NOT_FOUND,
                "USER_NOT_FOUND",
                "User not found",
                error.to_string(),
                instance,
                correlation_id,
            ),
            WorkspaceError::OnboardingIncomplete { .. } => Self::new(
                StatusCode::FORBIDDEN,
                "ONBOARDING_INCOMPLETE",
                "Onboarding incomplete",
                error.to_string(),
                instance,
                correlation_id,
            ),
            WorkspaceError::QuotaExceeded { .. } => Self::new(
                StatusCode::FORBIDDEN,
                "QUOTA_EXCEEDED",
                "Plan quota exceeded",
                error.to_string(),
                instance,
                correlation_id,
            ),
            WorkspaceError::FeatureNotAvailable { .. } => Self::new(
                StatusCode::FORBIDDEN,
                "FEATURE_NOT_AVAILABLE",
                "Feature not available on current plan",
                error.to_string(),
                instance,
                correlation_id,
            ),
            WorkspaceError::LabQuotaExceeded { .. } => Self::new(
                StatusCode::FORBIDDEN,
                "LAB_QUOTA_EXCEEDED",
                "Lab execution limit exceeded",
                error.to_string(),
                instance,
                correlation_id,
            ),
            WorkspaceError::Storage(reason) => {
                tracing::error!(error = %reason, "Workspace storage error");
                Self::new(
                    StatusCode::SERVICE_UNAVAILABLE,
                    "SERVICE_UNAVAILABLE",
                    "Service unavailable",
                    "The workspace request could not be completed.".to_owned(),
                    instance,
                    correlation_id,
                )
            }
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
            instance: self.instance,
            correlation_id: self.correlation_id,
        };
        let mut response = (
            status,
            [(header::CONTENT_TYPE, "application/problem+json")],
            Json(body),
        )
            .into_response();
        if let (Ok(name), Ok(value)) = (
            HeaderName::from_bytes(CORRELATION_HEADER.as_bytes()),
            HeaderValue::try_from(self.correlation_id.to_string()),
        ) {
            response.headers_mut().append(name, value);
        }
        response
    }
}
