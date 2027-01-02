use std::collections::BTreeMap;
use std::fs;

use axum::Json;
use axum::extract::{Extension, State};
use axum::http::{HeaderMap, StatusCode};
use axum::response::{IntoResponse, Response};
use chrono::Utc;
use sha2::{Digest, Sha256};

use crate::features::auth::domain::AuthenticatedUser;

use super::TrainingHttpState;
use super::colab::{colab_error_island_detail, training_phase_island_copy};
use super::types::{
    ArtifactUploadRequest, ArtifactUploadResponse, ColabPhaseReportRequest, ErrorBody,
    TrainingRunState, UploadedArtifactInfo, default_crisp_dm_phases, onnx_artifacts_ready,
};
pub(super) async fn report_colab_phase(
    State(state): State<TrainingHttpState>,
    headers: HeaderMap,
    Json(payload): Json<ColabPhaseReportRequest>,
) -> Response {
    if !state.verify_sync_token(&headers) {
        return (
            StatusCode::UNAUTHORIZED,
            Json(ErrorBody {
                error: "Token de entrenamiento inválido.".to_owned(),
            }),
        )
            .into_response();
    }
    if !(1..=6).contains(&payload.phase_index) {
        return (
            StatusCode::BAD_REQUEST,
            Json(ErrorBody {
                error: "phaseIndex debe estar entre 1 y 6.".to_owned(),
            }),
        )
            .into_response();
    }

    let now = Utc::now().to_rfc3339();
    let updated_run = {
        let mut guard = state.inner.write();
        let needs_new = guard
            .active_run
            .as_ref()
            .is_none_or(|run| run.run_id != payload.run_id);
        if needs_new {
            guard.active_run = Some(TrainingRunState {
                run_id: payload.run_id.clone(),
                dataset_name: payload
                    .dataset_name
                    .clone()
                    .unwrap_or_else(|| "RCAEval + HealOps CSV".to_owned()),
                hardware: payload
                    .hardware
                    .clone()
                    .unwrap_or_else(|| "Google Colab GPU".to_owned()),
                status: "running".to_owned(),
                current_phase: payload.phase_index,
                started_at: now.clone(),
                updated_at: now.clone(),
                metrics: BTreeMap::new(),
                phases: default_crisp_dm_phases(),
            });
        }
        let run = guard
            .active_run
            .as_mut()
            .expect("active run initialized above");
        if let Some(hw) = payload.hardware.filter(|v| !v.trim().is_empty()) {
            run.hardware = hw;
        }
        if let Some(ds) = payload.dataset_name.filter(|v| !v.trim().is_empty()) {
            run.dataset_name = ds;
        }
        run.current_phase = payload.phase_index;
        run.updated_at = now.clone();
        for (k, v) in payload.metrics {
            run.metrics.insert(k, v);
        }
        for phase in &mut run.phases {
            if phase.index < payload.phase_index && phase.status == "pending" {
                phase.status = "completed".to_owned();
                phase.updated_at = Some(now.clone());
            } else if phase.index == payload.phase_index {
                phase.status = payload.status.clone();
                if payload.summary.is_some() {
                    phase.summary = payload.summary.clone();
                }
                phase.updated_at = Some(now.clone());
            }
        }
        run.status = if payload.status == "failed" {
            "failed".to_owned()
        } else if payload.phase_index == 6 && payload.status == "completed" {
            "completed".to_owned()
        } else {
            "running".to_owned()
        };
        let cloned = run.clone();
        state.persist(&guard);
        cloned
    };

    let ws_state = if payload.status == "failed" || payload.status == "error" {
        "error"
    } else if payload.phase_index == 6 && payload.status == "completed" {
        "success"
    } else {
        "running"
    };
    let (phase_title, phase_detail) = match ws_state {
        "error" => {
            let detail = payload
                .summary
                .as_deref()
                .map(colab_error_island_detail)
                .unwrap_or("Revisa Colab");
            ("Error en entrenamiento", detail.to_owned())
        }
        "success" => ("Modelo actualizado", "ONNX activo".to_owned()),
        _ => training_phase_island_copy(payload.phase_index),
    };
    let progress = ((u16::from(payload.phase_index) * 100) / 6).min(100) as u8;
    state.emit_training_progress(
        &payload.run_id,
        payload.phase_index,
        Some(progress),
        ws_state,
        phase_title,
        Some(phase_detail),
    );

    (StatusCode::OK, Json(updated_run)).into_response()
}

pub(super) async fn upload_artifacts_from_ui(
    State(state): State<TrainingHttpState>,
    Extension(actor): Extension<AuthenticatedUser>,
    Json(payload): Json<ArtifactUploadRequest>,
) -> Response {
    if !actor.role.is_developer() {
        return (
            StatusCode::FORBIDDEN,
            Json(ErrorBody {
                error: "Solo desarrolladores pueden cargar modelos ONNX.".to_owned(),
            }),
        )
            .into_response();
    }
    store_uploaded_artifacts(&state, payload, "ui-upload")
}

pub(super) async fn upload_artifacts_from_colab(
    State(state): State<TrainingHttpState>,
    headers: HeaderMap,
    Json(payload): Json<ArtifactUploadRequest>,
) -> Response {
    if !state.verify_sync_token(&headers) {
        return (
            StatusCode::UNAUTHORIZED,
            Json(ErrorBody {
                error: "Token de entrenamiento inválido.".to_owned(),
            }),
        )
            .into_response();
    }
    store_uploaded_artifacts(&state, payload, "colab-sync")
}

fn store_uploaded_artifacts(
    state: &TrainingHttpState,
    payload: ArtifactUploadRequest,
    source: &str,
) -> Response {
    if payload.files.is_empty() || payload.files.len() > 6 {
        return (
            StatusCode::BAD_REQUEST,
            Json(ErrorBody {
                error: "Adjunta entre 1 y 6 archivos (.onnx o manifest.json).".to_owned(),
            }),
        )
            .into_response();
    }

    let now = Utc::now().to_rfc3339();
    let mut uploaded = Vec::new();
    for item in payload.files {
        let Some(clean_name) = sanitize_artifact_filename(&item.filename) else {
            return (
                StatusCode::BAD_REQUEST,
                Json(ErrorBody {
                    error: format!("Nombre de artefacto no permitido: {}", item.filename),
                }),
            )
                .into_response();
        };
        let Ok(bytes) = decode_base64(&item.content_base64) else {
            return (
                StatusCode::BAD_REQUEST,
                Json(ErrorBody {
                    error: format!("Contenido Base64 inválido en {clean_name}."),
                }),
            )
                .into_response();
        };
        if bytes.is_empty() {
            return (
                StatusCode::BAD_REQUEST,
                Json(ErrorBody {
                    error: format!("El archivo {clean_name} está vacío."),
                }),
            )
                .into_response();
        }
        if clean_name.ends_with(".json")
            && serde_json::from_slice::<serde_json::Value>(&bytes).is_err()
        {
            return (
                StatusCode::BAD_REQUEST,
                Json(ErrorBody {
                    error: format!("El archivo {clean_name} no es un JSON válido."),
                }),
            )
                .into_response();
        }

        let target = state.artifacts_dir.join(&clean_name);
        if fs::write(&target, &bytes).is_err() {
            return (
                StatusCode::INTERNAL_SERVER_ERROR,
                Json(ErrorBody {
                    error: format!("No se pudo guardar {clean_name} en disco."),
                }),
            )
                .into_response();
        }

        let sha = hex::encode(Sha256::digest(&bytes));
        let kind = classify_artifact_kind(&clean_name);
        uploaded.push(UploadedArtifactInfo {
            filename: clean_name,
            kind,
            size_bytes: bytes.len(),
            sha256: sha,
            uploaded_at: now.clone(),
            source: source.to_owned(),
        });
    }

    let ready = {
        let mut guard = state.inner.write();
        for info in &uploaded {
            guard
                .active_artifacts
                .retain(|existing| existing.filename != info.filename);
            guard.active_artifacts.push(info.clone());
        }
        let ready = onnx_artifacts_ready(&guard.active_artifacts);
        state.persist(&guard);
        ready
    };
    state.reload_onnx_models();

    (
        StatusCode::OK,
        Json(ArtifactUploadResponse {
            uploaded,
            onnx_ready: ready,
        }),
    )
        .into_response()
}

pub(super) fn sanitize_artifact_filename(raw: &str) -> Option<String> {
    let trimmed = raw.trim();
    if trimmed.is_empty()
        || trimmed.len() > 120
        || trimmed.contains('/')
        || trimmed.contains('\\')
        || trimmed.contains("..")
    {
        return None;
    }
    let valid_chars = trimmed
        .chars()
        .all(|c| c.is_ascii_alphanumeric() || matches!(c, '.' | '_' | '-'));
    let valid_ext = trimmed.ends_with(".onnx") || trimmed.ends_with(".json");
    if valid_chars && valid_ext {
        Some(trimmed.to_owned())
    } else {
        None
    }
}

pub(super) fn classify_artifact_kind(filename: &str) -> String {
    let lower = filename.to_ascii_lowercase();
    if lower.ends_with(".json") {
        "manifest".to_owned()
    } else if lower.contains("prediction") {
        "prediction_onnx".to_owned()
    } else if lower.contains("diagnosis") {
        "diagnosis_onnx".to_owned()
    } else {
        "model_onnx".to_owned()
    }
}

pub(super) fn decode_base64(input: &str) -> Result<Vec<u8>, ()> {
    let clean: Vec<u8> = input.bytes().filter(|b| !b.is_ascii_whitespace()).collect();
    if !clean.len().is_multiple_of(4) {
        return Err(());
    }
    let mut out = Vec::with_capacity((clean.len() / 4) * 3);
    for chunk in clean.as_chunks::<4>().0 {
        let mut vals = [0u8; 4];
        let mut pad = 0usize;
        for (idx, &byte) in chunk.iter().enumerate() {
            if byte == b'=' {
                if idx < 2 {
                    return Err(());
                }
                pad += 1;
                vals[idx] = 0;
            } else {
                if pad > 0 {
                    return Err(());
                }
                vals[idx] = match byte {
                    b'A'..=b'Z' => byte - b'A',
                    b'a'..=b'z' => byte - b'a' + 26,
                    b'0'..=b'9' => byte - b'0' + 52,
                    b'+' => 62,
                    b'/' => 63,
                    _ => return Err(()),
                };
            }
        }
        let triple = ((vals[0] as u32) << 18)
            | ((vals[1] as u32) << 12)
            | ((vals[2] as u32) << 6)
            | (vals[3] as u32);
        out.push(((triple >> 16) & 0xFF) as u8);
        if pad < 2 {
            out.push(((triple >> 8) & 0xFF) as u8);
        }
        if pad == 0 {
            out.push((triple & 0xFF) as u8);
        }
    }
    Ok(out)
}
