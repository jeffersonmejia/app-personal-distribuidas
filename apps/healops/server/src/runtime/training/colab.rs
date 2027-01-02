use std::collections::BTreeMap;
use std::fs;
use std::path::{Path, PathBuf};

use axum::Json;
use axum::extract::{Extension, State};
use axum::http::StatusCode;
use axum::response::{IntoResponse, Response};
use chrono::Utc;
use serde::Deserialize;
use sha2::{Digest, Sha256};

use crate::features::auth::domain::AuthenticatedUser;

use super::TrainingHttpState;
use super::artifacts::classify_artifact_kind;
use super::collector::build_balanced_stratified_dataset;
use super::drive::upload_csv_to_google_drive;
use super::types::{
    ColabWslStatusResponse, ErrorBody, TrainingPhaseState, TrainingRunState, UploadedArtifactInfo,
};
async fn wsl_bash_ok(script: &str) -> bool {
    tokio::process::Command::new("wsl.exe")
        .args([
            "-d",
            "Ubuntu",
            "--",
            "bash",
            "-lc",
            &format!("export PATH=\"$HOME/.local/bin:$HOME/google-cloud-sdk/bin:$PATH\"; {script}"),
        ])
        .stdout(std::process::Stdio::null())
        .stderr(std::process::Stdio::null())
        .status()
        .await
        .is_ok_and(|s| s.success())
}

pub(super) async fn run_colab_doctor_cmd() -> ColabWslStatusResponse {
    let wsl_list = tokio::process::Command::new("wsl.exe")
        .args(["-l", "-q"])
        .output()
        .await
        .ok();
    let wsl_available = wsl_list.as_ref().is_some_and(|o| o.status.success());
    let ubuntu_installed = wsl_list.as_ref().is_some_and(|o| {
        let raw = String::from_utf8_lossy(&o.stdout).replace('\0', "");
        raw.lines().any(|l| l.trim().eq_ignore_ascii_case("Ubuntu"))
    });
    if !ubuntu_installed {
        return ColabWslStatusResponse {
            wsl_available,
            ubuntu_installed: false,
            ..Default::default()
        };
    }
    let (uv_installed, gcloud_installed, colab_installed, adc_present) = tokio::join!(
        wsl_bash_ok("command -v uv >/dev/null 2>&1"),
        wsl_bash_ok("command -v gcloud >/dev/null 2>&1"),
        wsl_bash_ok("command -v colab >/dev/null 2>&1"),
        wsl_bash_ok("test -f \"$HOME/.config/gcloud/application_default_credentials.json\""),
    );
    let adc_valid = adc_present
        && gcloud_installed
        && wsl_bash_ok("gcloud auth application-default print-access-token >/dev/null 2>&1").await;
    let tools_ready = ubuntu_installed && uv_installed && gcloud_installed && colab_installed;
    let ready = tools_ready && adc_valid;

    ColabWslStatusResponse {
        wsl_available,
        ubuntu_installed,
        uv_installed,
        gcloud_installed,
        colab_installed,
        adc_present,
        adc_valid,
        tools_ready,
        ready,
        error: None,
    }
}

pub(super) async fn get_colab_wsl_status(
    Extension(actor): Extension<AuthenticatedUser>,
) -> Response {
    if !actor.role.is_developer() {
        return (
            StatusCode::FORBIDDEN,
            Json(ErrorBody {
                error: "Solo un desarrollador puede consultar Colab WSL.".to_owned(),
            }),
        )
            .into_response();
    }
    (StatusCode::OK, Json(run_colab_doctor_cmd().await)).into_response()
}

#[derive(Deserialize)]
pub(super) struct SetupColabQuery {
    #[serde(default)]
    component: Option<String>,
}

pub(super) async fn setup_colab_wsl_tools(
    Extension(actor): Extension<AuthenticatedUser>,
    axum::extract::Query(query): axum::extract::Query<SetupColabQuery>,
) -> Response {
    if !actor.role.is_developer() {
        return (
            StatusCode::FORBIDDEN,
            Json(ErrorBody {
                error: "Solo un desarrollador puede instalar herramientas en WSL.".to_owned(),
            }),
        )
            .into_response();
    }
    let script = match query.component.as_deref() {
        Some("uv") => {
            r#"set -e
export PATH="$HOME/.local/bin:$HOME/google-cloud-sdk/bin:$PATH"
if ! command -v uv >/dev/null 2>&1; then
  curl -LsSf https://astral.sh/uv/install.sh | sh
fi"#
        }
        Some("colab") => {
            r#"set -e
export PATH="$HOME/.local/bin:$HOME/google-cloud-sdk/bin:$PATH"
if ! command -v colab >/dev/null 2>&1; then
  uv tool install --upgrade google-colab-cli
fi"#
        }
        Some("gcloud") => {
            r#"set -e
export PATH="$HOME/.local/bin:$HOME/google-cloud-sdk/bin:$PATH"
if ! command -v gcloud >/dev/null 2>&1; then
  curl -sSL https://sdk.cloud.google.com | bash -s -- --disable-prompts --install-dir="$HOME"
fi"#
        }
        _ => {
            r#"set -e
export PATH="$HOME/.local/bin:$HOME/google-cloud-sdk/bin:$PATH"
if ! command -v uv >/dev/null 2>&1; then
  curl -LsSf https://astral.sh/uv/install.sh | sh
  export PATH="$HOME/.local/bin:$PATH"
fi
if ! command -v colab >/dev/null 2>&1; then
  uv tool install --upgrade google-colab-cli
fi
if ! command -v gcloud >/dev/null 2>&1; then
  curl -sSL https://sdk.cloud.google.com | bash -s -- --disable-prompts --install-dir="$HOME"
fi"#
        }
    };
    let output = tokio::process::Command::new("wsl.exe")
        .args(["-d", "Ubuntu", "--", "bash", "-lc", script])
        .output()
        .await;
    match output {
        Ok(out) if out.status.success() => {
            let status = run_colab_doctor_cmd().await;
            (StatusCode::OK, Json(status)).into_response()
        }
        Ok(out) => (
            StatusCode::INTERNAL_SERVER_ERROR,
            Json(ErrorBody {
                error: String::from_utf8_lossy(&out.stderr).trim().to_owned(),
            }),
        )
            .into_response(),
        Err(err) => (
            StatusCode::INTERNAL_SERVER_ERROR,
            Json(ErrorBody {
                error: format!("No se pudo configurar Ubuntu WSL: {err}"),
            }),
        )
            .into_response(),
    }
}

pub(super) async fn start_colab_wsl_auth(
    Extension(actor): Extension<AuthenticatedUser>,
) -> Response {
    use tokio::io::{AsyncBufReadExt, BufReader};

    if !actor.role.is_developer() {
        return (
            StatusCode::FORBIDDEN,
            Json(ErrorBody {
                error: "Solo un desarrollador puede autorizar Google Colab.".to_owned(),
            }),
        )
            .into_response();
    }
    let scopes = "openid,https://www.googleapis.com/auth/cloud-platform,https://www.googleapis.com/auth/userinfo.email,https://www.googleapis.com/auth/colaboratory,https://www.googleapis.com/auth/drive.file";
    let auth_script = format!(
        "export PATH=$HOME/.local/bin:$HOME/google-cloud-sdk/bin:$PATH; export BROWSER=true; exec gcloud auth application-default login --scopes='{scopes}'"
    );
    let child = tokio::process::Command::new("wsl.exe")
        .args(["-d", "Ubuntu", "--", "bash", "-lc", &auth_script])
        .stdin(std::process::Stdio::null())
        .stdout(std::process::Stdio::piped())
        .stderr(std::process::Stdio::piped())
        .spawn();

    let mut child = match child {
        Ok(c) => c,
        Err(err) => {
            return (
                StatusCode::INTERNAL_SERVER_ERROR,
                Json(ErrorBody {
                    error: format!("No se pudo iniciar la autorización de Google: {err}"),
                }),
            )
                .into_response();
        }
    };

    let stderr = child.stderr.take();
    let mut auth_url: Option<String> = None;
    if let Some(err_stream) = stderr {
        let mut reader = BufReader::new(err_stream).lines();
        let deadline = tokio::time::Instant::now() + std::time::Duration::from_secs(12);
        while tokio::time::Instant::now() < deadline {
            match tokio::time::timeout(std::time::Duration::from_secs(2), reader.next_line()).await
            {
                Ok(Ok(Some(line))) => {
                    if let Some(pos) = line.find("https://accounts.google.com/") {
                        let url = line[pos..]
                            .split_whitespace()
                            .next()
                            .unwrap_or("")
                            .to_owned();
                        if !url.is_empty() {
                            auth_url = Some(url);
                            break;
                        }
                    }
                }
                Ok(Ok(None)) => break,
                _ => {}
            }
        }
        tokio::spawn(async move {
            while let Ok(Some(_)) = reader.next_line().await {}
            let _ = child.wait().await;
        });
    } else {
        tokio::spawn(async move {
            let _ = child.wait().await;
        });
    }

    (
        StatusCode::ACCEPTED,
        Json(serde_json::json!({
            "status": "started",
            "authUrl": auth_url,
            "message": "Autorización iniciada. Completa el acceso en la pestaña de Google."
        })),
    )
        .into_response()
}

pub(super) async fn revoke_colab_wsl_auth(
    Extension(actor): Extension<AuthenticatedUser>,
) -> Response {
    if !actor.role.is_developer() {
        return (
            StatusCode::FORBIDDEN,
            Json(ErrorBody {
                error: "Solo un desarrollador puede revocar credenciales.".to_owned(),
            }),
        )
            .into_response();
    }
    let _ = tokio::process::Command::new("wsl.exe")
        .args([
            "-d",
            "Ubuntu",
            "--",
            "bash",
            "-lc",
            "rm -f \"$HOME/.config/gcloud/application_default_credentials.json\"",
        ])
        .output()
        .await;
    (StatusCode::OK, Json(run_colab_doctor_cmd().await)).into_response()
}

pub(super) fn humanize_colab_error(raw: &str) -> String {
    let lower = raw.to_ascii_lowercase();
    if lower.contains("command not found") || lower.contains("no such file") {
        "No se encontró Colab CLI en Ubuntu WSL. Verifica la configuración e inténtalo de nuevo."
            .to_owned()
    } else if lower.contains("invalid_grant")
        || lower.contains("unauthenticated")
        || lower.contains("reauthentication")
        || lower.contains("credential")
        || lower.contains("unauthorized")
        || lower.contains("403")
    {
        "Tu autorización de Google expiró o requiere permisos. Vuelve a autorizar tu cuenta."
            .to_owned()
    } else if lower.contains("quota") || lower.contains("compute units") || lower.contains("429") {
        "Google Colab alcanzó el límite temporal de cuota. Inténtalo más tarde.".to_owned()
    } else if lower.contains("timeout") || lower.contains("connection") || lower.contains("network")
    {
        "No se pudo conectar con Google Colab. Verifica tu conexión e inténtalo de nuevo."
            .to_owned()
    } else {
        "No se pudo completar el entrenamiento en Google Colab. Inténtalo nuevamente.".to_owned()
    }
}

pub(super) fn training_phase_island_copy(phase_index: u8) -> (&'static str, String) {
    let clamped = phase_index.clamp(1, 6);
    let title = match clamped {
        1 => "Preparando dataset",
        2 => "Conectando con Colab",
        3 => "Subiendo muestras",
        4 => "Entrenando Random Forest",
        5 => "Exportando modelos ONNX",
        _ => "Cargando modelos",
    };
    (title, format!("Paso {clamped}/6"))
}

pub(super) fn colab_error_island_detail(raw: &str) -> &'static str {
    let lower = raw.to_ascii_lowercase();
    if lower.contains("invalid_grant")
        || lower.contains("unauthenticated")
        || lower.contains("reauthentication")
        || lower.contains("credential")
        || lower.contains("unauthorized")
        || lower.contains("403")
        || lower.contains("expir")
    {
        "Sesión de Colab expirada"
    } else {
        "Revisa Colab"
    }
}

fn set_colab_run_phase(
    state: &TrainingHttpState,
    phase_index: u8,
    phase_status: &str,
    summary: Option<String>,
    run_status: &str,
) {
    let now = Utc::now().to_rfc3339();
    let mut guard = state.inner.write();
    if let Some(run) = guard.active_run.as_mut() {
        run.current_phase = phase_index;
        run.status = run_status.to_owned();
        run.updated_at = now.clone();
        for phase in &mut run.phases {
            if phase.index < phase_index && phase.status != "completed" {
                phase.status = "completed".to_owned();
                phase.updated_at = Some(now.clone());
            } else if phase.index == phase_index {
                phase.status = phase_status.to_owned();
                if let Some(s) = summary.clone() {
                    phase.summary = Some(s);
                }
                phase.updated_at = Some(now.clone());
            }
        }
    }
    state.persist(&guard);
}

fn sh_quote_wsl(arg: &str) -> String {
    format!("'{}'", arg.replace('\'', "'\\''"))
}

fn to_wsl_path(path: &Path) -> Result<String, String> {
    let abs = fs::canonicalize(path).unwrap_or_else(|_| {
        std::env::current_dir()
            .map(|cwd| cwd.join(path))
            .unwrap_or_else(|_| path.to_path_buf())
    });
    let mut raw = abs.to_string_lossy().replace('\\', "/");
    if let Some(stripped) = raw.strip_prefix("//?/") {
        raw = stripped.to_owned();
    }
    let bytes = raw.as_bytes();
    if bytes.len() >= 3 && bytes[0].is_ascii_alphabetic() && bytes[1] == b':' && bytes[2] == b'/' {
        let drive = (bytes[0] as char).to_ascii_lowercase();
        return Ok(format!("/mnt/{drive}/{}", &raw[3..]));
    }
    Ok(raw)
}

async fn run_wsl_colab(args: &[String]) -> Result<String, String> {
    let mut script = String::from(
        "PATH=\"$HOME/.local/bin:$HOME/google-cloud-sdk/bin:$PATH\"; export PATH; exec colab --auth=adc",
    );
    for arg in args {
        script.push(' ');
        script.push_str(&sh_quote_wsl(arg));
    }
    let out = tokio::process::Command::new("wsl.exe")
        .args(["-d", "Ubuntu", "--", "bash", "-lc", &script])
        .output()
        .await
        .map_err(|e| format!("Failed spawning wsl.exe: {e}"))?;
    if !out.status.success() {
        let stderr = String::from_utf8_lossy(&out.stderr).trim().to_owned();
        let stdout = String::from_utf8_lossy(&out.stdout).trim().to_owned();
        return Err(if stderr.is_empty() { stdout } else { stderr });
    }
    Ok(String::from_utf8_lossy(&out.stdout).into_owned())
}

fn locate_healops_colab_trainer() -> Option<PathBuf> {
    let candidates = [
        "apps/workloads/ml/src/train_healops_colab.py",
        "../../../apps/workloads/ml/src/train_healops_colab.py",
    ];
    for c in candidates {
        let p = PathBuf::from(c);
        if p.is_file() {
            return Some(p);
        }
    }
    None
}

pub(super) async fn execute_healops_colab_training(
    state: &TrainingHttpState,
    run_id: &str,
    dataset_path: &Path,
) -> Result<usize, String> {
    let result: Result<usize, String> = async {
        let session = "ml";
        let (phase_title, phase_detail) = training_phase_island_copy(2);
        state.emit_training_progress(
            run_id,
            2,
            Some(20),
            "running",
            phase_title,
            Some(phase_detail),
        );
        let sessions_out = run_wsl_colab(&["sessions".to_owned()]).await?;
        let has_session = sessions_out.lines().any(|line| {
            let trimmed = line.trim();
            let name = trimmed
                .strip_prefix('[')
                .and_then(|rest| rest.split_once(']').map(|(n, _)| n))
                .or_else(|| trimmed.split_whitespace().next());
            name == Some(session)
        });
        if !has_session {
            run_wsl_colab(&["new".to_owned(), "-s".to_owned(), session.to_owned()]).await?;
        }

        let trainer_path = locate_healops_colab_trainer().ok_or_else(|| {
            "No se encontró train_healops_colab.py en apps/workloads/ml/src/".to_owned()
        })?;

        let dataset_wsl = to_wsl_path(dataset_path)?;
        let trainer_wsl = to_wsl_path(&trainer_path)?;

        let (phase_title, phase_detail) = training_phase_island_copy(3);
        state.emit_training_progress(
            run_id,
            3,
            Some(35),
            "running",
            phase_title,
            Some(phase_detail),
        );
        // Upload balanced stratified dataset and trainer script to Colab VM
        run_wsl_colab(&[
            "upload".to_owned(),
            "-s".to_owned(),
            session.to_owned(),
            dataset_wsl,
            "/content/balanced_stratified_dataset.csv".to_owned(),
        ])
        .await?;

        run_wsl_colab(&[
            "upload".to_owned(),
            "-s".to_owned(),
            session.to_owned(),
            trainer_wsl,
            "/content/train_healops_colab.py".to_owned(),
        ])
        .await?;

        let (phase_title, phase_detail) = training_phase_island_copy(3);
        state.emit_training_progress(
            run_id,
            3,
            Some(45),
            "running",
            phase_title,
            Some(phase_detail),
        );
        // Ensure ML, ONNX, and Hugging Face dataset dependencies are available on the Colab VM
        let deps_script = state.artifacts_dir.join("_colab_ensure_deps.py");
        let _ = fs::write(
            &deps_script,
            "import subprocess, sys\ntry:\n    import huggingface_hub, onnx, onnxruntime, pandas, pyarrow, skl2onnx, sklearn\nexcept ImportError:\n    subprocess.check_call([sys.executable, '-m', 'pip', 'install', '-q', 'scikit-learn', 'onnx', 'onnxruntime', 'skl2onnx', 'huggingface_hub', 'pandas', 'pyarrow'])\nprint('deps-ok')\n",
        );
        let deps_wsl = to_wsl_path(&deps_script)?;
        run_wsl_colab(&[
            "exec".to_owned(),
            "-s".to_owned(),
            session.to_owned(),
            "--timeout".to_owned(),
            "300".to_owned(),
            "-f".to_owned(),
            deps_wsl,
        ])
        .await?;

        let (phase_title, phase_detail) = training_phase_island_copy(4);
        state.emit_training_progress(
            run_id,
            4,
            Some(65),
            "running",
            phase_title,
            Some(phase_detail),
        );
        // Run training on Colab VM
        let launcher_script = state.artifacts_dir.join("_colab_run_healops.py");
        let _ = fs::write(
            &launcher_script,
            "import runpy\nrunpy.run_path('/content/train_healops_colab.py', run_name='__main__')\n",
        );
        let launcher_wsl = to_wsl_path(&launcher_script)?;
        let train_out = run_wsl_colab(&[
            "exec".to_owned(),
            "-s".to_owned(),
            session.to_owned(),
            "--timeout".to_owned(),
            "0".to_owned(),
            "--env".to_owned(),
            format!("HEALOPS_RUN_ID={run_id}"),
            "--env".to_owned(),
            "HEALOPS_DATASET_PATH=/content/balanced_stratified_dataset.csv".to_owned(),
            "--env".to_owned(),
            "HEALOPS_OUTPUT_DIR=/content/healops-out".to_owned(),
            "-f".to_owned(),
            launcher_wsl,
        ])
        .await?;
        tracing::info!(run_id = %run_id, output = %train_out.trim(), "Colab remote training finished");

        let (phase_title, phase_detail) = training_phase_island_copy(5);
        state.emit_training_progress(
            run_id,
            5,
            Some(85),
            "running",
            phase_title,
            Some(phase_detail),
        );
        // Download trained ONNX artifacts and manifest directly into artifacts_dir
        let mut downloaded = 0usize;
        let now_iso = Utc::now().to_rfc3339();
        let mut pulled = Vec::new();
        for name in [
            "diagnosis_rf_healops.onnx",
            "prediction_rf_healops.onnx",
            "manifest.json",
        ] {
            let local_target = state.artifacts_dir.join(name);
            let target_wsl = to_wsl_path(&local_target)?;
            run_wsl_colab(&[
                "download".to_owned(),
                "-s".to_owned(),
                session.to_owned(),
                format!("/content/healops-out/{name}"),
                target_wsl,
            ])
            .await?;
            if let Ok(bytes) = fs::read(&local_target)
                && !bytes.is_empty()
            {
                pulled.push(UploadedArtifactInfo {
                    filename: name.to_owned(),
                    kind: classify_artifact_kind(name),
                    size_bytes: bytes.len(),
                    sha256: hex::encode(Sha256::digest(&bytes)),
                    uploaded_at: now_iso.clone(),
                    source: "colab-wsl".to_owned(),
                });
                downloaded += 1;
            }
        }
        if downloaded < 3 {
            return Err("Colab no generó todos los artefactos ONNX esperados.".to_owned());
        }
        {
            let mut guard = state.inner.write();
            for info in pulled {
                guard
                    .active_artifacts
                    .retain(|existing| existing.filename != info.filename);
                guard.active_artifacts.push(info);
            }
            state.persist(&guard);
        }
        Ok(downloaded)
    }
    .await;

    if let Err(ref raw_err) = result {
        state.emit_training_progress(
            run_id,
            6,
            None,
            "error",
            "Error en entrenamiento",
            Some(colab_error_island_detail(raw_err).to_owned()),
        );
    }
    result
}

pub(super) async fn run_colab_wsl_training(
    State(state): State<TrainingHttpState>,
    Extension(actor): Extension<AuthenticatedUser>,
) -> Response {
    if !actor.role.is_developer() {
        return (
            StatusCode::FORBIDDEN,
            Json(ErrorBody {
                error: "Solo un desarrollador puede iniciar entrenamiento en Colab.".to_owned(),
            }),
        )
            .into_response();
    }
    let doctor = run_colab_doctor_cmd().await;
    if !doctor.ready {
        return (
            StatusCode::PRECONDITION_FAILED,
            Json(ErrorBody {
                error:
                    "Completa primero la configuración de Ubuntu WSL y la autorización de Google."
                        .to_owned(),
            }),
        )
            .into_response();
    }
    let run_id = format!("healops-wsl-{}", Utc::now().format("%Y%m%d-%H%M%S"));
    let now_iso = Utc::now().to_rfc3339();
    let integrations = {
        let mut guard = state.inner.write();
        guard.active_run = Some(TrainingRunState {
            run_id: run_id.clone(),
            dataset_name: "balanced_stratified_dataset.csv".to_owned(),
            hardware: "Google Colab WSL".to_owned(),
            status: "running".to_owned(),
            current_phase: 1,
            started_at: now_iso.clone(),
            updated_at: now_iso.clone(),
            metrics: BTreeMap::new(),
            phases: vec![
                TrainingPhaseState {
                    index: 1,
                    code: "synthetic_balance".to_owned(),
                    title: "Sintéticos iniciales y balanceo".to_owned(),
                    status: "running".to_owned(),
                    summary: Some("Integrando semilla sintética y muestras observadas…".to_owned()),
                    updated_at: Some(now_iso.clone()),
                },
                TrainingPhaseState {
                    index: 2,
                    code: "stratify_sync".to_owned(),
                    title: "Estratificación y sincronización".to_owned(),
                    status: "pending".to_owned(),
                    summary: None,
                    updated_at: None,
                },
                TrainingPhaseState {
                    index: 3,
                    code: "colab_train".to_owned(),
                    title: "Entrenamiento en Google Colab".to_owned(),
                    status: "pending".to_owned(),
                    summary: None,
                    updated_at: None,
                },
                TrainingPhaseState {
                    index: 4,
                    code: "validate_onnx".to_owned(),
                    title: "Validación y activación ONNX".to_owned(),
                    status: "pending".to_owned(),
                    summary: None,
                    updated_at: None,
                },
            ],
        });
        state.persist(&guard);
        guard.integrations.clone()
    };

    let bg_state = state.clone();
    let bg_run_id = run_id.clone();
    tokio::spawn(async move {
        let (phase_title, phase_detail) = training_phase_island_copy(1);
        bg_state.emit_training_progress(
            &bg_run_id,
            1,
            Some(10),
            "running",
            phase_title,
            Some(phase_detail),
        );
        let (csv_bytes, total_rows, class_count) =
            build_balanced_stratified_dataset(&bg_state).await;
        set_colab_run_phase(
            &bg_state,
            1,
            "completed",
            Some(format!(
                "{total_rows} muestras balanceadas en {class_count} clases."
            )),
            "running",
        );

        set_colab_run_phase(
            &bg_state,
            2,
            "running",
            Some("Dataset estratificado listo; sincronizando…".to_owned()),
            "running",
        );
        if integrations.drive_configured() {
            let upload_res =
                upload_csv_to_google_drive(&bg_state.http_client, &integrations, &csv_bytes).await;
            let mut guard = bg_state.inner.write();
            guard.last_drive_upload = Some(upload_res);
            bg_state.persist(&guard);
        }
        set_colab_run_phase(
            &bg_state,
            2,
            "completed",
            Some("Estratificado y listo para Colab.".to_owned()),
            "running",
        );

        set_colab_run_phase(
            &bg_state,
            3,
            "running",
            Some("Ejecutando entrenamiento remoto en Google Colab…".to_owned()),
            "running",
        );
        let dataset_path = bg_state
            .artifacts_dir
            .join("balanced_stratified_dataset.csv");
        let msg = match execute_healops_colab_training(&bg_state, &bg_run_id, &dataset_path).await {
            Ok(_) => {
                set_colab_run_phase(
                    &bg_state,
                    3,
                    "completed",
                    Some("Entrenamiento remoto finalizado.".to_owned()),
                    "running",
                );
                set_colab_run_phase(
                    &bg_state,
                    4,
                    "running",
                    Some("Recargando artefactos ONNX…".to_owned()),
                    "running",
                );
                let (phase_title, phase_detail) = training_phase_island_copy(6);
                bg_state.emit_training_progress(
                    &bg_run_id,
                    6,
                    Some(95),
                    "running",
                    phase_title,
                    Some(phase_detail),
                );
                bg_state.reload_onnx_models();
                set_colab_run_phase(
                    &bg_state,
                    4,
                    "completed",
                    Some("Modelo ONNX activo y verificado.".to_owned()),
                    "completed",
                );
                bg_state.emit_training_progress(
                    &bg_run_id,
                    6,
                    Some(100),
                    "success",
                    "Modelo actualizado",
                    Some("ONNX activo".to_owned()),
                );
                format!(
                    "Entrenamiento {bg_run_id} completado ({total_rows} muestras balanceadas y estratificadas)."
                )
            }
            Err(raw_err) => {
                tracing::warn!(run_id = %bg_run_id, error = %raw_err, "Colab WSL training failed");
                let friendly = humanize_colab_error(&raw_err);
                set_colab_run_phase(&bg_state, 3, "failed", Some(friendly.clone()), "failed");
                friendly
            }
        };
        let mut guard = bg_state.inner.write();
        guard.retraining_schedule.last_triggered_at = Some(Utc::now().to_rfc3339());
        guard.retraining_schedule.last_status = Some(msg);
        bg_state.persist(&guard);
    });
    (
        StatusCode::ACCEPTED,
        Json(serde_json::json!({
            "status": "started",
            "runId": run_id,
            "message": "Entrenamiento lanzado en Google Colab vía Ubuntu WSL."
        })),
    )
        .into_response()
}
