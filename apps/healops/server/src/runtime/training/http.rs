use axum::extract::{DefaultBodyLimit, Extension, State};
use axum::http::StatusCode;
use axum::response::{IntoResponse, Response};
use axum::routing::{get, post};
use axum::{Json, Router};

use crate::features::auth::domain::AuthenticatedUser;

use super::TrainingHttpState;
use super::artifacts::{report_colab_phase, upload_artifacts_from_colab, upload_artifacts_from_ui};
use super::colab::{
    get_colab_wsl_status, revoke_colab_wsl_auth, run_colab_wsl_training, setup_colab_wsl_tools,
    start_colab_wsl_auth,
};
use super::collector::{download_colab_dataset_csv, generate_dataset_csv};
use super::drive::{
    get_training_integrations, rotate_sync_token, sync_from_google_drive_if_configured,
    test_drive_connection, update_training_integrations,
};
use super::inference::{
    approve_onnx_decision, get_live_model_inference, get_model_usage_timeseries,
    reject_onnx_decision,
};
use super::types::{
    ErrorBody, MAX_ARTIFACT_UPLOAD_BYTES, ModelInferencePolicyResponse, TrainingStateResponse,
    UpdateModelInferencePolicyRequest, UpdateRetrainingScheduleRequest, base_dataset_catalog,
    mask_token, onnx_artifacts_ready, scenario_presets,
};
pub fn protected_router(state: TrainingHttpState) -> Router {
    Router::new()
        .route("/api/v1/training/state", get(get_training_state))
        .route(
            "/api/v1/training/model/inference",
            get(get_live_model_inference),
        )
        .route(
            "/api/v1/training/model/usage",
            get(get_model_usage_timeseries),
        )
        .route(
            "/api/v1/training/model/decisions/{decision_id}/approve",
            post(approve_onnx_decision),
        )
        .route(
            "/api/v1/training/model/decisions/{decision_id}/reject",
            post(reject_onnx_decision),
        )
        .route(
            "/api/v1/training/integrations",
            get(get_training_integrations).put(update_training_integrations),
        )
        .route(
            "/api/v1/training/schedule",
            axum::routing::put(update_retraining_schedule),
        )
        .route(
            "/api/v1/training/policy",
            axum::routing::put(update_inference_policy),
        )
        .route(
            "/api/v1/training/colab-cli/status",
            get(get_colab_wsl_status),
        )
        .route(
            "/api/v1/training/colab-cli/setup",
            post(setup_colab_wsl_tools),
        )
        .route(
            "/api/v1/training/colab-cli/auth",
            post(start_colab_wsl_auth),
        )
        .route(
            "/api/v1/training/colab-cli/revoke",
            post(revoke_colab_wsl_auth),
        )
        .route(
            "/api/v1/training/colab-cli/run",
            post(run_colab_wsl_training),
        )
        .route(
            "/api/v1/training/integrations/test-drive",
            post(test_drive_connection),
        )
        .route("/api/v1/training/token/rotate", post(rotate_sync_token))
        .route(
            "/api/v1/training/datasets/generate",
            post(generate_dataset_csv),
        )
        .route(
            "/api/v1/training/artifacts/upload",
            post(upload_artifacts_from_ui).layer(DefaultBodyLimit::max(MAX_ARTIFACT_UPLOAD_BYTES)),
        )
        .with_state(state)
}

pub fn colab_sync_router(state: TrainingHttpState) -> Router {
    Router::new()
        .route(
            "/api/v1/training/colab/dataset.csv",
            get(download_colab_dataset_csv),
        )
        .route("/api/v1/training/colab/report", post(report_colab_phase))
        .route(
            "/api/v1/training/colab/artifacts",
            post(upload_artifacts_from_colab)
                .layer(DefaultBodyLimit::max(MAX_ARTIFACT_UPLOAD_BYTES)),
        )
        .with_state(state)
}

async fn get_training_state(
    State(state): State<TrainingHttpState>,
    Extension(actor): Extension<AuthenticatedUser>,
) -> impl IntoResponse {
    let bg_state = state.clone();
    tokio::spawn(async move {
        sync_from_google_drive_if_configured(&bg_state).await;
    });
    let manifest = state.read_manifest();
    let (
        sync_token,
        sync_token_masked,
        colab_notebook_url,
        public_healops_url,
        drive_configured,
        drive_file_name,
        last_drive_upload,
        onnx_ready,
        active_run,
        active_artifacts,
        last_generated_dataset,
        retraining_schedule,
        inference_policy,
    ) = {
        let guard = state.inner.read();
        let is_dev = actor.role.is_developer();
        (
            if is_dev {
                Some(guard.sync_token.clone())
            } else {
                None
            },
            mask_token(&guard.sync_token),
            guard.integrations.colab_notebook_url(),
            guard.integrations.public_healops_url.clone(),
            guard.integrations.drive_configured(),
            guard.integrations.drive_file_name.clone(),
            guard.last_drive_upload.clone(),
            onnx_artifacts_ready(&guard.active_artifacts),
            guard.active_run.clone(),
            guard.active_artifacts.clone(),
            guard.last_generated_dataset.clone(),
            guard.retraining_schedule.clone(),
            guard.inference_policy.clone(),
        )
    };
    let diagnosis_eligible = state.is_diagnosis_eligible(&inference_policy, manifest.as_ref());
    let prediction_eligible = state.is_prediction_eligible(&inference_policy, manifest.as_ref());
    let response = TrainingStateResponse {
        sync_token,
        sync_token_masked,
        colab_notebook_url,
        public_healops_url,
        drive_configured,
        drive_file_name,
        last_drive_upload,
        onnx_ready,
        manifest,
        real_samples_collected: state.real_samples_count(),
        real_capture_schedule: "Captura automática cada 60 s con fusión al reentrenar".to_owned(),
        base_datasets: base_dataset_catalog(),
        scenarios: scenario_presets(),
        active_run,
        active_artifacts,
        last_generated_dataset,
        retraining_schedule,
        inference_policy,
        diagnosis_eligible,
        prediction_eligible,
    };
    (StatusCode::OK, Json(response))
}

async fn update_inference_policy(
    State(state): State<TrainingHttpState>,
    Extension(actor): Extension<AuthenticatedUser>,
    Json(body): Json<UpdateModelInferencePolicyRequest>,
) -> Response {
    if !actor.role.is_developer() {
        return (
            StatusCode::FORBIDDEN,
            Json(ErrorBody {
                error:
                    "Solo un desarrollador puede configurar la política de inferencia del modelo."
                        .to_owned(),
            }),
        )
            .into_response();
    }
    if let Some(min_diag) = body.min_diagnosis_f1
        && (!min_diag.is_finite() || !(0.0..=1.0).contains(&min_diag))
    {
        return (
            StatusCode::BAD_REQUEST,
            Json(ErrorBody {
                error: "minDiagnosisF1 debe estar entre 0.0 y 1.0.".to_owned(),
            }),
        )
            .into_response();
    }
    if let Some(min_pred) = body.min_prediction_f1
        && (!min_pred.is_finite() || !(0.0..=1.0).contains(&min_pred))
    {
        return (
            StatusCode::BAD_REQUEST,
            Json(ErrorBody {
                error: "minPredictionF1 debe estar entre 0.0 y 1.0.".to_owned(),
            }),
        )
            .into_response();
    }
    if let Some(max_ms) = body.max_inference_ms
        && (!max_ms.is_finite() || !(0.01..=100.0).contains(&max_ms))
    {
        return (
            StatusCode::BAD_REQUEST,
            Json(ErrorBody {
                error: "maxInferenceMs debe estar entre 0.01 y 100.0.".to_owned(),
            }),
        )
            .into_response();
    }

    let manifest = state.read_manifest();
    let updated = {
        let mut guard = state.inner.write();
        if let Some(enabled) = body.enabled {
            guard.inference_policy.enabled = enabled;
        }
        if let Some(min_diag) = body.min_diagnosis_f1 {
            guard.inference_policy.min_diagnosis_f1 = min_diag;
        }
        if let Some(min_pred) = body.min_prediction_f1 {
            guard.inference_policy.min_prediction_f1 = min_pred;
        }
        if let Some(max_ms) = body.max_inference_ms {
            guard.inference_policy.max_inference_ms = max_ms;
        }
        let all_met = state.all_thresholds_met(&guard.inference_policy, manifest.as_ref());
        if !all_met {
            guard.inference_policy.enabled = false;
        } else if body.enabled.is_none() {
            guard.inference_policy.enabled = true;
        }
        let cloned = guard.inference_policy.clone();
        state.persist(&guard);
        cloned
    };

    let diagnosis_eligible = state.is_diagnosis_eligible(&updated, manifest.as_ref());
    let prediction_eligible = state.is_prediction_eligible(&updated, manifest.as_ref());

    (
        StatusCode::OK,
        Json(ModelInferencePolicyResponse {
            inference_policy: updated,
            diagnosis_eligible,
            prediction_eligible,
        }),
    )
        .into_response()
}

async fn update_retraining_schedule(
    State(state): State<TrainingHttpState>,
    Extension(actor): Extension<AuthenticatedUser>,
    Json(body): Json<UpdateRetrainingScheduleRequest>,
) -> Response {
    if !actor.role.is_developer() {
        return (
            StatusCode::FORBIDDEN,
            Json(ErrorBody {
                error: "Solo un desarrollador puede configurar la programación automática."
                    .to_owned(),
            }),
        )
            .into_response();
    }
    let frequency = match body.frequency.as_str() {
        "every_12h" | "daily" | "weekly" => body.frequency,
        _ => "daily".to_owned(),
    };
    let dataset_mode = match body.dataset_mode.as_str() {
        "hybrid" | "observed_only" => body.dataset_mode,
        _ => "hybrid".to_owned(),
    };
    let execution_mode = match body.execution_mode.as_deref() {
        Some("drive_only") => "drive_only".to_owned(),
        _ => "colab_wsl".to_owned(),
    };
    let hour = body.hour.min(23);
    let min_new_samples = body.min_new_samples.clamp(50, 50_000);

    let updated = {
        let mut guard = state.inner.write();
        guard.retraining_schedule.enabled = body.enabled;
        guard.retraining_schedule.frequency = frequency;
        guard.retraining_schedule.hour = hour;
        guard.retraining_schedule.min_new_samples = min_new_samples;
        guard.retraining_schedule.dataset_mode = dataset_mode;
        guard.retraining_schedule.execution_mode = execution_mode;
        let cloned = guard.retraining_schedule.clone();
        state.persist(&guard);
        cloned
    };
    (StatusCode::OK, Json(updated)).into_response()
}
