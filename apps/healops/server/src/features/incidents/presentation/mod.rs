pub mod websocket;

use std::{
    sync::Arc,
    time::{SystemTime, UNIX_EPOCH},
};

use axum::{
    Extension, Json, Router,
    extract::{Path, Query, State},
    http::StatusCode,
    response::{IntoResponse, Response},
    routing::{get, post, put},
};
use serde::{Deserialize, Serialize};
use uuid::Uuid;

use crate::features::{
    auth::domain::AuthenticatedUser,
    incidents::{
        application::ports::{IncidentReader, NotificationReader, TicketStore},
        domain::IncidentStatus,
    },
};

#[derive(Clone)]
pub struct IncidentHttpState {
    pub incidents: Arc<dyn IncidentReader>,
    pub notifications: Arc<dyn NotificationReader>,
    pub tickets: Arc<dyn TicketStore>,
}

/// Incident routes matching the existing AIOps HTTP contract.
/// The outer application must install authenticated-user extensions on protected requests.
pub fn router(state: IncidentHttpState) -> Router {
    Router::new()
        .route("/api/v1/incidents", get(list_incidents))
        .route("/api/v1/incidents/{incident_id}", get(get_incident))
        .route("/api/v1/notifications", get(list_notifications))
        .route(
            "/api/v1/notifications/{notification_id}/read",
            put(mark_notification_read),
        )
        .route("/api/v1/events/tickets", post(issue_event_ticket))
        .with_state(Arc::new(state))
}

#[derive(Debug, Deserialize)]
struct PageQuery {
    page: Option<i64>,
    size: Option<i64>,
}

impl PageQuery {
    fn validate(self) -> Result<(u32, u32), ApiError> {
        let page = self.page.unwrap_or(0);
        let size = self.size.unwrap_or(20);
        if !(0..=i64::from(u32::MAX)).contains(&page) || !(1..=100).contains(&size) {
            return Err(ApiError::bad_request("Invalid pagination parameters."));
        }
        Ok((page as u32, size as u32))
    }
}

#[derive(Debug, Deserialize)]
struct IncidentPageQuery {
    page: Option<i64>,
    size: Option<i64>,
    status: Option<IncidentStatus>,
}

async fn list_incidents(
    State(state): State<Arc<IncidentHttpState>>,
    Extension(_user): Extension<AuthenticatedUser>,
    Query(query): Query<IncidentPageQuery>,
) -> Result<impl IntoResponse, ApiError> {
    let (page, size) = PageQuery {
        page: query.page,
        size: query.size,
    }
    .validate()?;
    let result = state
        .incidents
        .find(page, size, query.status)
        .await
        .map_err(|_| ApiError::unavailable("Incident storage is unavailable."))?;
    Ok(Json(result))
}

async fn get_incident(
    State(state): State<Arc<IncidentHttpState>>,
    Extension(_user): Extension<AuthenticatedUser>,
    Path(incident_id): Path<Uuid>,
) -> Result<impl IntoResponse, ApiError> {
    let incident = state
        .incidents
        .find_by_id(incident_id)
        .await
        .map_err(|_| ApiError::unavailable("Incident storage is unavailable."))?
        .ok_or_else(|| ApiError::not_found("Incident not found."))?;
    Ok(Json(incident))
}

async fn list_notifications(
    State(state): State<Arc<IncidentHttpState>>,
    Extension(user): Extension<AuthenticatedUser>,
    Query(query): Query<PageQuery>,
) -> Result<impl IntoResponse, ApiError> {
    let (page, size) = query.validate()?;
    let result = state
        .notifications
        .find_for_user(user.id, page, size)
        .await
        .map_err(|_| ApiError::unavailable("Notification storage is unavailable."))?;
    Ok(Json(result))
}

async fn mark_notification_read(
    State(state): State<Arc<IncidentHttpState>>,
    Extension(user): Extension<AuthenticatedUser>,
    Path(notification_id): Path<Uuid>,
) -> Result<StatusCode, ApiError> {
    let found = state
        .notifications
        .mark_read(user.id, notification_id)
        .await
        .map_err(|_| ApiError::unavailable("Notification storage is unavailable."))?;
    if !found {
        return Err(ApiError::not_found("Notification not found."));
    }
    Ok(StatusCode::NO_CONTENT)
}

async fn issue_event_ticket(
    State(state): State<Arc<IncidentHttpState>>,
    Extension(user): Extension<AuthenticatedUser>,
) -> Result<impl IntoResponse, ApiError> {
    let now = SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map_err(|_| ApiError::internal("System clock is unavailable."))?
        .as_millis();
    let now = u64::try_from(now).map_err(|_| ApiError::internal("System clock is unavailable."))?;
    let ticket = state
        .tickets
        .issue(user.id, now)
        .await
        .map_err(|_| ApiError::unavailable("Event ticket service is unavailable."))?;
    Ok((StatusCode::CREATED, Json(ticket)))
}

#[derive(Debug)]
struct ApiError {
    status: StatusCode,
    detail: &'static str,
}

impl ApiError {
    const fn bad_request(detail: &'static str) -> Self {
        Self {
            status: StatusCode::BAD_REQUEST,
            detail,
        }
    }

    const fn not_found(detail: &'static str) -> Self {
        Self {
            status: StatusCode::NOT_FOUND,
            detail,
        }
    }

    const fn unavailable(detail: &'static str) -> Self {
        Self {
            status: StatusCode::SERVICE_UNAVAILABLE,
            detail,
        }
    }

    const fn internal(detail: &'static str) -> Self {
        Self {
            status: StatusCode::INTERNAL_SERVER_ERROR,
            detail,
        }
    }
}

#[derive(Serialize)]
struct Problem<'a> {
    #[serde(rename = "type")]
    kind: &'static str,
    title: &'static str,
    status: u16,
    detail: &'a str,
}

impl IntoResponse for ApiError {
    fn into_response(self) -> Response {
        let title = self.status.canonical_reason().unwrap_or("Request failed");
        let body = Problem {
            kind: "about:blank",
            title,
            status: self.status.as_u16(),
            detail: self.detail,
        };
        (self.status, Json(body)).into_response()
    }
}
