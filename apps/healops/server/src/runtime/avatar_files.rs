use std::time::{Duration, SystemTime, UNIX_EPOCH};

use axum::{
    Extension, Json, Router,
    body::Bytes,
    extract::{DefaultBodyLimit, Path, State},
    http::{HeaderValue, StatusCode, header},
    response::{IntoResponse, Response},
    routing::{get, put},
};
use reqwest::Client;
use serde::Serialize;
use uuid::Uuid;

use crate::features::auth::domain::AuthenticatedUser;

const DEFAULT_FILES_URL: &str = "http://127.0.0.1:9005";
const MAX_AVATAR_BYTES: usize = 2 * 1024 * 1024;

#[derive(Clone)]
struct AvatarState {
    client: Client,
    base_url: String,
}

impl AvatarState {
    fn new() -> Self {
        let base_url = std::env::var("HEALOPS_FILES_URL")
            .unwrap_or_else(|_| DEFAULT_FILES_URL.to_owned())
            .trim_end_matches('/')
            .to_owned();
        let client = Client::builder()
            .timeout(Duration::from_secs(5))
            .build()
            .unwrap_or_else(|_| Client::new());
        Self { client, base_url }
    }

    fn avatar_object_url(&self, user_id: Uuid) -> String {
        format!("{}/avatars/{user_id}", self.base_url)
    }
}

pub fn public_router() -> Router {
    Router::new()
        .route("/api/v1/auth/profile/avatar/{user_id}", get(get_avatar))
        .with_state(AvatarState::new())
}

pub fn protected_router() -> Router {
    Router::new()
        .route(
            "/api/v1/auth/profile/avatar",
            put(upload_avatar).delete(delete_avatar),
        )
        .layer(DefaultBodyLimit::max(MAX_AVATAR_BYTES + 16_384))
        .with_state(AvatarState::new())
}

fn detect_image_mime(bytes: &[u8]) -> Option<&'static str> {
    if bytes.len() >= 8 && bytes.starts_with(&[0x89, b'P', b'N', b'G', 0x0D, 0x0A, 0x1A, 0x0A]) {
        return Some("image/png");
    }
    if bytes.len() >= 3 && bytes[0] == 0xFF && bytes[1] == 0xD8 && bytes[2] == 0xFF {
        return Some("image/jpeg");
    }
    if bytes.len() >= 12 && &bytes[0..4] == b"RIFF" && &bytes[8..12] == b"WEBP" {
        return Some("image/webp");
    }
    None
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
struct AvatarResponse {
    avatar_url: String,
}

#[derive(Serialize)]
struct AvatarError {
    code: &'static str,
    message: &'static str,
}

async fn upload_avatar(
    State(state): State<AvatarState>,
    Extension(user): Extension<AuthenticatedUser>,
    body: Bytes,
) -> Response {
    if body.is_empty() || body.len() > MAX_AVATAR_BYTES {
        return (
            StatusCode::BAD_REQUEST,
            Json(AvatarError {
                code: "INVALID_AVATAR_SIZE",
                message: "La imagen debe pesar máximo 2 MB.",
            }),
        )
            .into_response();
    }

    let Some(content_type) = detect_image_mime(&body) else {
        return (
            StatusCode::BAD_REQUEST,
            Json(AvatarError {
                code: "UNSUPPORTED_IMAGE_FORMAT",
                message: "Formato no permitido. Usa PNG, JPG o WebP.",
            }),
        )
            .into_response();
    };

    let url = state.avatar_object_url(user.id);
    match state
        .client
        .put(&url)
        .header(header::CONTENT_TYPE, content_type)
        .body(body)
        .send()
        .await
    {
        Ok(resp) if resp.status().is_success() => {
            let ts = SystemTime::now()
                .duration_since(UNIX_EPOCH)
                .map_or(0, |d| d.as_millis());
            (
                StatusCode::OK,
                Json(AvatarResponse {
                    avatar_url: format!("/api/v1/auth/profile/avatar/{}?v={ts}", user.id),
                }),
            )
                .into_response()
        }
        Ok(resp) => {
            tracing::warn!(status = %resp.status(), url = %url, "File server rejected avatar upload");
            (
                StatusCode::BAD_GATEWAY,
                Json(AvatarError {
                    code: "FILE_SERVER_ERROR",
                    message: "No se pudo guardar la foto en el servidor de archivos.",
                }),
            )
                .into_response()
        }
        Err(error) => {
            tracing::warn!(error = %error, url = %url, "File server unreachable during avatar upload");
            (
                StatusCode::SERVICE_UNAVAILABLE,
                Json(AvatarError {
                    code: "FILE_SERVER_UNAVAILABLE",
                    message: "El servidor de archivos no está disponible.",
                }),
            )
                .into_response()
        }
    }
}

async fn get_avatar(State(state): State<AvatarState>, Path(user_id): Path<Uuid>) -> Response {
    let url = state.avatar_object_url(user_id);
    match state.client.get(&url).send().await {
        Ok(resp) if resp.status().is_success() => match resp.bytes().await {
            Ok(bytes) => {
                let mime = detect_image_mime(&bytes).unwrap_or("application/octet-stream");
                let mut response = (StatusCode::OK, bytes).into_response();
                response
                    .headers_mut()
                    .insert(header::CONTENT_TYPE, HeaderValue::from_static(mime));
                response.headers_mut().insert(
                    header::CACHE_CONTROL,
                    HeaderValue::from_static("no-cache"),
                );
                response
            }
            Err(_) => StatusCode::BAD_GATEWAY.into_response(),
        },
        Ok(resp) if resp.status() == reqwest::StatusCode::NOT_FOUND => {
            StatusCode::NOT_FOUND.into_response()
        }
        _ => StatusCode::SERVICE_UNAVAILABLE.into_response(),
    }
}

async fn delete_avatar(
    State(state): State<AvatarState>,
    Extension(user): Extension<AuthenticatedUser>,
) -> Response {
    let url = state.avatar_object_url(user.id);
    match state.client.delete(&url).send().await {
        Ok(resp)
            if resp.status().is_success() || resp.status() == reqwest::StatusCode::NOT_FOUND =>
        {
            StatusCode::NO_CONTENT.into_response()
        }
        _ => StatusCode::SERVICE_UNAVAILABLE.into_response(),
    }
}
