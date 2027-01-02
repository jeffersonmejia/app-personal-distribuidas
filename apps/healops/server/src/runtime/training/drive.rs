use std::collections::BTreeMap;
use std::fs;

use axum::Json;
use axum::extract::{Extension, State};
use axum::http::StatusCode;
use axum::response::{IntoResponse, Response};
use chrono::Utc;
use jsonwebtoken::{Algorithm, EncodingKey, Header};
use reqwest::Client;
use serde::{Deserialize, Serialize};
use sha2::{Digest, Sha256};
use uuid::Uuid;

use crate::features::auth::domain::AuthenticatedUser;

use super::TrainingHttpState;
use super::artifacts::classify_artifact_kind;
use super::types::{
    DEFAULT_DRIVE_FILE_NAME, DriveUploadResult, ErrorBody, GOOGLE_DRIVE_SCOPE,
    GOOGLE_DRIVE_TOKEN_URI, TrainingIntegrationsConfig, TrainingIntegrationsResponse,
    TrainingRunState, TrainingStore, UpdateTrainingIntegrationsRequest, UploadedArtifactInfo,
    default_drive_file_name, default_github_branch, default_github_repo, default_notebook_path,
    generate_sync_token, mask_token, percent_encode_query,
};
async fn find_drive_file_id(
    client: &Client,
    token: &str,
    folder_id: &str,
    file_name: &str,
) -> Option<String> {
    let safe_name = file_name.replace('\'', "\\'");
    let query = format!("name = '{safe_name}' and '{folder_id}' in parents and trashed = false");
    let list_url = format!(
        "https://www.googleapis.com/drive/v3/files?q={}&fields=files(id,name)&supportsAllDrives=true&includeItemsFromAllDrives=true",
        percent_encode_query(&query)
    );
    let resp = client.get(&list_url).bearer_auth(token).send().await.ok()?;
    if !resp.status().is_success() {
        return None;
    }
    let val = resp.json::<serde_json::Value>().await.ok()?;
    val.get("files")?
        .as_array()?
        .first()?
        .get("id")?
        .as_str()
        .map(str::to_owned)
}

async fn download_drive_file_bytes(client: &Client, token: &str, file_id: &str) -> Option<Vec<u8>> {
    let url = format!(
        "https://www.googleapis.com/drive/v3/files/{file_id}?alt=media&supportsAllDrives=true"
    );
    let resp = client.get(&url).bearer_auth(token).send().await.ok()?;
    if !resp.status().is_success() {
        return None;
    }
    resp.bytes().await.ok().map(|b| b.to_vec())
}

pub(super) async fn sync_from_google_drive_if_configured(state: &TrainingHttpState) {
    let cfg = state.inner.read().integrations.clone();
    if !cfg.drive_configured() {
        return;
    }
    let Some(raw_sa) = cfg.drive_service_account_json.as_deref() else {
        return;
    };
    let Ok(token) = mint_google_drive_token(&state.http_client, raw_sa).await else {
        return;
    };
    let folder_id = cfg.drive_folder_id.trim();

    if let Some(status_id) = find_drive_file_id(
        &state.http_client,
        &token,
        folder_id,
        "healops_training_status.json",
    )
    .await
        && let Some(bytes) = download_drive_file_bytes(&state.http_client, &token, &status_id).await
        && let Ok(remote_run) = serde_json::from_slice::<TrainingRunState>(&bytes)
    {
        let should_pull_artifacts = remote_run.status == "completed";
        {
            let mut guard = state.inner.write();
            let allow_replace = match guard.active_run.as_ref() {
                None => true,
                Some(local) if local.status == "running" => false,
                Some(local) => remote_run.updated_at > local.updated_at,
            };
            if allow_replace {
                guard.active_run = Some(remote_run.clone());
                state.persist(&guard);
            }
        }

        if should_pull_artifacts {
            let trained_at = remote_run.updated_at.clone();
            let existing_hashes: BTreeMap<String, String> = {
                let guard = state.inner.read();
                guard
                    .active_artifacts
                    .iter()
                    .map(|a| (a.filename.clone(), a.sha256.clone()))
                    .collect()
            };
            let mut pulled = Vec::new();
            for name in [
                "diagnosis_rf_healops.onnx",
                "prediction_rf_healops.onnx",
                "manifest.json",
            ] {
                if let Some(fid) =
                    find_drive_file_id(&state.http_client, &token, folder_id, name).await
                    && let Some(art_bytes) =
                        download_drive_file_bytes(&state.http_client, &token, &fid).await
                    && !art_bytes.is_empty()
                {
                    let sha = hex::encode(Sha256::digest(&art_bytes));
                    if existing_hashes.get(name).is_some_and(|prev| prev == &sha) {
                        continue;
                    }
                    let target = state.artifacts_dir.join(name);
                    if fs::write(&target, &art_bytes).is_ok() {
                        pulled.push(UploadedArtifactInfo {
                            filename: name.to_owned(),
                            kind: classify_artifact_kind(name),
                            size_bytes: art_bytes.len(),
                            sha256: sha,
                            uploaded_at: trained_at.clone(),
                            source: "colab-sync".to_owned(),
                        });
                    }
                }
            }
            let did_pull = !pulled.is_empty();
            if did_pull {
                let mut guard = state.inner.write();
                for info in pulled {
                    guard
                        .active_artifacts
                        .retain(|existing| existing.filename != info.filename);
                    guard.active_artifacts.push(info);
                }
                state.persist(&guard);
            }
            if did_pull {
                state.reload_onnx_models();
            }
        }
    }
}

fn build_integrations_response(store: &TrainingStore) -> TrainingIntegrationsResponse {
    let cfg = &store.integrations;
    TrainingIntegrationsResponse {
        public_healops_url: cfg.public_healops_url.clone(),
        github_repo: cfg.github_repo.clone(),
        github_branch: cfg.github_branch.clone(),
        github_notebook_path: cfg.github_notebook_path.clone(),
        has_github_token: cfg
            .github_token
            .as_deref()
            .is_some_and(|v| !v.trim().is_empty()),
        colab_notebook_url: cfg.colab_notebook_url(),
        drive_folder_id: cfg.drive_folder_id.clone(),
        drive_file_name: cfg.drive_file_name.clone(),
        has_drive_credentials: cfg
            .drive_service_account_json
            .as_deref()
            .is_some_and(|v| !v.trim().is_empty()),
        drive_service_account_email: cfg.drive_service_account_email.clone(),
        drive_configured: cfg.drive_configured(),
        last_drive_upload: store.last_drive_upload.clone(),
    }
}

pub(super) async fn get_training_integrations(
    State(state): State<TrainingHttpState>,
    Extension(actor): Extension<AuthenticatedUser>,
) -> Response {
    if !actor.role.is_developer() {
        return (
            StatusCode::FORBIDDEN,
            Json(ErrorBody {
                error: "Solo desarrolladores pueden consultar las conexiones del modelo."
                    .to_owned(),
            }),
        )
            .into_response();
    }
    let guard = state.inner.read();
    (StatusCode::OK, Json(build_integrations_response(&guard))).into_response()
}

#[derive(Deserialize)]
struct GoogleServiceAccountJson {
    client_email: String,
    private_key: String,
    #[serde(default = "default_google_token_uri")]
    token_uri: String,
}

fn default_google_token_uri() -> String {
    GOOGLE_DRIVE_TOKEN_URI.to_owned()
}

fn parse_service_account(raw: &str) -> Result<GoogleServiceAccountJson, String> {
    let parsed: GoogleServiceAccountJson = serde_json::from_str(raw.trim()).map_err(|_| {
        "El JSON de Service Account no tiene el formato válido de Google Cloud.".to_owned()
    })?;
    if parsed.client_email.trim().is_empty() || !parsed.client_email.contains('@') {
        return Err("El JSON no contiene un client_email válido.".to_owned());
    }
    EncodingKey::from_rsa_pem(parsed.private_key.as_bytes())
        .map_err(|_| "La private_key RSA del JSON de Service Account no es válida.".to_owned())?;
    Ok(parsed)
}

pub(super) async fn update_training_integrations(
    State(state): State<TrainingHttpState>,
    Extension(actor): Extension<AuthenticatedUser>,
    Json(payload): Json<UpdateTrainingIntegrationsRequest>,
) -> Response {
    if !actor.role.is_developer() {
        return (
            StatusCode::FORBIDDEN,
            Json(ErrorBody {
                error: "Solo desarrolladores pueden modificar integraciones de entrenamiento."
                    .to_owned(),
            }),
        )
            .into_response();
    }

    let validated_sa = if let Some(raw_json) = payload
        .drive_service_account_json
        .as_deref()
        .map(str::trim)
        .filter(|v| !v.is_empty())
    {
        match parse_service_account(raw_json) {
            Ok(sa) => Some((raw_json.to_owned(), sa.client_email)),
            Err(err) => {
                return (StatusCode::BAD_REQUEST, Json(ErrorBody { error: err })).into_response();
            }
        }
    } else {
        None
    };

    let response = {
        let mut guard = state.inner.write();
        let cfg = &mut guard.integrations;
        if let Some(url) = payload.public_healops_url {
            cfg.public_healops_url = url.trim().trim_end_matches('/').to_owned();
        }
        if let Some(repo) = payload.github_repo {
            let trimmed = repo.trim();
            cfg.github_repo = if trimmed.is_empty() {
                default_github_repo()
            } else {
                trimmed.to_owned()
            };
        }
        if let Some(branch) = payload.github_branch {
            let trimmed = branch.trim();
            cfg.github_branch = if trimmed.is_empty() {
                default_github_branch()
            } else {
                trimmed.to_owned()
            };
        }
        if let Some(path) = payload.github_notebook_path {
            let trimmed = path.trim();
            cfg.github_notebook_path = if trimmed.is_empty() {
                default_notebook_path()
            } else {
                trimmed.to_owned()
            };
        }
        if payload.clear_github_token {
            cfg.github_token = None;
        } else if let Some(token) = payload
            .github_token
            .as_deref()
            .map(str::trim)
            .filter(|v| !v.is_empty())
        {
            cfg.github_token = Some(token.to_owned());
        }
        if let Some(folder_id) = payload.drive_folder_id {
            cfg.drive_folder_id = folder_id.trim().to_owned();
        }
        if let Some(file_name) = payload.drive_file_name {
            let trimmed = file_name.trim();
            cfg.drive_file_name = if trimmed.is_empty() {
                default_drive_file_name()
            } else {
                trimmed.to_owned()
            };
        }
        if payload.clear_drive_credentials {
            cfg.drive_service_account_json = None;
            cfg.drive_service_account_email = None;
        } else if let Some((raw, email)) = validated_sa {
            cfg.drive_service_account_json = Some(raw);
            cfg.drive_service_account_email = Some(email);
        }
        state.persist(&guard);
        build_integrations_response(&guard)
    };

    (StatusCode::OK, Json(response)).into_response()
}

#[derive(Serialize)]
struct GoogleJwtClaims {
    iss: String,
    scope: String,
    aud: String,
    iat: i64,
    exp: i64,
}

#[derive(Deserialize)]
struct GoogleTokenResponse {
    access_token: String,
}

async fn mint_google_drive_token(client: &Client, raw_sa_json: &str) -> Result<String, String> {
    let sa = parse_service_account(raw_sa_json)?;
    let now = Utc::now().timestamp();
    let claims = GoogleJwtClaims {
        iss: sa.client_email,
        scope: GOOGLE_DRIVE_SCOPE.to_owned(),
        aud: sa.token_uri.clone(),
        iat: now,
        exp: now + 3500,
    };
    let key = EncodingKey::from_rsa_pem(sa.private_key.as_bytes())
        .map_err(|_| "Clave RSA inválida.".to_owned())?;
    let assertion = jsonwebtoken::encode(&Header::new(Algorithm::RS256), &claims, &key)
        .map_err(|e| format!("No se pudo firmar el JWT de Google: {e}"))?;

    let form_body = format!(
        "grant_type=urn%3Aietf%3Aparams%3Aoauth%3Agrant-type%3Ajwt-bearer&assertion={assertion}"
    );
    let resp = client
        .post(&sa.token_uri)
        .header(
            reqwest::header::CONTENT_TYPE,
            "application/x-www-form-urlencoded",
        )
        .body(form_body)
        .send()
        .await
        .map_err(|e| format!("Error de red con Google OAuth: {e}"))?;

    if !resp.status().is_success() {
        let status = resp.status();
        let body = resp.text().await.unwrap_or_default();
        return Err(format!(
            "Google OAuth rechazó la solicitud ({status}): {body}"
        ));
    }
    let parsed: GoogleTokenResponse = resp
        .json()
        .await
        .map_err(|e| format!("Respuesta OAuth inválida: {e}"))?;
    Ok(parsed.access_token)
}

pub(super) async fn test_drive_connection(
    State(state): State<TrainingHttpState>,
    Extension(actor): Extension<AuthenticatedUser>,
) -> Response {
    if !actor.role.is_developer() {
        return (
            StatusCode::FORBIDDEN,
            Json(ErrorBody {
                error: "Solo desarrolladores pueden probar Google Drive.".to_owned(),
            }),
        )
            .into_response();
    }
    let (sa_json, folder_id) = {
        let guard = state.inner.read();
        (
            guard.integrations.drive_service_account_json.clone(),
            guard.integrations.drive_folder_id.clone(),
        )
    };
    let Some(raw_sa) = sa_json.filter(|v| !v.trim().is_empty()) else {
        return (
            StatusCode::BAD_REQUEST,
            Json(ErrorBody {
                error: "Primero guarda el JSON de Service Account de Google Cloud.".to_owned(),
            }),
        )
            .into_response();
    };
    if folder_id.trim().is_empty() {
        return (
            StatusCode::BAD_REQUEST,
            Json(ErrorBody {
                error: "Indica el ID de la carpeta de Google Drive.".to_owned(),
            }),
        )
            .into_response();
    }

    let token = match mint_google_drive_token(&state.http_client, &raw_sa).await {
        Ok(t) => t,
        Err(err) => {
            return (StatusCode::BAD_GATEWAY, Json(ErrorBody { error: err })).into_response();
        }
    };

    let url = format!(
        "https://www.googleapis.com/drive/v3/files/{}?fields=id,name,mimeType&supportsAllDrives=true",
        folder_id.trim()
    );
    let resp = match state.http_client.get(&url).bearer_auth(&token).send().await {
        Ok(r) => r,
        Err(e) => {
            return (
                StatusCode::BAD_GATEWAY,
                Json(ErrorBody {
                    error: format!("No se pudo consultar Google Drive: {e}"),
                }),
            )
                .into_response();
        }
    };

    if !resp.status().is_success() {
        return (
            StatusCode::BAD_GATEWAY,
            Json(ErrorBody {
                error: "Google Drive no encontró la carpeta o la Service Account no tiene permiso de Editor en ella.".to_owned(),
            }),
        )
            .into_response();
    }

    let info: serde_json::Value = resp.json().await.unwrap_or_default();
    let folder_name = info
        .get("name")
        .and_then(|v| v.as_str())
        .unwrap_or("Carpeta Drive");
    (
        StatusCode::OK,
        Json(serde_json::json!({
            "ok": true,
            "folderId": folder_id.trim(),
            "folderName": folder_name,
        })),
    )
        .into_response()
}

pub(super) async fn upload_csv_to_google_drive(
    client: &Client,
    cfg: &TrainingIntegrationsConfig,
    csv_bytes: &[u8],
) -> DriveUploadResult {
    let now = Utc::now().to_rfc3339();
    let file_name = if cfg.drive_file_name.trim().is_empty() {
        DEFAULT_DRIVE_FILE_NAME.to_owned()
    } else {
        cfg.drive_file_name.trim().to_owned()
    };
    let Some(raw_sa) = cfg.drive_service_account_json.as_deref() else {
        return DriveUploadResult {
            status: "skipped".to_owned(),
            file_id: None,
            file_name,
            web_view_link: None,
            uploaded_at: now,
            error: Some("Google Drive no está configurado.".to_owned()),
        };
    };

    let token = match mint_google_drive_token(client, raw_sa).await {
        Ok(t) => t,
        Err(err) => {
            return DriveUploadResult {
                status: "failed".to_owned(),
                file_id: None,
                file_name,
                web_view_link: None,
                uploaded_at: now,
                error: Some(err),
            };
        }
    };

    let folder_id = cfg.drive_folder_id.trim();
    let safe_name = file_name.replace('\'', "\\'");
    let query = format!("name = '{safe_name}' and '{folder_id}' in parents and trashed = false");
    let list_url = format!(
        "https://www.googleapis.com/drive/v3/files?q={}&fields=files(id,name,webViewLink)&supportsAllDrives=true&includeItemsFromAllDrives=true",
        percent_encode_query(&query)
    );
    let existing_id = match client.get(&list_url).bearer_auth(&token).send().await {
        Ok(r) if r.status().is_success() => {
            r.json::<serde_json::Value>().await.ok().and_then(|v| {
                v.get("files")
                    .and_then(|f| f.as_array())
                    .and_then(|arr| arr.first())
                    .and_then(|item| item.get("id"))
                    .and_then(|id| id.as_str())
                    .map(str::to_owned)
            })
        }
        _ => None,
    };

    let upload_resp = if let Some(file_id) = existing_id {
        let url = format!(
            "https://www.googleapis.com/upload/drive/v3/files/{file_id}?uploadType=media&fields=id,name,webViewLink&supportsAllDrives=true"
        );
        client
            .patch(&url)
            .bearer_auth(&token)
            .header(reqwest::header::CONTENT_TYPE, "text/csv; charset=utf-8")
            .body(csv_bytes.to_vec())
            .send()
            .await
    } else {
        let boundary = format!("healops_drive_{}", Uuid::new_v4().simple());
        let metadata = serde_json::json!({
            "name": file_name,
            "parents": [folder_id],
        })
        .to_string();
        let mut body = Vec::with_capacity(csv_bytes.len() + 512);
        body.extend_from_slice(
            format!(
                "--{boundary}\r\nContent-Type: application/json; charset=UTF-8\r\n\r\n{metadata}\r\n--{boundary}\r\nContent-Type: text/csv; charset=utf-8\r\n\r\n"
            )
            .as_bytes(),
        );
        body.extend_from_slice(csv_bytes);
        body.extend_from_slice(format!("\r\n--{boundary}--\r\n").as_bytes());

        client
            .post("https://www.googleapis.com/upload/drive/v3/files?uploadType=multipart&fields=id,name,webViewLink&supportsAllDrives=true")
            .bearer_auth(&token)
            .header(
                reqwest::header::CONTENT_TYPE,
                format!("multipart/related; boundary={boundary}"),
            )
            .body(body)
            .send()
            .await
    };

    match upload_resp {
        Ok(resp) if resp.status().is_success() => {
            let val = resp.json::<serde_json::Value>().await.unwrap_or_default();
            DriveUploadResult {
                status: "uploaded".to_owned(),
                file_id: val.get("id").and_then(|v| v.as_str()).map(str::to_owned),
                file_name,
                web_view_link: val
                    .get("webViewLink")
                    .and_then(|v| v.as_str())
                    .map(str::to_owned),
                uploaded_at: now,
                error: None,
            }
        }
        Ok(resp) => {
            let status = resp.status();
            let err_text = resp.text().await.unwrap_or_default();
            DriveUploadResult {
                status: "failed".to_owned(),
                file_id: None,
                file_name,
                web_view_link: None,
                uploaded_at: now,
                error: Some(format!("Google Drive respondió {status}: {err_text}")),
            }
        }
        Err(e) => DriveUploadResult {
            status: "failed".to_owned(),
            file_id: None,
            file_name,
            web_view_link: None,
            uploaded_at: now,
            error: Some(format!("Error subiendo a Google Drive: {e}")),
        },
    }
}

pub(super) async fn rotate_sync_token(
    State(state): State<TrainingHttpState>,
    Extension(actor): Extension<AuthenticatedUser>,
) -> Response {
    if !actor.role.is_developer() {
        return (
            StatusCode::FORBIDDEN,
            Json(ErrorBody {
                error: "Solo desarrolladores pueden rotar el token de entrenamiento.".to_owned(),
            }),
        )
            .into_response();
    }
    let new_token = generate_sync_token();
    {
        let mut guard = state.inner.write();
        guard.sync_token = new_token.clone();
        state.persist(&guard);
    }
    (
        StatusCode::OK,
        Json(serde_json::json!({
            "syncToken": new_token,
            "syncTokenMasked": mask_token(&new_token),
        })),
    )
        .into_response()
}
