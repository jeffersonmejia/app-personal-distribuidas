use axum::{
    Extension, Json, Router,
    extract::{DefaultBodyLimit, Path, Query, State},
    http::{HeaderMap, StatusCode},
    middleware,
    response::{IntoResponse, Response},
    routing::{get, patch, post},
};
use chrono::{DateTime, SecondsFormat, Utc};
use deadpool_postgres::{Pool, tokio_postgres::Row};
use serde::{Deserialize, Serialize};
use uuid::Uuid;

use crate::features::auth::{
    domain::AuthenticatedUser,
    presentation::{AuthHttpState, require_authenticated, require_developer},
};

use super::audit::{extract_client_ip, record_audit_event};

const MAX_FEEDBACK_BODY_BYTES: usize = 5 * 1024 * 1024;
const MAX_SCREENSHOT_CHARS: usize = 4 * 1024 * 1024;
const MAX_MESSAGE_CHARS: usize = 4_000;

const VALID_TYPES: &[&str] = &["Fallo de la app", "Sugerencia"];
const VALID_STATUSES: &[&str] = &["Nuevo", "En revisión", "Resuelto"];
const MAX_CATEGORY_CHARS: usize = 80;

#[derive(Clone)]
struct FeedbackState {
    pool: Pool,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
struct FeedbackError {
    code: &'static str,
    message: &'static str,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct AppFeedbackItem {
    id: Uuid,
    user_id: Uuid,
    author_name: String,
    author_username: String,
    #[serde(rename = "type")]
    feedback_type: String,
    category: String,
    message: String,
    screenshot: Option<String>,
    location_label: Option<String>,
    latitude: Option<f64>,
    longitude: Option<f64>,
    route: String,
    theme: String,
    accent_color: String,
    viewport: String,
    status: String,
    created_at: String,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
struct FeedbackListResponse {
    items: Vec<AppFeedbackItem>,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct CreateFeedbackRequest {
    #[serde(rename = "type")]
    feedback_type: String,
    category: Option<String>,
    message: String,
    screenshot: Option<String>,
    location_label: Option<String>,
    latitude: Option<f64>,
    longitude: Option<f64>,
    route: Option<String>,
    theme: Option<String>,
    accent_color: Option<String>,
    viewport: Option<String>,
}

#[derive(Deserialize)]
struct ListFeedbackQuery {
    q: Option<String>,
    #[serde(rename = "type")]
    feedback_type: Option<String>,
    category: Option<String>,
    status: Option<String>,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct UpdateFeedbackStatusRequest {
    status: String,
}

pub fn router(pool: Pool, auth_state: AuthHttpState) -> Router {
    let create_route = post(create_feedback)
        .layer(DefaultBodyLimit::max(MAX_FEEDBACK_BODY_BYTES))
        .layer(middleware::from_fn_with_state(
            auth_state.clone(),
            require_authenticated,
        ));
    let list_route = get(list_feedback).layer(middleware::from_fn_with_state(
        auth_state.clone(),
        require_developer,
    ));
    let item_route = patch(update_feedback_status).delete(delete_feedback).layer(
        middleware::from_fn_with_state(auth_state, require_developer),
    );

    Router::new()
        .route("/api/feedback", create_route.merge(list_route))
        .route("/api/feedback/{id}", item_route)
        .with_state(FeedbackState { pool })
}

fn error_response(status: StatusCode, code: &'static str, message: &'static str) -> Response {
    (status, Json(FeedbackError { code, message })).into_response()
}

fn row_to_item(row: &Row) -> AppFeedbackItem {
    let created_at: DateTime<Utc> = row.get("created_at");
    AppFeedbackItem {
        id: row.get("id"),
        user_id: row.get("user_id"),
        author_name: row.get("author_name"),
        author_username: row.get("author_username"),
        feedback_type: row.get("type"),
        category: row.get("category"),
        message: row.get("message"),
        screenshot: row.get("screenshot"),
        location_label: row.get("location_label"),
        latitude: row.get("latitude"),
        longitude: row.get("longitude"),
        route: row.get("route"),
        theme: row.get("theme"),
        accent_color: row.get("accent_color"),
        viewport: row.get("viewport"),
        status: row.get("status"),
        created_at: created_at.to_rfc3339_opts(SecondsFormat::Secs, true),
    }
}

fn truncate_chars(value: &str, max: usize) -> String {
    value.trim().chars().take(max).collect()
}

async fn create_feedback(
    State(state): State<FeedbackState>,
    Extension(user): Extension<AuthenticatedUser>,
    headers: HeaderMap,
    Json(payload): Json<CreateFeedbackRequest>,
) -> Response {
    let feedback_type = payload.feedback_type.trim();
    if !VALID_TYPES.contains(&feedback_type) {
        return error_response(
            StatusCode::BAD_REQUEST,
            "INVALID_FEEDBACK_TYPE",
            "El tipo debe ser 'Fallo de la app' o 'Sugerencia'.",
        );
    }

    let message = payload.message.trim();
    if message.is_empty() || message.chars().count() > MAX_MESSAGE_CHARS {
        return error_response(
            StatusCode::BAD_REQUEST,
            "INVALID_FEEDBACK_MESSAGE",
            "El mensaje es obligatorio y debe tener máximo 4000 caracteres.",
        );
    }

    let screenshot = match payload.screenshot {
        Some(raw) if !raw.trim().is_empty() => {
            let trimmed = raw.trim();
            if !trimmed.starts_with("data:image/") || trimmed.len() > MAX_SCREENSHOT_CHARS {
                return error_response(
                    StatusCode::BAD_REQUEST,
                    "INVALID_SCREENSHOT",
                    "La captura adjunta no es válida o excede el tamaño permitido.",
                );
            }
            Some(trimmed.to_owned())
        }
        _ => None,
    };

    let client = match state.pool.get().await {
        Ok(client) => client,
        Err(error) => {
            tracing::warn!(error = %error, "Database pool unavailable while creating feedback");
            return error_response(
                StatusCode::SERVICE_UNAVAILABLE,
                "DATABASE_UNAVAILABLE",
                "Base de datos no disponible en este momento.",
            );
        }
    };

    // Derive author name & username strictly from the authenticated user record in PostgreSQL.
    let (author_name, author_username) = match client
        .query_opt(
            "SELECT username, first_names, last_names FROM aiops.aiops_users WHERE id = $1",
            &[&user.id],
        )
        .await
    {
        Ok(Some(row)) => {
            let db_username: String = row.get(0);
            let first_names: String = row.get(1);
            let last_names: String = row.get(2);
            let combined = format!("{} {}", first_names.trim(), last_names.trim())
                .trim()
                .to_owned();
            let resolved_name = if combined.is_empty() {
                db_username.clone()
            } else {
                truncate_chars(&combined, 180)
            };
            (resolved_name, truncate_chars(&db_username, 120))
        }
        Ok(None) => {
            return error_response(
                StatusCode::UNAUTHORIZED,
                "USER_NOT_FOUND",
                "Usuario autenticado no encontrado.",
            );
        }
        Err(error) => {
            tracing::warn!(error = %error, "Failed to read authenticated user profile for feedback");
            return error_response(
                StatusCode::INTERNAL_SERVER_ERROR,
                "USER_LOOKUP_FAILED",
                "No se pudo verificar el usuario autenticado.",
            );
        }
    };

    let location_label = payload
        .location_label
        .as_deref()
        .map(|value| truncate_chars(value, 240))
        .filter(|value| !value.is_empty());
    let latitude = payload
        .latitude
        .filter(|v| v.is_finite() && (-90.0..=90.0).contains(v));
    let longitude = payload
        .longitude
        .filter(|v| v.is_finite() && (-180.0..=180.0).contains(v));
    let route = payload
        .route
        .as_deref()
        .map(|value| truncate_chars(value, 512))
        .filter(|value| !value.is_empty())
        .unwrap_or_else(|| "/".to_owned());
    let theme = match payload.theme.as_deref().map(str::trim) {
        Some("dark") => "dark".to_owned(),
        _ => "light".to_owned(),
    };
    let accent_color = payload
        .accent_color
        .as_deref()
        .map(|value| truncate_chars(value, 32))
        .filter(|value| !value.is_empty())
        .unwrap_or_else(|| "#007AFF".to_owned());
    let viewport = payload
        .viewport
        .as_deref()
        .map(|value| truncate_chars(value, 32))
        .unwrap_or_default();

    let category = payload
        .category
        .as_deref()
        .map(|value| truncate_chars(value, MAX_CATEGORY_CHARS))
        .filter(|value| !value.is_empty())
        .unwrap_or_else(|| "General".to_owned());

    let id = Uuid::new_v4();
    match client
        .query_one(
            "INSERT INTO aiops.app_feedback (
                id, user_id, author_name, author_username, type, category, message,
                screenshot, location_label, latitude, longitude,
                route, theme, accent_color, viewport, status
            ) VALUES (
                $1, $2, $3, $4, $5, $6, $7,
                $8, $9, $10, $11,
                $12, $13, $14, $15, 'Nuevo'
            )
            RETURNING id, user_id, author_name, author_username, type, category, message,
                      screenshot, location_label, latitude, longitude,
                      route, theme, accent_color, viewport, status, created_at",
            &[
                &id,
                &user.id,
                &author_name,
                &author_username,
                &feedback_type,
                &category,
                &message,
                &screenshot,
                &location_label,
                &latitude,
                &longitude,
                &route,
                &theme,
                &accent_color,
                &viewport,
            ],
        )
        .await
    {
        Ok(row) => {
            let client_ip = extract_client_ip(&headers);
            let details = format!("{feedback_type} [{category}]");
            record_audit_event(
                &state.pool,
                Some(user.id),
                &author_username,
                user.role.as_str(),
                "FEEDBACK_CREATED",
                &format!("/api/feedback/{id}"),
                Some(&details),
                client_ip.as_deref(),
                location_label.as_deref(),
            )
            .await;
            (StatusCode::CREATED, Json(row_to_item(&row))).into_response()
        }
        Err(error) => {
            tracing::warn!(error = %error, "Failed to insert app_feedback row");
            error_response(
                StatusCode::INTERNAL_SERVER_ERROR,
                "FEEDBACK_CREATE_FAILED",
                "No se pudo guardar el comentario en la base de datos.",
            )
        }
    }
}

async fn list_feedback(
    State(state): State<FeedbackState>,
    Query(query): Query<ListFeedbackQuery>,
) -> Response {
    let client = match state.pool.get().await {
        Ok(client) => client,
        Err(error) => {
            tracing::warn!(error = %error, "Database pool unavailable while listing feedback");
            return error_response(
                StatusCode::SERVICE_UNAVAILABLE,
                "DATABASE_UNAVAILABLE",
                "Base de datos no disponible en este momento.",
            );
        }
    };

    let search = query
        .q
        .as_deref()
        .map(str::trim)
        .filter(|value| !value.is_empty())
        .map(|value| format!("%{value}%"));
    let filter_type = query
        .feedback_type
        .as_deref()
        .map(str::trim)
        .filter(|value| VALID_TYPES.contains(value))
        .map(str::to_owned);
    let filter_category = query
        .category
        .as_deref()
        .map(|value| truncate_chars(value, MAX_CATEGORY_CHARS))
        .filter(|value| !value.is_empty() && value != "ALL");
    let filter_category_prefix = filter_category
        .as_deref()
        .map(|value| format!("{value} — %"));
    let filter_status = query
        .status
        .as_deref()
        .map(str::trim)
        .filter(|value| VALID_STATUSES.contains(value))
        .map(str::to_owned);

    match client
        .query(
            "SELECT f.id, f.user_id,
                    COALESCE(NULLIF(TRIM(CONCAT(u.first_names, ' ', u.last_names)), ''), f.author_name) AS author_name,
                    f.author_username, f.type, f.category, f.message,
                    f.screenshot, f.location_label, f.latitude, f.longitude,
                    f.route, f.theme, f.accent_color, f.viewport, f.status, f.created_at
             FROM aiops.app_feedback f
             LEFT JOIN aiops.aiops_users u ON u.id = f.user_id
             WHERE ($1::TEXT IS NULL OR f.type = $1)
               AND ($2::TEXT IS NULL OR f.status = $2)
               AND ($3::TEXT IS NULL OR f.category = $3 OR f.category LIKE $4)
               AND (
                   $5::TEXT IS NULL
                   OR f.author_name ILIKE $5
                   OR f.author_username ILIKE $5
                   OR f.category ILIKE $5
                   OR f.message ILIKE $5
                   OR COALESCE(f.location_label, '') ILIKE $5
                   OR f.route ILIKE $5
               )
             ORDER BY f.created_at DESC
             LIMIT 200",
            &[
                &filter_type,
                &filter_status,
                &filter_category,
                &filter_category_prefix,
                &search,
            ],
        )
        .await
    {
        Ok(rows) => {
            let items = rows.iter().map(row_to_item).collect();
            (StatusCode::OK, Json(FeedbackListResponse { items })).into_response()
        }
        Err(error) => {
            tracing::warn!(error = %error, "Failed to query app_feedback");
            error_response(
                StatusCode::INTERNAL_SERVER_ERROR,
                "FEEDBACK_LIST_FAILED",
                "No se pudo cargar la lista de comentarios.",
            )
        }
    }
}

async fn update_feedback_status(
    State(state): State<FeedbackState>,
    Extension(user): Extension<AuthenticatedUser>,
    headers: HeaderMap,
    Path(id): Path<Uuid>,
    Json(payload): Json<UpdateFeedbackStatusRequest>,
) -> Response {
    let next_status = payload.status.trim();
    if !VALID_STATUSES.contains(&next_status) {
        return error_response(
            StatusCode::BAD_REQUEST,
            "INVALID_FEEDBACK_STATUS",
            "El estado debe ser 'Nuevo', 'En revisión' o 'Resuelto'.",
        );
    }

    let client = match state.pool.get().await {
        Ok(client) => client,
        Err(error) => {
            tracing::warn!(error = %error, "Database pool unavailable while updating feedback");
            return error_response(
                StatusCode::SERVICE_UNAVAILABLE,
                "DATABASE_UNAVAILABLE",
                "Base de datos no disponible en este momento.",
            );
        }
    };

    match client
        .query_opt(
            "UPDATE aiops.app_feedback
             SET status = $2
             WHERE id = $1
             RETURNING id, user_id, author_name, author_username, type, category, message,
                       screenshot, location_label, latitude, longitude,
                       route, theme, accent_color, viewport, status, created_at",
            &[&id, &next_status],
        )
        .await
    {
        Ok(Some(row)) => {
            let client_ip = extract_client_ip(&headers);
            let details = format!("Estado actualizado a {next_status}");
            record_audit_event(
                &state.pool,
                Some(user.id),
                &user.username,
                user.role.as_str(),
                "FEEDBACK_STATUS_UPDATED",
                &format!("/api/feedback/{id}"),
                Some(&details),
                client_ip.as_deref(),
                None,
            )
            .await;
            (StatusCode::OK, Json(row_to_item(&row))).into_response()
        }
        Ok(None) => error_response(
            StatusCode::NOT_FOUND,
            "FEEDBACK_NOT_FOUND",
            "El reporte de feedback no existe.",
        ),
        Err(error) => {
            tracing::warn!(error = %error, "Failed to update app_feedback status");
            error_response(
                StatusCode::INTERNAL_SERVER_ERROR,
                "FEEDBACK_UPDATE_FAILED",
                "No se pudo actualizar el estado del reporte.",
            )
        }
    }
}

async fn delete_feedback(
    State(state): State<FeedbackState>,
    Extension(user): Extension<AuthenticatedUser>,
    headers: HeaderMap,
    Path(id): Path<Uuid>,
) -> Response {
    let client = match state.pool.get().await {
        Ok(client) => client,
        Err(error) => {
            tracing::warn!(error = %error, "Database pool unavailable while deleting feedback");
            return error_response(
                StatusCode::SERVICE_UNAVAILABLE,
                "DATABASE_UNAVAILABLE",
                "Base de datos no disponible en este momento.",
            );
        }
    };

    match client
        .execute("DELETE FROM aiops.app_feedback WHERE id = $1", &[&id])
        .await
    {
        Ok(0) => error_response(
            StatusCode::NOT_FOUND,
            "FEEDBACK_NOT_FOUND",
            "El reporte de feedback no existe.",
        ),
        Ok(_) => {
            let client_ip = extract_client_ip(&headers);
            record_audit_event(
                &state.pool,
                Some(user.id),
                &user.username,
                user.role.as_str(),
                "FEEDBACK_DELETED",
                &format!("/api/feedback/{id}"),
                Some("Reporte de feedback eliminado"),
                client_ip.as_deref(),
                None,
            )
            .await;
            StatusCode::NO_CONTENT.into_response()
        }
        Err(error) => {
            tracing::warn!(error = %error, "Failed to delete app_feedback row");
            error_response(
                StatusCode::INTERNAL_SERVER_ERROR,
                "FEEDBACK_DELETE_FAILED",
                "No se pudo eliminar el reporte.",
            )
        }
    }
}
