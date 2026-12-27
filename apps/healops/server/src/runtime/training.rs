use std::collections::BTreeMap;
use std::fs;
use std::path::{Path, PathBuf};
use std::sync::Arc;

use axum::extract::{DefaultBodyLimit, Extension, Path as AxumPath, State};
use axum::http::{HeaderMap, StatusCode};
use axum::response::{IntoResponse, Response};
use axum::routing::{get, post};
use axum::{Json, Router};
use chrono::{Duration, Utc};
use jsonwebtoken::{Algorithm, EncodingKey, Header};
use parking_lot::RwLock;
use reqwest::Client;
use serde::{Deserialize, Serialize};
use sha2::{Digest, Sha256};
use uuid::Uuid;

use crate::features::applications::infrastructure::postgres::PostgresApplicationsRepository;
use crate::features::auth::domain::{AioPsRole, AuthenticatedUser};
use crate::features::incidents::domain::{IncidentStatus, IncidentStatusEvent};
use crate::features::intelligence::onnx_diagnosis::{OnnxPrediction, OnnxTreeEnsembleModel};
use crate::features::observability::application::ports::TelemetrySnapshotSource;
use crate::features::observability::domain::{ObservationState, ServiceNode};
use crate::features::rules::application::hybrid_diagnosis::DiagnosisModelEvidence;
use crate::features::rules::domain::RuleThresholds;

const MAX_ARTIFACT_UPLOAD_BYTES: usize = 32 * 1024 * 1024;
const DEFAULT_GITHUB_REPO: &str = "jeffersonmejia/app-personal-distribuidas";
const DEFAULT_GITHUB_BRANCH: &str = "dev";
const DEFAULT_NOTEBOOK_PATH: &str = "apps/workloads/ml/notebooks/notebook.ipynb";
const DEFAULT_DRIVE_FILE_NAME: &str = "healops_latest.csv";
const GOOGLE_DRIVE_TOKEN_URI: &str = "https://oauth2.googleapis.com/token";
const GOOGLE_DRIVE_SCOPE: &str =
    "https://www.googleapis.com/auth/drive.file https://www.googleapis.com/auth/drive";

#[derive(Default)]
struct LoadedOnnxModels {
    diagnosis: Option<(OnnxTreeEnsembleModel, String, String)>,
    prediction: Option<(OnnxTreeEnsembleModel, String, String)>,
}

#[derive(Clone)]
pub struct TrainingHttpState {
    inner: Arc<RwLock<TrainingStore>>,
    models: Arc<RwLock<LoadedOnnxModels>>,
    artifacts_dir: PathBuf,
    state_file: PathBuf,
    telemetry: Arc<dyn TelemetrySnapshotSource>,
    http_client: Client,
    pool: Option<deadpool_postgres::Pool>,
    applications: Option<Arc<PostgresApplicationsRepository>>,
    events: Option<tokio::sync::broadcast::Sender<IncidentStatusEvent>>,
}

#[derive(Clone, Debug, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct RetrainingScheduleConfig {
    #[serde(default)]
    pub enabled: bool,
    #[serde(default = "default_schedule_frequency")]
    pub frequency: String,
    #[serde(default = "default_schedule_hour")]
    pub hour: u8,
    #[serde(default = "default_schedule_min_samples")]
    pub min_new_samples: usize,
    #[serde(default = "default_schedule_dataset_mode")]
    pub dataset_mode: String,
    #[serde(default)]
    pub last_triggered_at: Option<String>,
    #[serde(default)]
    pub last_sample_count: usize,
    #[serde(default)]
    pub last_status: Option<String>,
}

fn default_schedule_frequency() -> String {
    "daily".to_owned()
}

fn default_schedule_hour() -> u8 {
    3
}

fn default_schedule_min_samples() -> usize {
    200
}

fn default_schedule_dataset_mode() -> String {
    "hybrid".to_owned()
}

impl Default for RetrainingScheduleConfig {
    fn default() -> Self {
        Self {
            enabled: false,
            frequency: default_schedule_frequency(),
            hour: default_schedule_hour(),
            min_new_samples: default_schedule_min_samples(),
            dataset_mode: default_schedule_dataset_mode(),
            last_triggered_at: None,
            last_sample_count: 0,
            last_status: None,
        }
    }
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct UpdateRetrainingScheduleRequest {
    enabled: bool,
    frequency: String,
    hour: u8,
    min_new_samples: usize,
    dataset_mode: String,
}

#[derive(Clone, Debug, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
struct TrainingStore {
    sync_token: String,
    active_run: Option<TrainingRunState>,
    active_artifacts: Vec<UploadedArtifactInfo>,
    last_generated_dataset: Option<GeneratedDatasetSummary>,
    #[serde(default)]
    integrations: TrainingIntegrationsConfig,
    #[serde(default)]
    last_drive_upload: Option<DriveUploadResult>,
    #[serde(default)]
    decisions: Vec<OnnxDecisionItem>,
    #[serde(default)]
    retraining_schedule: RetrainingScheduleConfig,
}

#[derive(Clone, Debug, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct OnnxDecisionItem {
    pub id: String,
    pub service_id: String,
    pub service_name: String,
    pub diagnosis_label: String,
    pub confidence: f64,
    pub incident_probability_60s: f64,
    pub severity: String,
    pub mode: String,
    #[serde(default = "default_decision_source")]
    pub source: String,
    #[serde(default)]
    pub justification: String,
    pub proposed_action: String,
    pub status: String,
    pub summary: String,
    pub decided_by: Option<String>,
    pub created_at: String,
    pub updated_at: String,
}

fn default_decision_source() -> String {
    "MODEL".to_owned()
}

#[derive(Clone, Debug, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct TrainingIntegrationsConfig {
    #[serde(default)]
    pub public_healops_url: String,
    #[serde(default = "default_github_repo")]
    pub github_repo: String,
    #[serde(default = "default_github_branch")]
    pub github_branch: String,
    #[serde(default = "default_notebook_path")]
    pub github_notebook_path: String,
    #[serde(default)]
    pub github_token: Option<String>,
    #[serde(default)]
    pub drive_folder_id: String,
    #[serde(default = "default_drive_file_name")]
    pub drive_file_name: String,
    #[serde(default)]
    pub drive_service_account_json: Option<String>,
    #[serde(default)]
    pub drive_service_account_email: Option<String>,
}

fn default_github_repo() -> String {
    DEFAULT_GITHUB_REPO.to_owned()
}

fn default_github_branch() -> String {
    DEFAULT_GITHUB_BRANCH.to_owned()
}

fn default_notebook_path() -> String {
    DEFAULT_NOTEBOOK_PATH.to_owned()
}

fn default_drive_file_name() -> String {
    DEFAULT_DRIVE_FILE_NAME.to_owned()
}

impl Default for TrainingIntegrationsConfig {
    fn default() -> Self {
        Self {
            public_healops_url: String::new(),
            github_repo: default_github_repo(),
            github_branch: default_github_branch(),
            github_notebook_path: default_notebook_path(),
            github_token: None,
            drive_folder_id: String::new(),
            drive_file_name: default_drive_file_name(),
            drive_service_account_json: None,
            drive_service_account_email: None,
        }
    }
}

impl TrainingIntegrationsConfig {
    fn colab_notebook_url(&self) -> String {
        let repo = if self.github_repo.trim().is_empty() {
            DEFAULT_GITHUB_REPO
        } else {
            self.github_repo.trim()
        };
        let branch = if self.github_branch.trim().is_empty() {
            DEFAULT_GITHUB_BRANCH
        } else {
            self.github_branch.trim()
        };
        let path = if self.github_notebook_path.trim().is_empty() {
            DEFAULT_NOTEBOOK_PATH
        } else {
            self.github_notebook_path.trim().trim_start_matches('/')
        };
        format!("https://colab.research.google.com/github/{repo}/blob/{branch}/{path}")
    }

    fn drive_configured(&self) -> bool {
        !self.drive_folder_id.trim().is_empty()
            && self
                .drive_service_account_json
                .as_deref()
                .is_some_and(|v| !v.trim().is_empty())
    }
}

#[derive(Clone, Debug, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct DriveUploadResult {
    pub status: String,
    pub file_id: Option<String>,
    pub file_name: String,
    pub web_view_link: Option<String>,
    pub uploaded_at: String,
    pub error: Option<String>,
}

#[derive(Clone, Debug, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct TrainingPhaseState {
    pub index: u8,
    pub code: String,
    pub title: String,
    pub status: String,
    pub summary: Option<String>,
    pub updated_at: Option<String>,
}

#[derive(Clone, Debug, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct TrainingRunState {
    pub run_id: String,
    pub dataset_name: String,
    pub hardware: String,
    pub status: String,
    pub current_phase: u8,
    pub started_at: String,
    pub updated_at: String,
    pub metrics: BTreeMap<String, serde_json::Value>,
    pub phases: Vec<TrainingPhaseState>,
}

#[derive(Clone, Debug, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct UploadedArtifactInfo {
    pub filename: String,
    pub kind: String,
    pub size_bytes: usize,
    pub sha256: String,
    pub uploaded_at: String,
    pub source: String,
}

#[derive(Clone, Debug, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct GeneratedDatasetSummary {
    pub filename: String,
    pub scenario_id: String,
    pub scenario_label: String,
    pub row_count: usize,
    pub services: Vec<String>,
    pub label_counts: BTreeMap<String, usize>,
    pub baseline_end_utc: String,
    pub generated_at: String,
}

#[derive(Clone, Debug, Serialize)]
#[serde(rename_all = "camelCase")]
struct BaseDatasetOption {
    id: &'static str,
    name: &'static str,
    source: &'static str,
    repo_id: &'static str,
    recommended: bool,
    size_hint: &'static str,
    summary: &'static str,
    fault_classes: Vec<&'static str>,
}

#[derive(Clone, Debug, Serialize)]
#[serde(rename_all = "camelCase")]
struct ScenarioPreset {
    id: &'static str,
    name: &'static str,
    category: &'static str,
    summary: &'static str,
    default_rows: usize,
    labels: Vec<&'static str>,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
struct TrainingStateResponse {
    sync_token: Option<String>,
    sync_token_masked: String,
    colab_notebook_url: String,
    public_healops_url: String,
    drive_configured: bool,
    drive_file_name: String,
    last_drive_upload: Option<DriveUploadResult>,
    onnx_ready: bool,
    manifest: Option<serde_json::Value>,
    real_samples_collected: usize,
    real_capture_schedule: String,
    base_datasets: Vec<BaseDatasetOption>,
    scenarios: Vec<ScenarioPreset>,
    active_run: Option<TrainingRunState>,
    active_artifacts: Vec<UploadedArtifactInfo>,
    last_generated_dataset: Option<GeneratedDatasetSummary>,
    retraining_schedule: RetrainingScheduleConfig,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
struct TrainingIntegrationsResponse {
    public_healops_url: String,
    github_repo: String,
    github_branch: String,
    github_notebook_path: String,
    has_github_token: bool,
    colab_notebook_url: String,
    drive_folder_id: String,
    drive_file_name: String,
    has_drive_credentials: bool,
    drive_service_account_email: Option<String>,
    drive_configured: bool,
    last_drive_upload: Option<DriveUploadResult>,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct UpdateTrainingIntegrationsRequest {
    #[serde(default)]
    public_healops_url: Option<String>,
    #[serde(default)]
    github_repo: Option<String>,
    #[serde(default)]
    github_branch: Option<String>,
    #[serde(default)]
    github_notebook_path: Option<String>,
    #[serde(default)]
    github_token: Option<String>,
    #[serde(default)]
    clear_github_token: bool,
    #[serde(default)]
    drive_folder_id: Option<String>,
    #[serde(default)]
    drive_file_name: Option<String>,
    #[serde(default)]
    drive_service_account_json: Option<String>,
    #[serde(default)]
    clear_drive_credentials: bool,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct GenerateDatasetRequest {
    scenario_id: String,
    #[serde(default = "default_row_count")]
    row_count: usize,
    #[serde(default)]
    service_ids: Vec<String>,
    #[serde(default = "default_true")]
    include_live_baseline: bool,
}

fn default_row_count() -> usize {
    10_000
}

fn default_true() -> bool {
    true
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
struct GenerateDatasetResponse {
    summary: GeneratedDatasetSummary,
    csv_content: String,
    drive_upload: Option<DriveUploadResult>,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct ColabPhaseReportRequest {
    run_id: String,
    phase_index: u8,
    status: String,
    #[serde(default)]
    summary: Option<String>,
    #[serde(default)]
    hardware: Option<String>,
    #[serde(default)]
    dataset_name: Option<String>,
    #[serde(default)]
    metrics: BTreeMap<String, serde_json::Value>,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct ArtifactUploadItem {
    filename: String,
    content_base64: String,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct ArtifactUploadRequest {
    files: Vec<ArtifactUploadItem>,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
struct ArtifactUploadResponse {
    uploaded: Vec<UploadedArtifactInfo>,
    onnx_ready: bool,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
struct ErrorBody {
    error: String,
}

impl TrainingHttpState {
    pub fn new(telemetry: Arc<dyn TelemetrySnapshotSource>) -> Self {
        let artifacts_dir = std::env::var_os("AIOPS_TRAINING_STATE_DIR")
            .map(PathBuf::from)
            .filter(|p| !p.as_os_str().is_empty())
            .unwrap_or_else(|| PathBuf::from(".local").join("training-artifacts"));
        let _ = fs::create_dir_all(&artifacts_dir);
        let state_file = artifacts_dir.join("training_state.json");
        let store = load_store(&state_file).unwrap_or_else(|| {
            let fresh = TrainingStore {
                sync_token: generate_sync_token(),
                active_run: None,
                active_artifacts: Vec::new(),
                last_generated_dataset: None,
                integrations: TrainingIntegrationsConfig::default(),
                last_drive_upload: None,
                decisions: Vec::new(),
                retraining_schedule: RetrainingScheduleConfig::default(),
            };
            let _ = save_store(&state_file, &fresh);
            fresh
        });
        let http_client = Client::builder()
            .timeout(std::time::Duration::from_secs(30))
            .build()
            .unwrap_or_else(|_| Client::new());
        let state = Self {
            inner: Arc::new(RwLock::new(store)),
            models: Arc::new(RwLock::new(LoadedOnnxModels::default())),
            artifacts_dir,
            state_file,
            telemetry,
            http_client,
            pool: None,
            applications: None,
            events: None,
        };
        state.reload_onnx_models();
        state
    }

    pub fn with_runtime_deps(
        mut self,
        pool: deadpool_postgres::Pool,
        applications: Arc<PostgresApplicationsRepository>,
        events: tokio::sync::broadcast::Sender<IncidentStatusEvent>,
    ) -> Self {
        self.pool = Some(pool);
        self.applications = Some(applications);
        self.events = Some(events);
        self
    }

    pub fn read_manifest(&self) -> Option<serde_json::Value> {
        let bytes = fs::read(self.artifacts_dir.join("manifest.json")).ok()?;
        serde_json::from_slice(&bytes).ok()
    }

    pub fn real_samples_count(&self) -> usize {
        let path = self.artifacts_dir.join("real_telemetry_buffer.csv");
        let Ok(content) = fs::read_to_string(&path) else {
            return 0;
        };
        content.lines().count().saturating_sub(1)
    }

    pub fn append_real_telemetry_sample(&self) {
        let Ok(snapshot) = self.telemetry.latest_snapshot() else {
            return;
        };
        let path = self.artifacts_dir.join("real_telemetry_buffer.csv");
        let needs_header = !path.is_file();
        let now_iso = Utc::now().to_rfc3339();
        let mut lines = String::new();
        if needs_header {
            lines.push_str("timestamp_utc,service_id,requests_per_second,http_error_rate,http_p50_ms,http_p95_ms,http_p99_ms,cpu_usage_ratio,memory_usage_ratio,jvm_heap_usage_ratio,hikari_active_ratio,dependency_failure_ratio,container_running_ratio,diagnosis_label,incident_in_next_60s\n");
        }
        let mut added = 0usize;
        for node in snapshot.topology.nodes {
            if node.id == "aiops-app" || node.is_database() {
                continue;
            }
            let rps = node.requests_per_second.unwrap_or(0.0);
            let err = if node.state == ObservationState::Down {
                1.0
            } else {
                node.http5xx_rate.unwrap_or(0.0)
            };
            let p50 = node.http_p50_milliseconds.unwrap_or(0.0);
            let p95 = node.http_p95_milliseconds.unwrap_or(p50);
            let p99 = node.http_p99_milliseconds.unwrap_or(p95);
            let cpu = node.process_cpu_usage_ratio.unwrap_or(0.0);
            let mem = node.system_memory_usage_ratio.unwrap_or(0.0);
            let heap = node.jvm_heap_usage_ratio.unwrap_or(mem * 0.8);
            let running = if node.state == ObservationState::Down {
                0.0
            } else {
                1.0
            };
            let label = if node.state == ObservationState::Down {
                "dependency_unavailable"
            } else if err >= 0.05 {
                "http_5xx"
            } else if cpu >= 0.85 || mem >= 0.88 {
                "resource_saturation"
            } else if p95 >= 400.0 {
                "elevated_latency"
            } else {
                "healthy"
            };
            let inc_next = usize::from(label != "healthy");
            lines.push_str(&format!(
                "{now_iso},{},{rps:.2},{err:.4},{p50:.2},{p95:.2},{p99:.2},{cpu:.4},{mem:.4},{heap:.4},0.2000,0.0000,{running:.1},{label},{inc_next}\n",
                node.id
            ));
            added += 1;
        }
        if added > 0
            && let Ok(mut file) = fs::OpenOptions::new().create(true).append(true).open(&path)
        {
            use std::io::Write;
            let _ = file.write_all(lines.as_bytes());
        }
    }

    pub fn reload_onnx_models(&self) {
        let diag_path = self.artifacts_dir.join("diagnosis_rf_healops.onnx");
        let pred_path = self.artifacts_dir.join("prediction_rf_healops.onnx");
        let diag = load_model_with_sha(&diag_path);
        let pred = load_model_with_sha(&pred_path);
        let loaded_diag = diag.as_ref().map(|(m, _, _)| m.tree_count());
        let loaded_pred = pred.as_ref().map(|(m, _, _)| m.tree_count());
        {
            let mut guard = self.models.write();
            guard.diagnosis = diag;
            guard.prediction = pred;
        }
        if let (Some(dt), Some(pt)) = (loaded_diag, loaded_pred) {
            tracing::info!(
                diagnosis_trees = dt,
                prediction_trees = pt,
                "Loaded active HealOps ONNX Random Forest models into memory"
            );
        }
    }

    pub fn diagnosis_model_evidence(&self, node: &ServiceNode) -> Option<DiagnosisModelEvidence> {
        let guard = self.models.read();
        let (model, artifact_id, sha256) = guard.diagnosis.as_ref()?;
        let features = extract_service_features(node);
        let pred = model.predict(&features);
        Some(DiagnosisModelEvidence {
            artifact_id: artifact_id.clone(),
            sha256: sha256.clone(),
            decision_eligible: false,
            fault_label: Some(pred.label),
        })
    }

    fn persist(&self, store: &TrainingStore) {
        let _ = save_store(&self.state_file, store);
    }

    fn verify_sync_token(&self, headers: &HeaderMap) -> bool {
        let provided = headers
            .get("x-training-token")
            .and_then(|v| v.to_str().ok())
            .map(str::trim)
            .unwrap_or("");
        if provided.is_empty() {
            return false;
        }
        let expected = self.inner.read().sync_token.clone();
        constant_time_eq(provided.as_bytes(), expected.as_bytes())
    }
}

pub fn protected_router(state: TrainingHttpState) -> Router {
    Router::new()
        .route("/api/v1/training/state", get(get_training_state))
        .route(
            "/api/v1/training/model/inference",
            get(get_live_model_inference),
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

fn percent_encode_query(input: &str) -> String {
    let mut out = String::with_capacity(input.len() * 2);
    for byte in input.bytes() {
        if byte.is_ascii_alphanumeric() || matches!(byte, b'-' | b'_' | b'.' | b'~') {
            out.push(byte as char);
        } else {
            out.push_str(&format!("%{byte:02X}"));
        }
    }
    out
}

fn generate_sync_token() -> String {
    format!(
        "hltr_{}{}",
        Uuid::new_v4().simple(),
        Uuid::new_v4().simple()
    )
}

fn mask_token(token: &str) -> String {
    if token.len() <= 12 {
        return "••••••••".to_owned();
    }
    format!("{}••••••••{}", &token[..8], &token[token.len() - 4..])
}

fn constant_time_eq(a: &[u8], b: &[u8]) -> bool {
    if a.len() != b.len() {
        return false;
    }
    let mut diff = 0u8;
    for (&x, &y) in a.iter().zip(b.iter()) {
        diff |= x ^ y;
    }
    diff == 0
}

fn load_store(path: &Path) -> Option<TrainingStore> {
    let bytes = fs::read(path).ok()?;
    serde_json::from_slice(&bytes).ok()
}

fn save_store(path: &Path, store: &TrainingStore) -> std::io::Result<()> {
    if let Some(parent) = path.parent() {
        fs::create_dir_all(parent)?;
    }
    let tmp = path.with_extension("json.tmp");
    let bytes = serde_json::to_vec_pretty(store)
        .map_err(|e| std::io::Error::new(std::io::ErrorKind::InvalidData, e))?;
    fs::write(&tmp, bytes)?;
    fs::rename(tmp, path)?;
    Ok(())
}

fn default_crisp_dm_phases() -> Vec<TrainingPhaseState> {
    let defs = [
        (1, "business_understanding", "Definición del objetivo"),
        (2, "data_understanding", "Exploración de telemetría"),
        (3, "data_preparation", "Limpieza y ventanas temporales"),
        (4, "modeling", "Entrenamiento Random Forest"),
        (5, "evaluation", "Validación holdout y F1"),
        (6, "deployment", "Exportación ONNX y manifiesto"),
    ];
    defs.into_iter()
        .map(|(index, code, title)| TrainingPhaseState {
            index,
            code: code.to_owned(),
            title: title.to_owned(),
            status: "pending".to_owned(),
            summary: None,
            updated_at: None,
        })
        .collect()
}

fn base_dataset_catalog() -> Vec<BaseDatasetOption> {
    vec![
        BaseDatasetOption {
            id: "rcaeval-hybrid",
            name: "RCAEval (RE1-OB + RE2-OB) + CSV HealOps",
            source: "HuggingFace",
            repo_id: "phamquiluan/RCAEval",
            recommended: true,
            size_hint: "6 clases reales, holdout externo",
            summary: "Dataset base principal para entrenar Random Forest híbrido y evaluar sobre fallos reales de microservicios (CPU, memoria, latencia, pérdida de red y dependencias).",
            fault_classes: vec![
                "healthy",
                "elevated_latency",
                "http_5xx",
                "resource_saturation",
                "dependency_unavailable",
                "network_impairment",
            ],
        },
        BaseDatasetOption {
            id: "openrca2",
            name: "OpenRCA 2.0",
            source: "HuggingFace",
            repo_id: "OpenRCA/OpenRCA-2.0",
            recommended: false,
            size_hint: "Multi-servicio, trazas y métricas",
            summary: "Conjunto público extendido de diagnóstico de causa raíz para validar generalización de alertas en sistemas distribuidos complejos.",
            fault_classes: vec![
                "healthy",
                "elevated_latency",
                "http_5xx",
                "resource_saturation",
                "dependency_unavailable",
            ],
        },
        BaseDatasetOption {
            id: "healops-csv-only",
            name: "Telemetría exportada de HealOps (CSV)",
            source: "Exportación local",
            repo_id: "healops_telemetry.csv",
            recommended: false,
            size_hint: "15 columnas normalizadas",
            summary: "Datos generados con los escenarios de tus microservicios (Auth, Productos y Pedidos) en el esquema exacto del cuaderno CRISP-DM.",
            fault_classes: vec![
                "healthy",
                "elevated_latency",
                "http_5xx",
                "resource_saturation",
                "dependency_unavailable",
                "db_pool_exhaustion",
                "grpc_cascade_failure",
                "traffic_anomaly_abuse",
            ],
        },
    ]
}

fn scenario_presets() -> Vec<ScenarioPreset> {
    vec![
        ScenarioPreset {
            id: "mixed_full",
            name: "Suite completa híbrida",
            category: "Recomendado",
            summary: "Combina línea base saludable y las 7 familias de fallo (HTTP, recursos, BD HikariCP, cascada gRPC y tráfico anómalo) con ventanas de aviso previo de 60 s.",
            default_rows: 21_000,
            labels: vec![
                "healthy",
                "elevated_latency",
                "http_5xx",
                "resource_saturation",
                "dependency_unavailable",
                "db_pool_exhaustion",
                "grpc_cascade_failure",
                "traffic_anomaly_abuse",
            ],
        },
        ScenarioPreset {
            id: "healthy_baseline",
            name: "Línea base saludable",
            category: "Calibración",
            summary: "Tráfico estable sin incidentes para calibrar el detector no supervisado (Isolation Forest) y fijar cuantiles normales.",
            default_rows: 5_000,
            labels: vec!["healthy"],
        },
        ScenarioPreset {
            id: "elevated_latency",
            name: "Latencia elevada progresiva",
            category: "Rendimiento",
            summary: "Degradación gradual en p50, p95 y p99 con rampas previas de 60 s ideales para entrenamiento predictivo.",
            default_rows: 10_000,
            labels: vec!["healthy", "elevated_latency"],
        },
        ScenarioPreset {
            id: "http_5xx",
            name: "Tormenta de errores HTTP 5xx",
            category: "Disponibilidad",
            summary: "Picos abruptos de tasa de error 5xx y caída de respuestas exitosas en microservicios bajo carga.",
            default_rows: 10_000,
            labels: vec!["healthy", "http_5xx"],
        },
        ScenarioPreset {
            id: "resource_saturation",
            name: "Saturación de CPU y memoria",
            category: "Recursos",
            summary: "Presión sostenida de CPU, memoria RAM, heap JVM y pool Hikari hasta alcanzar umbrales críticos.",
            default_rows: 10_000,
            labels: vec!["healthy", "resource_saturation"],
        },
        ScenarioPreset {
            id: "dependency_cascade",
            name: "Fallo en cascada de dependencias",
            category: "Topología",
            summary: "Incremento en fallos de llamadas upstream hacia base de datos y servicios dependientes con impacto en latencia.",
            default_rows: 10_000,
            labels: vec!["healthy", "dependency_unavailable"],
        },
        ScenarioPreset {
            id: "db_pool_exhaustion",
            name: "Agotamiento del pool de base de datos",
            category: "Base de datos",
            summary: "Saturación sostenida de conexiones HikariCP en PostgreSQL con aumento de latencia sin saturación de CPU.",
            default_rows: 10_000,
            labels: vec!["healthy", "db_pool_exhaustion"],
        },
        ScenarioPreset {
            id: "grpc_cascade_failure",
            name: "Degradación en cascada gRPC",
            category: "Comunicación",
            summary: "Propagación de latencia y fallos en llamadas gRPC entre Pedidos y Productos con apertura de circuit breaker.",
            default_rows: 10_000,
            labels: vec!["healthy", "grpc_cascade_failure"],
        },
        ScenarioPreset {
            id: "traffic_anomaly_abuse",
            name: "Tráfico anómalo o abuso de red",
            category: "Seguridad",
            summary: "Ráfagas súbitas de solicitudes con picos de errores 4xx compatibles con abuso o tráfico no legítimo.",
            default_rows: 10_000,
            labels: vec!["healthy", "traffic_anomaly_abuse"],
        },
    ]
}

fn onnx_artifacts_ready(artifacts: &[UploadedArtifactInfo]) -> bool {
    let has_diagnosis = artifacts.iter().any(|a| a.kind == "diagnosis_onnx");
    let has_prediction = artifacts.iter().any(|a| a.kind == "prediction_onnx");
    let has_manifest = artifacts.iter().any(|a| a.kind == "manifest");
    has_diagnosis && (has_prediction || has_manifest)
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
struct ServiceOnnxInference {
    service_id: String,
    service_name: String,
    features: [f32; 5],
    diagnosis: OnnxPrediction,
    incident_in_next_60s: bool,
    incident_probability_60s: f64,
    prediction_inference_micros: u64,
    #[serde(skip_serializing)]
    http_p95_ms: Option<f64>,
    #[serde(skip_serializing)]
    http5xx_rate: Option<f64>,
    #[serde(skip_serializing)]
    cpu_ratio: Option<f64>,
    #[serde(skip_serializing)]
    ram_ratio: Option<f64>,
    #[serde(skip_serializing)]
    node_state: ObservationState,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
struct LiveModelInferenceResponse {
    model_active: bool,
    run_id: Option<String>,
    diagnosis_trees: usize,
    prediction_trees: usize,
    services: Vec<ServiceOnnxInference>,
    decisions: Vec<OnnxDecisionItem>,
}

fn load_model_with_sha(path: &Path) -> Option<(OnnxTreeEnsembleModel, String, String)> {
    let bytes = fs::read(path).ok()?;
    let sha = hex::encode(Sha256::digest(&bytes));
    let model = OnnxTreeEnsembleModel::from_bytes(&bytes).ok()?;
    let artifact_id = path
        .file_name()
        .and_then(|s| s.to_str())
        .unwrap_or("model.onnx")
        .to_owned();
    Some((model, artifact_id, sha))
}

fn extract_service_features(node: &ServiceNode) -> [f32; 5] {
    if node.state == ObservationState::Down {
        return [1.0, 4.0, 8.0, 0.0, 0.0];
    }
    let err = node.http5xx_rate.unwrap_or(0.0).clamp(0.0, 1.0) as f32;
    let lat_mean_s = (node
        .http_p50_milliseconds
        .or(node.http_p95_milliseconds)
        .unwrap_or(0.0)
        / 1000.0)
        .clamp(0.0, 30.0) as f32;
    let lat_max_s = (node
        .http_p99_milliseconds
        .or(node.http_p95_milliseconds)
        .unwrap_or(0.0)
        / 1000.0)
        .max(f64::from(lat_mean_s))
        .clamp(0.0, 30.0) as f32;
    let cpu_mean = node.process_cpu_usage_ratio.unwrap_or(0.0).clamp(0.0, 1.0) as f32;
    let cpu_max = (cpu_mean * 1.15).min(1.0);
    [err, lat_mean_s, lat_max_s, cpu_mean, cpu_max]
}

async fn get_live_model_inference(State(state): State<TrainingHttpState>) -> impl IntoResponse {
    let run_id = state
        .inner
        .read()
        .active_run
        .as_ref()
        .map(|r| r.run_id.clone());
    let (diag_opt, pred_opt) = {
        let guard = state.models.read();
        (
            guard.diagnosis.as_ref().map(|(m, _, _)| m.clone()),
            guard.prediction.as_ref().map(|(m, _, _)| m.clone()),
        )
    };
    let Some(diag_model) = diag_opt else {
        let decisions = state.inner.read().decisions.clone();
        return (
            StatusCode::OK,
            Json(LiveModelInferenceResponse {
                model_active: false,
                run_id,
                diagnosis_trees: 0,
                prediction_trees: 0,
                services: Vec::new(),
                decisions,
            }),
        );
    };

    let diag_trees = diag_model.tree_count();
    let pred_trees = pred_opt
        .as_ref()
        .map_or(0, OnnxTreeEnsembleModel::tree_count);
    let services = evaluate_all_services(&state, &diag_model, pred_opt.as_ref());
    process_onnx_decisions(&state, &services).await;
    let decisions = state.inner.read().decisions.clone();

    (
        StatusCode::OK,
        Json(LiveModelInferenceResponse {
            model_active: true,
            run_id,
            diagnosis_trees: diag_trees,
            prediction_trees: pred_trees,
            services,
            decisions,
        }),
    )
}

pub fn spawn_onnx_monitor(state: TrainingHttpState) -> tokio::task::JoinHandle<()> {
    tokio::spawn(async move {
        let mut interval = tokio::time::interval(std::time::Duration::from_secs(10));
        interval.set_missed_tick_behavior(tokio::time::MissedTickBehavior::Skip);
        let mut tick_count: u64 = 0;
        loop {
            interval.tick().await;
            tick_count = tick_count.wrapping_add(1);
            if tick_count % 6 == 1 {
                state.append_real_telemetry_sample();
                maybe_run_scheduled_retraining(&state).await;
            }
            let (diag_opt, pred_opt) = {
                let guard = state.models.read();
                (
                    guard.diagnosis.as_ref().map(|(m, _, _)| m.clone()),
                    guard.prediction.as_ref().map(|(m, _, _)| m.clone()),
                )
            };
            if let Some(diag_model) = diag_opt {
                let services = evaluate_all_services(&state, &diag_model, pred_opt.as_ref());
                process_onnx_decisions(&state, &services).await;
            } else {
                process_rule_fallback_decisions(&state).await;
            }
        }
    })
}

fn evaluate_all_services(
    state: &TrainingHttpState,
    diag_model: &OnnxTreeEnsembleModel,
    pred_opt: Option<&OnnxTreeEnsembleModel>,
) -> Vec<ServiceOnnxInference> {
    let mut services = Vec::new();
    if let Ok(snapshot) = state.telemetry.latest_snapshot() {
        for node in snapshot.topology.nodes {
            if node.id == "aiops-app" || node.is_database() {
                continue;
            }
            let features = extract_service_features(&node);
            let diagnosis = diag_model.predict(&features);
            let (incident_in_next_60s, incident_probability_60s, prediction_inference_micros) =
                if let Some(pred_model) = pred_opt {
                    let pred = pred_model.predict(&features);
                    let prob = pred.probabilities.get("1").copied().unwrap_or(0.0);
                    (pred.label == "1", prob, pred.inference_micros)
                } else {
                    (false, 0.0, 0)
                };
            services.push(ServiceOnnxInference {
                service_id: node.id,
                service_name: node.name,
                features,
                diagnosis,
                incident_in_next_60s,
                incident_probability_60s,
                prediction_inference_micros,
                http_p95_ms: node.http_p95_milliseconds,
                http5xx_rate: node.http5xx_rate,
                cpu_ratio: node.process_cpu_usage_ratio,
                ram_ratio: node.jvm_heap_usage_ratio.or(node.system_memory_usage_ratio),
                node_state: node.state,
            });
        }
    }
    services
}

fn service_health_probe_url(service_id: &str) -> Option<&'static str> {
    match service_id {
        "microservices-auth" => Some("http://127.0.0.1:18084/actuator/health"),
        "microservices-products" => Some("http://127.0.0.1:18082/actuator/health"),
        "microservices-orders" => Some("http://127.0.0.1:18083/actuator/health"),
        _ => None,
    }
}

async fn run_safe_service_probe(client: &Client, service_id: &str) -> String {
    let Some(url) = service_health_probe_url(service_id) else {
        return "Verificación preventiva completada sobre telemetría activa.".to_owned();
    };
    match client.get(url).send().await {
        Ok(resp) if resp.status().is_success() => {
            format!(
                "Sonda preventiva HTTP {} OK en {}.",
                resp.status().as_u16(),
                service_id
            )
        }
        Ok(resp) => {
            format!(
                "Sonda preventiva respondió HTTP {} en {}.",
                resp.status().as_u16(),
                service_id
            )
        }
        Err(_) => {
            format!("Sonda preventiva sin respuesta directa en {service_id}; alerta registrada.")
        }
    }
}

async fn load_active_thresholds(state: &TrainingHttpState) -> RuleThresholds {
    if let Some(repo) = &state.applications
        && let Ok(Some(thresholds)) = repo.get_thresholds_by_slug("microservices-lab").await
    {
        return thresholds;
    }
    RuleThresholds::default()
}

async fn record_onnx_notification(state: &TrainingHttpState, decision: &OnnxDecisionItem) {
    let Some(pool) = &state.pool else {
        return;
    };
    let Ok(mut conn) = pool.get().await else {
        return;
    };
    let Ok(tx) = conn.transaction().await else {
        return;
    };
    let fingerprint = format!("onnx:{}:{}", decision.service_id, decision.diagnosis_label);
    let now_iso = decision.created_at.clone();
    let sev_db = if decision.severity == "CRITICAL" {
        "CRITICAL"
    } else {
        "WARNING"
    };
    let title = format!(
        "{}: {}",
        decision.service_name,
        match decision.diagnosis_label.as_str() {
            "elevated_latency" => "Latencia p95 crítica",
            "http_5xx" => "Errores HTTP 5xx críticos",
            "resource_saturation" => "Saturación de recursos",
            "dependency_unavailable" => "Servicio o dependencia caída",
            "db_pool_exhaustion" => "Pool de base de datos agotado",
            "grpc_cascade_failure" => "Cascada de fallos gRPC",
            "traffic_anomaly_abuse" => "Tráfico anómalo detectado",
            _ => "Anomalía crítica detectada",
        }
    );

    let existing = tx
        .query_opt(
            "SELECT id, correlation_id FROM aiops.ops_incidents WHERE fingerprint = $1 AND status NOT IN ('RESUELTO', 'FALLIDO') FOR UPDATE",
            &[&fingerprint],
        )
        .await
        .ok()
        .flatten();

    let (incident_id, correlation_id) = if let Some(row) = existing {
        let id: Uuid = row.get("id");
        let corr: Uuid = row.get("correlation_id");
        let _ = tx
            .execute(
                "UPDATE aiops.ops_incidents SET severity = $2, evidence_summary = $3, last_observed_at = $4::text::timestamptz WHERE id = $1",
                &[&id, &sev_db, &decision.summary, &now_iso],
            )
            .await;
        (id, corr)
    } else {
        let id = Uuid::new_v4();
        let corr = Uuid::new_v4();
        if tx
            .execute(
                "INSERT INTO aiops.ops_incidents (id, fingerprint, correlation_id, service_id, severity, status, title, evidence_summary, first_observed_at, last_observed_at) VALUES ($1, $2, $3, $4, $5, 'DETECTADO', $6, $7, $8::text::timestamptz, $8::text::timestamptz)",
                &[
                    &id,
                    &fingerprint,
                    &corr,
                    &decision.service_id,
                    &sev_db,
                    &title,
                    &decision.summary,
                    &now_iso,
                ],
            )
            .await
            .is_err()
        {
            return;
        }
        (id, corr)
    };

    let event_id = Uuid::new_v4();
    let inserted = tx
        .query_one(
            "INSERT INTO aiops.ops_incident_events (id, incident_id, correlation_id, event_type, summary, occurred_at) VALUES ($1, $2, $3, 'DIAGNOSIS', $4, $5::text::timestamptz) RETURNING to_char(occurred_at AT TIME ZONE 'UTC', 'YYYY-MM-DD\"T\"HH24:MI:SS.US\"Z\"') AS at",
            &[&event_id, &incident_id, &correlation_id, &decision.summary, &now_iso],
        )
        .await;
    let Ok(event_row) = inserted else {
        return;
    };
    let at: String = event_row.get("at");
    if tx.commit().await.is_err() {
        return;
    }

    if let Some(sender) = &state.events {
        let _ = sender.send(IncidentStatusEvent::new(
            incident_id,
            correlation_id,
            IncidentStatus::Detectado,
            at,
        ));
    }
}

async fn process_onnx_decisions(state: &TrainingHttpState, services: &[ServiceOnnxInference]) {
    let now = Utc::now();
    let now_iso = now.to_rfc3339();
    let thresholds = load_active_thresholds(state).await;

    for svc in services {
        let is_fault = svc.diagnosis.label != "healthy";
        let high_risk = svc.incident_in_next_60s && svc.incident_probability_60s >= 0.65;
        let latency_breach = svc
            .http_p95_ms
            .is_some_and(|ms| ms > thresholds.latency_p95_ms_threshold);
        let http5xx_breach = svc
            .http5xx_rate
            .is_some_and(|rate| rate >= thresholds.http5xx_rate_threshold);
        let cpu_breach = svc
            .cpu_ratio
            .is_some_and(|r| r >= thresholds.cpu_usage_threshold);
        let ram_breach = svc
            .ram_ratio
            .is_some_and(|r| r >= thresholds.memory_usage_threshold);
        let down_breach = svc.node_state == ObservationState::Down;

        if !is_fault
            && !high_risk
            && !latency_breach
            && !http5xx_breach
            && !cpu_breach
            && !ram_breach
            && !down_breach
        {
            continue;
        }

        let effective_label = if down_breach {
            "dependency_unavailable".to_owned()
        } else if http5xx_breach {
            "http_5xx".to_owned()
        } else if latency_breach {
            "elevated_latency".to_owned()
        } else if cpu_breach || ram_breach {
            "resource_saturation".to_owned()
        } else if is_fault {
            svc.diagnosis.label.clone()
        } else {
            "predictive_warning_60s".to_owned()
        };

        let is_critical = matches!(
            effective_label.as_str(),
            "http_5xx"
                | "resource_saturation"
                | "dependency_unavailable"
                | "db_pool_exhaustion"
                | "grpc_cascade_failure"
                | "traffic_anomaly_abuse"
        ) || latency_breach
            || http5xx_breach
            || cpu_breach
            || ram_breach
            || down_breach;

        let recently_recorded = {
            let guard = state.inner.read();
            guard.decisions.iter().any(|item| {
                item.service_id == svc.service_id
                    && item.diagnosis_label == effective_label
                    && (item.status == "pending_approval"
                        || chrono::DateTime::parse_from_rfc3339(&item.created_at)
                            .ok()
                            .is_some_and(|dt| (now - dt.with_timezone(&Utc)).num_seconds() < 90))
            })
        };
        if recently_recorded {
            continue;
        }

        let decision = if effective_label == "dependency_unavailable" {
            let recovery_note = trigger_local_service_recovery(&svc.service_id)
                .unwrap_or_else(|| "Orden de arranque automático enviada.".to_owned());
            let completed_iso = Utc::now().to_rfc3339();
            OnnxDecisionItem {
                id: Uuid::new_v4().to_string(),
                service_id: svc.service_id.clone(),
                service_name: svc.service_name.clone(),
                diagnosis_label: effective_label,
                confidence: svc.diagnosis.confidence,
                incident_probability_60s: svc.incident_probability_60s,
                severity: "CRITICAL".to_owned(),
                mode: "auto_mitigated".to_owned(),
                source: "MODEL".to_owned(),
                justification:
                    "Servicio caído levantado automáticamente sin requerir aprobación humana."
                        .to_owned(),
                proposed_action: "Levantar servicio automáticamente".to_owned(),
                status: "auto_executed".to_owned(),
                summary: format!(
                    "{} detectado fuera de línea y levantado automáticamente. {recovery_note}",
                    svc.service_name
                ),
                decided_by: Some("Recuperación automática".to_owned()),
                created_at: now_iso.clone(),
                updated_at: completed_iso,
            }
        } else if is_critical {
            let (proposed_action, summary) = match effective_label.as_str() {
                "elevated_latency" => {
                    let measured = svc.http_p95_ms.unwrap_or(0.0);
                    (
                        "Reiniciar servicio o aliviar carga".to_owned(),
                        format!(
                            "{} tiene latencia p95 crítica de {:.0} ms (umbral < {:.0} ms). Acción sugerida: aprobar recuperación en Incidentes o reiniciar {}.",
                            svc.service_name,
                            measured,
                            thresholds.latency_p95_ms_threshold,
                            svc.service_name,
                        ),
                    )
                }
                "http_5xx" => {
                    let measured = svc.http5xx_rate.unwrap_or(0.0) * 100.0;
                    (
                        "Reiniciar servicio y verificar errores 5xx".to_owned(),
                        format!(
                            "{} registra errores HTTP 5xx de {:.1}% (umbral < {:.1}%). Acción sugerida: aprobar recuperación en Incidentes.",
                            svc.service_name,
                            measured,
                            thresholds.http5xx_rate_threshold * 100.0,
                        ),
                    )
                }
                "db_pool_exhaustion" => (
                    "Ampliar pool HikariCP o reiniciar conexiones".to_owned(),
                    format!(
                        "{} muestra agotamiento del pool de conexiones hacia PostgreSQL. Acción sugerida: aprobar reinicio de pool o ampliar capacidad.",
                        svc.service_name,
                    ),
                ),
                "grpc_cascade_failure" => (
                    "Verificar Productos gRPC y reiniciar servicio afectado".to_owned(),
                    format!(
                        "{} presenta degradación en cascada sobre llamadas gRPC. Acción sugerida: validar servicio origen y aprobar reinicio controlado.",
                        svc.service_name,
                    ),
                ),
                "traffic_anomaly_abuse" => (
                    "Mitigar ráfaga anómala en gateway y revisar CrowdSec".to_owned(),
                    format!(
                        "{} recibe una ráfaga anómala de tráfico con errores elevados. Acción sugerida: aplicar limitación de tráfico y auditar origen.",
                        svc.service_name,
                    ),
                ),
                _ => {
                    let cpu_pct = svc.cpu_ratio.unwrap_or(0.0) * 100.0;
                    let ram_pct = svc.ram_ratio.unwrap_or(0.0) * 100.0;
                    (
                        "Liberar carga o reiniciar servicio".to_owned(),
                        format!(
                            "{} supera el umbral de recursos (CPU {:.0}%, RAM {:.0}%). Acción sugerida: aprobar reinicio controlado en Incidentes.",
                            svc.service_name, cpu_pct, ram_pct,
                        ),
                    )
                }
            };

            OnnxDecisionItem {
                id: Uuid::new_v4().to_string(),
                service_id: svc.service_id.clone(),
                service_name: svc.service_name.clone(),
                diagnosis_label: effective_label,
                confidence: svc.diagnosis.confidence,
                incident_probability_60s: svc.incident_probability_60s,
                severity: "CRITICAL".to_owned(),
                mode: "human_approval".to_owned(),
                source: "MODEL".to_owned(),
                justification: "Detectado por modelo IA al cruzar el umbral operativo configurado; requiere confirmación humana.".to_owned(),
                proposed_action,
                status: "pending_approval".to_owned(),
                summary,
                decided_by: None,
                created_at: now_iso.clone(),
                updated_at: now_iso.clone(),
            }
        } else {
            let probe_note = run_safe_service_probe(&state.http_client, &svc.service_id).await;
            let completed_iso = Utc::now().to_rfc3339();
            OnnxDecisionItem {
                id: Uuid::new_v4().to_string(),
                service_id: svc.service_id.clone(),
                service_name: svc.service_name.clone(),
                diagnosis_label: effective_label,
                confidence: svc.diagnosis.confidence,
                incident_probability_60s: svc.incident_probability_60s,
                severity: "WARNING".to_owned(),
                mode: "auto_mitigated".to_owned(),
                source: "MODEL".to_owned(),
                justification: "Detectado por modelo IA como anomalía leve; mitigación preventiva automática sin interrupción.".to_owned(),
                proposed_action: "Verificación preventiva de salud".to_owned(),
                status: "auto_executed".to_owned(),
                summary: format!(
                    "Anomalía no crítica atendida automáticamente por modelo ONNX. {probe_note}"
                ),
                decided_by: Some("Modelo ONNX".to_owned()),
                created_at: now_iso.clone(),
                updated_at: completed_iso,
            }
        };

        if decision.severity == "CRITICAL" {
            record_onnx_notification(state, &decision).await;
        }

        let mut guard = state.inner.write();
        guard.decisions.insert(0, decision);
        guard.decisions.truncate(20);
        state.persist(&guard);
    }
}

async fn process_rule_fallback_decisions(state: &TrainingHttpState) {
    let Ok(snapshot) = state.telemetry.latest_snapshot() else {
        return;
    };
    let now = Utc::now();
    let now_iso = now.to_rfc3339();
    for node in snapshot.topology.nodes {
        if node.id == "aiops-app" || node.is_database() {
            continue;
        }
        let (is_critical, label, reason) = if node.state == ObservationState::Down {
            (
                true,
                "dependency_unavailable",
                "Regla determinista: servicio sin respuesta (DOWN).",
            )
        } else if node.http5xx_rate.unwrap_or(0.0) >= 0.05 {
            (
                true,
                "http_5xx",
                "Regla determinista: tasa de errores HTTP 5xx >= 5%.",
            )
        } else if node.http_p95_milliseconds.unwrap_or(0.0) >= 400.0 {
            (
                false,
                "elevated_latency",
                "Regla determinista: latencia p95 >= 400 ms.",
            )
        } else {
            continue;
        };

        let recently_recorded = {
            let guard = state.inner.read();
            guard.decisions.iter().any(|item| {
                item.service_id == node.id
                    && (item.status == "pending_approval"
                        || chrono::DateTime::parse_from_rfc3339(&item.created_at)
                            .ok()
                            .is_some_and(|dt| (now - dt.with_timezone(&Utc)).num_seconds() < 90))
            })
        };
        if recently_recorded {
            continue;
        }

        let decision = if label == "dependency_unavailable" {
            let recovery_note = trigger_local_service_recovery(&node.id)
                .unwrap_or_else(|| "Orden de arranque automático enviada.".to_owned());
            let completed_iso = Utc::now().to_rfc3339();
            OnnxDecisionItem {
                id: Uuid::new_v4().to_string(),
                service_id: node.id.clone(),
                service_name: node.name.clone(),
                diagnosis_label: label.to_owned(),
                confidence: 1.0,
                incident_probability_60s: 1.0,
                severity: "CRITICAL".to_owned(),
                mode: "auto_mitigated".to_owned(),
                source: "RULES".to_owned(),
                justification: format!(
                    "{reason} Servicio levantado automáticamente sin aprobación humana."
                ),
                proposed_action: "Levantar servicio automáticamente".to_owned(),
                status: "auto_executed".to_owned(),
                summary: format!(
                    "{} detectado fuera de línea por reglas y levantado automáticamente. {recovery_note}",
                    node.name
                ),
                decided_by: Some("Motor de reglas".to_owned()),
                created_at: now_iso.clone(),
                updated_at: completed_iso,
            }
        } else if is_critical {
            OnnxDecisionItem {
                id: Uuid::new_v4().to_string(),
                service_id: node.id.clone(),
                service_name: node.name.clone(),
                diagnosis_label: label.to_owned(),
                confidence: 1.0,
                incident_probability_60s: 1.0,
                severity: "CRITICAL".to_owned(),
                mode: "human_approval".to_owned(),
                source: "RULES".to_owned(),
                justification: format!(
                    "{reason} Respaldo determinista cuando el modelo IA no cubre el evento."
                ),
                proposed_action: "Reiniciar servicio y verificar errores 5xx".to_owned(),
                status: "pending_approval".to_owned(),
                summary: format!(
                    "Incidente crítico detectado por reglas en {}. Esperando confirmación humana.",
                    node.name
                ),
                decided_by: None,
                created_at: now_iso.clone(),
                updated_at: now_iso.clone(),
            }
        } else {
            let probe_note = run_safe_service_probe(&state.http_client, &node.id).await;
            let completed_iso = Utc::now().to_rfc3339();
            OnnxDecisionItem {
                id: Uuid::new_v4().to_string(),
                service_id: node.id.clone(),
                service_name: node.name.clone(),
                diagnosis_label: label.to_owned(),
                confidence: 1.0,
                incident_probability_60s: 0.5,
                severity: "WARNING".to_owned(),
                mode: "auto_mitigated".to_owned(),
                source: "RULES".to_owned(),
                justification: reason.to_owned(),
                proposed_action: "Verificación preventiva de salud".to_owned(),
                status: "auto_executed".to_owned(),
                summary: format!("Anomalía leve atendida automáticamente por reglas. {probe_note}"),
                decided_by: Some("Motor de reglas".to_owned()),
                created_at: now_iso.clone(),
                updated_at: completed_iso,
            }
        };

        let mut guard = state.inner.write();
        guard.decisions.insert(0, decision);
        guard.decisions.truncate(20);
        state.persist(&guard);
    }
}

fn trigger_local_service_recovery(service_id: &str) -> Option<String> {
    let cli_service = match service_id {
        "microservices-auth" => "auth",
        "microservices-products" => "products",
        "microservices-orders" => "orders",
        _ => return None,
    };
    let dev_tools = PathBuf::from("tools/target/release/dev-tools.exe");
    if !dev_tools.is_file() {
        return None;
    }
    let spawned = std::process::Command::new(&dev_tools)
        .args(["microservices", "start", cli_service])
        .stdout(std::process::Stdio::null())
        .stderr(std::process::Stdio::null())
        .spawn();
    match spawned {
        Ok(_) => Some(format!(
            "Recuperación lanzada para {cli_service} (arranque en segundo plano)."
        )),
        Err(_) => None,
    }
}

#[derive(Debug, Default, Deserialize)]
#[serde(rename_all = "camelCase")]
struct DecisionActorRequest {
    #[serde(default)]
    actor_name: Option<String>,
}

fn resolve_actor_display_name(
    payload: Option<Json<DecisionActorRequest>>,
    fallback_username: &str,
) -> String {
    payload
        .and_then(|Json(body)| body.actor_name)
        .map(|name| name.trim().to_owned())
        .filter(|name| !name.is_empty())
        .unwrap_or_else(|| fallback_username.to_owned())
}

async fn approve_onnx_decision(
    State(state): State<TrainingHttpState>,
    Extension(actor): Extension<AuthenticatedUser>,
    AxumPath(decision_id): AxumPath<String>,
    payload: Option<Json<DecisionActorRequest>>,
) -> Response {
    if actor.role != AioPsRole::Admin {
        return (
            StatusCode::FORBIDDEN,
            Json(ErrorBody {
                error: "Solo administradores pueden aprobar acciones críticas.".to_owned(),
            }),
        )
            .into_response();
    }
    let actor_display_name = resolve_actor_display_name(payload, &actor.username);
    let (service_id, diagnosis_label) = {
        let guard = state.inner.read();
        match guard
            .decisions
            .iter()
            .find(|d| d.id == decision_id && d.status == "pending_approval")
        {
            Some(d) => (Some(d.service_id.clone()), Some(d.diagnosis_label.clone())),
            None => (None, None),
        }
    };
    let (Some(service_id), Some(diagnosis_label)) = (service_id, diagnosis_label) else {
        return (
            StatusCode::NOT_FOUND,
            Json(ErrorBody {
                error: "No existe una decisión pendiente con ese identificador.".to_owned(),
            }),
        )
            .into_response();
    };

    let mut probe_note = run_safe_service_probe(&state.http_client, &service_id).await;
    if diagnosis_label == "traffic_anomaly_abuse" {
        probe_note = format!(
            "{probe_note} Mitigación de ráfaga registrada para revisión en gateway y CrowdSec."
        );
    } else if (probe_note.contains("sin respuesta")
        || matches!(
            diagnosis_label.as_str(),
            "elevated_latency"
                | "http_5xx"
                | "resource_saturation"
                | "db_pool_exhaustion"
                | "grpc_cascade_failure"
        ))
        && let Some(recovery_msg) = trigger_local_service_recovery(&service_id)
    {
        probe_note = format!("{probe_note} {recovery_msg}");
    }
    let now_iso = Utc::now().to_rfc3339();
    let updated = {
        let mut guard = state.inner.write();
        let item = guard
            .decisions
            .iter_mut()
            .find(|d| d.id == decision_id)
            .expect("decision verified above");
        item.status = "approved_executed".to_owned();
        item.decided_by = Some(actor_display_name.clone());
        item.updated_at = now_iso;
        item.summary = format!(
            "Acción crítica aprobada por {actor_display_name} y ejecutada de forma segura. {probe_note}"
        );
        let cloned = item.clone();
        state.persist(&guard);
        cloned
    };
    (StatusCode::OK, Json(updated)).into_response()
}

async fn reject_onnx_decision(
    State(state): State<TrainingHttpState>,
    Extension(actor): Extension<AuthenticatedUser>,
    AxumPath(decision_id): AxumPath<String>,
    payload: Option<Json<DecisionActorRequest>>,
) -> Response {
    if actor.role != AioPsRole::Admin {
        return (
            StatusCode::FORBIDDEN,
            Json(ErrorBody {
                error: "Solo administradores pueden rechazar acciones críticas.".to_owned(),
            }),
        )
            .into_response();
    }
    let actor_display_name = resolve_actor_display_name(payload, &actor.username);
    let now_iso = Utc::now().to_rfc3339();
    let updated = {
        let mut guard = state.inner.write();
        let Some(item) = guard
            .decisions
            .iter_mut()
            .find(|d| d.id == decision_id && d.status == "pending_approval")
        else {
            return (
                StatusCode::NOT_FOUND,
                Json(ErrorBody {
                    error: "No existe una decisión pendiente con ese identificador.".to_owned(),
                }),
            )
                .into_response();
        };
        item.status = "rejected".to_owned();
        item.decided_by = Some(actor_display_name.clone());
        item.updated_at = now_iso;
        item.summary = format!(
            "Acción crítica rechazada por {actor_display_name}. No se ejecutó ninguna intervención."
        );
        let cloned = item.clone();
        state.persist(&guard);
        cloned
    };
    (StatusCode::OK, Json(updated)).into_response()
}

async fn get_training_state(
    State(state): State<TrainingHttpState>,
    Extension(actor): Extension<AuthenticatedUser>,
) -> impl IntoResponse {
    let bg_state = state.clone();
    tokio::spawn(async move {
        sync_from_google_drive_if_configured(&bg_state).await;
    });
    let guard = state.inner.read();
    let is_admin = actor.role == AioPsRole::Admin;
    let response = TrainingStateResponse {
        sync_token: if is_admin {
            Some(guard.sync_token.clone())
        } else {
            None
        },
        sync_token_masked: mask_token(&guard.sync_token),
        colab_notebook_url: guard.integrations.colab_notebook_url(),
        public_healops_url: guard.integrations.public_healops_url.clone(),
        drive_configured: guard.integrations.drive_configured(),
        drive_file_name: guard.integrations.drive_file_name.clone(),
        last_drive_upload: guard.last_drive_upload.clone(),
        onnx_ready: onnx_artifacts_ready(&guard.active_artifacts),
        manifest: state.read_manifest(),
        real_samples_collected: state.real_samples_count(),
        real_capture_schedule: "Captura automática cada 60 s con fusión al reentrenar".to_owned(),
        base_datasets: base_dataset_catalog(),
        scenarios: scenario_presets(),
        active_run: guard.active_run.clone(),
        active_artifacts: guard.active_artifacts.clone(),
        last_generated_dataset: guard.last_generated_dataset.clone(),
        retraining_schedule: guard.retraining_schedule.clone(),
    };
    (StatusCode::OK, Json(response))
}

async fn update_retraining_schedule(
    State(state): State<TrainingHttpState>,
    Extension(actor): Extension<AuthenticatedUser>,
    Json(body): Json<UpdateRetrainingScheduleRequest>,
) -> Response {
    if actor.role != AioPsRole::Admin {
        return (
            StatusCode::FORBIDDEN,
            Json(ErrorBody {
                error: "Solo un administrador puede configurar la programación automática."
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
    let hour = body.hour.min(23);
    let min_new_samples = body.min_new_samples.clamp(50, 50_000);

    let updated = {
        let mut guard = state.inner.write();
        guard.retraining_schedule.enabled = body.enabled;
        guard.retraining_schedule.frequency = frequency;
        guard.retraining_schedule.hour = hour;
        guard.retraining_schedule.min_new_samples = min_new_samples;
        guard.retraining_schedule.dataset_mode = dataset_mode;
        let cloned = guard.retraining_schedule.clone();
        state.persist(&guard);
        cloned
    };
    (StatusCode::OK, Json(updated)).into_response()
}

async fn maybe_run_scheduled_retraining(state: &TrainingHttpState) {
    let (schedule, integrations) = {
        let guard = state.inner.read();
        (
            guard.retraining_schedule.clone(),
            guard.integrations.clone(),
        )
    };
    if !schedule.enabled {
        return;
    }

    let now = Utc::now();
    let local_hour = chrono::Local::now()
        .format("%H")
        .to_string()
        .parse::<u8>()
        .unwrap_or(0);
    let min_interval_hours: i64 = match schedule.frequency.as_str() {
        "every_12h" => 12,
        "weekly" => 168,
        _ => 24,
    };

    if let Some(last_iso) = schedule.last_triggered_at.as_deref()
        && let Ok(last_dt) = chrono::DateTime::parse_from_rfc3339(last_iso)
        && (now - last_dt.with_timezone(&Utc)).num_hours() < min_interval_hours
    {
        return;
    }

    if schedule.frequency != "every_12h" && local_hour != schedule.hour {
        return;
    }

    let current_samples = state.real_samples_count();
    let new_samples = current_samples.saturating_sub(schedule.last_sample_count);
    if new_samples < schedule.min_new_samples {
        return;
    }

    let csv_bytes = if schedule.dataset_mode == "observed_only" {
        let path = state.artifacts_dir.join("real_telemetry_buffer.csv");
        match fs::read(&path) {
            Ok(bytes) if !bytes.is_empty() => bytes,
            _ => return,
        }
    } else {
        let latest_path = state.artifacts_dir.join("latest_dataset.csv");
        let real_path = state.artifacts_dir.join("real_telemetry_buffer.csv");
        let base = fs::read_to_string(&latest_path).unwrap_or_default();
        let observed = fs::read_to_string(&real_path).unwrap_or_default();
        if base.is_empty() && observed.is_empty() {
            return;
        }
        let mut combined = String::new();
        if !base.is_empty() {
            combined.push_str(&base);
            if !combined.ends_with('\n') {
                combined.push('\n');
            }
            for line in observed.lines().skip(1) {
                if !line.trim().is_empty() {
                    combined.push_str(line);
                    combined.push('\n');
                }
            }
        } else {
            combined.push_str(&observed);
        }
        combined.into_bytes()
    };

    let _ = fs::write(
        state.artifacts_dir.join("scheduled_dataset.csv"),
        &csv_bytes,
    );
    let drive_res = if integrations.drive_configured() {
        Some(upload_csv_to_google_drive(&state.http_client, &integrations, &csv_bytes).await)
    } else {
        None
    };

    let status_msg = match &drive_res {
        Some(res) if res.status == "uploaded" => format!(
            "Dataset actualizado con {new_samples} muestras nuevas y subido a Google Drive."
        ),
        Some(res) => format!(
            "Dataset generado ({new_samples} muestras nuevas); Drive: {}",
            res.error.as_deref().unwrap_or("omitido")
        ),
        None => {
            format!("Dataset programado generado localmente con {new_samples} muestras nuevas.")
        }
    };

    let mut guard = state.inner.write();
    guard.retraining_schedule.last_triggered_at = Some(now.to_rfc3339());
    guard.retraining_schedule.last_sample_count = current_samples;
    guard.retraining_schedule.last_status = Some(status_msg);
    if let Some(res) = drive_res {
        guard.last_drive_upload = Some(res);
    }
    state.persist(&guard);
}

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

async fn sync_from_google_drive_if_configured(state: &TrainingHttpState) {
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
            guard.active_run = Some(remote_run);
            state.persist(&guard);
        }

        if should_pull_artifacts {
            let now = Utc::now().to_rfc3339();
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
                    let target = state.artifacts_dir.join(name);
                    if fs::write(&target, &art_bytes).is_ok() {
                        pulled.push(UploadedArtifactInfo {
                            filename: name.to_owned(),
                            kind: classify_artifact_kind(name),
                            size_bytes: art_bytes.len(),
                            sha256: hex::encode(Sha256::digest(&art_bytes)),
                            uploaded_at: now.clone(),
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

async fn get_training_integrations(State(state): State<TrainingHttpState>) -> impl IntoResponse {
    let guard = state.inner.read();
    (StatusCode::OK, Json(build_integrations_response(&guard)))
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

async fn update_training_integrations(
    State(state): State<TrainingHttpState>,
    Extension(actor): Extension<AuthenticatedUser>,
    Json(payload): Json<UpdateTrainingIntegrationsRequest>,
) -> Response {
    if actor.role != AioPsRole::Admin {
        return (
            StatusCode::FORBIDDEN,
            Json(ErrorBody {
                error: "Solo administradores pueden modificar integraciones de entrenamiento."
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

async fn test_drive_connection(
    State(state): State<TrainingHttpState>,
    Extension(actor): Extension<AuthenticatedUser>,
) -> Response {
    if actor.role != AioPsRole::Admin {
        return (
            StatusCode::FORBIDDEN,
            Json(ErrorBody {
                error: "Solo administradores pueden probar Google Drive.".to_owned(),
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

async fn upload_csv_to_google_drive(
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

async fn rotate_sync_token(
    State(state): State<TrainingHttpState>,
    Extension(actor): Extension<AuthenticatedUser>,
) -> Response {
    if actor.role != AioPsRole::Admin {
        return (
            StatusCode::FORBIDDEN,
            Json(ErrorBody {
                error: "Solo administradores pueden rotar el token de entrenamiento.".to_owned(),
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

struct Rng64(u64);

impl Rng64 {
    fn new(seed: u64) -> Self {
        Self(seed.max(1))
    }

    fn next_u64(&mut self) -> u64 {
        let mut x = self.0;
        x ^= x << 13;
        x ^= x >> 7;
        x ^= x << 17;
        self.0 = x;
        x
    }

    fn next_f64(&mut self) -> f64 {
        (self.next_u64() as f64) / (u64::MAX as f64)
    }

    fn range(&mut self, min: f64, max: f64) -> f64 {
        min + (max - min) * self.next_f64()
    }
}

struct ServiceBaseline {
    rps: f64,
    p50_ms: f64,
    cpu: f64,
    mem: f64,
}

async fn generate_dataset_csv(
    State(state): State<TrainingHttpState>,
    Json(payload): Json<GenerateDatasetRequest>,
) -> Response {
    let preset = match scenario_presets()
        .into_iter()
        .find(|p| p.id == payload.scenario_id)
    {
        Some(p) => p,
        None => {
            return (
                StatusCode::BAD_REQUEST,
                Json(ErrorBody {
                    error: "Escenario de entrenamiento no reconocido.".to_owned(),
                }),
            )
                .into_response();
        }
    };

    let row_count = payload.row_count.clamp(500, 50_000);
    let services: Vec<String> = if payload.service_ids.is_empty() {
        vec![
            "microservices-auth".to_owned(),
            "microservices-products".to_owned(),
            "microservices-orders".to_owned(),
        ]
    } else {
        payload
            .service_ids
            .into_iter()
            .filter(|s| !s.trim().is_empty() && s != "aiops-app")
            .collect()
    };
    let services = if services.is_empty() {
        vec!["microservices-products".to_owned()]
    } else {
        services
    };

    let mut baselines: BTreeMap<String, ServiceBaseline> = BTreeMap::new();
    if payload.include_live_baseline
        && let Ok(snapshot) = state.telemetry.latest_snapshot()
    {
        for svc in snapshot.topology.nodes {
            if svc.id == "aiops-app" || svc.is_database() {
                continue;
            }
            let rps = svc.requests_per_second.unwrap_or(28.0).clamp(5.0, 250.0);
            let p50 = svc
                .http_p50_milliseconds
                .or_else(|| svc.http_p95_milliseconds.map(|v| v * 0.58))
                .unwrap_or(38.0)
                .clamp(8.0, 300.0);
            let cpu = svc
                .process_cpu_usage_ratio
                .unwrap_or(0.22)
                .clamp(0.05, 0.55);
            let mem = svc
                .system_memory_usage_ratio
                .unwrap_or(0.44)
                .clamp(0.15, 0.65);
            baselines.insert(
                svc.id,
                ServiceBaseline {
                    rps,
                    p50_ms: p50,
                    cpu,
                    mem,
                },
            );
        }
    }

    let now = Utc::now();
    let start = now - Duration::seconds(row_count as i64);
    let baseline_end_idx = ((row_count as f64) * 0.35) as usize;
    let baseline_end_utc = (start + Duration::seconds(baseline_end_idx as i64)).to_rfc3339();

    let mut csv = String::with_capacity(row_count * 125);
    csv.push_str(
        "timestamp_utc,service_id,requests_per_second,http_error_rate,http_p50_ms,http_p95_ms,http_p99_ms,cpu_usage_ratio,memory_usage_ratio,jvm_heap_usage_ratio,hikari_active_ratio,dependency_failure_ratio,container_running_ratio,diagnosis_label,incident_in_next_60s\n",
    );

    let mut rng = Rng64::new((now.timestamp_nanos_opt().unwrap_or(20261225) as u64) ^ 0x5A17_C0DE);
    let mut label_counts: BTreeMap<String, usize> = BTreeMap::new();
    let fault_cycle = [
        "elevated_latency",
        "http_5xx",
        "resource_saturation",
        "dependency_unavailable",
        "db_pool_exhaustion",
        "grpc_cascade_failure",
        "traffic_anomaly_abuse",
    ];

    for i in 0..row_count {
        let ts = (start + Duration::seconds(i as i64)).to_rfc3339();
        let svc_id = &services[i % services.len()];
        let base = baselines.get(svc_id).unwrap_or(&ServiceBaseline {
            rps: 32.0,
            p50_ms: 42.0,
            cpu: 0.24,
            mem: 0.46,
        });

        let episode_len = 240usize;
        let pos_in_ep = i % episode_len;
        let ep_idx = i / episode_len;

        let target_fault = match preset.id {
            "healthy_baseline" => None,
            "elevated_latency" => Some("elevated_latency"),
            "http_5xx" => Some("http_5xx"),
            "resource_saturation" => Some("resource_saturation"),
            "dependency_cascade" => Some("dependency_unavailable"),
            "db_pool_exhaustion" => Some("db_pool_exhaustion"),
            "grpc_cascade_failure" => Some("grpc_cascade_failure"),
            "traffic_anomaly_abuse" => Some("traffic_anomaly_abuse"),
            _ => {
                if i < baseline_end_idx {
                    None
                } else {
                    Some(fault_cycle[ep_idx % fault_cycle.len()])
                }
            }
        };

        let active = target_fault.is_some() && (120..210).contains(&pos_in_ep);
        let pre_warning = target_fault.is_some() && (60..120).contains(&pos_in_ep);
        let incident_next_60s = usize::from(pre_warning);
        let label = if active {
            target_fault.unwrap_or("healthy")
        } else {
            "healthy"
        };

        let mut rps = (base.rps + rng.range(-6.0, 8.0)).max(2.0);
        let mut err = rng.range(0.0, 0.006);
        let mut p50 = (base.p50_ms + rng.range(-6.0, 10.0)).max(5.0);
        let mut cpu = (base.cpu + rng.range(-0.04, 0.06)).clamp(0.03, 0.99);
        let mut mem = (base.mem + rng.range(-0.03, 0.04)).clamp(0.10, 0.99);
        let mut heap = (mem * 0.85 + rng.range(-0.03, 0.04)).clamp(0.08, 0.99);
        let mut hikari = (0.22 + rng.range(-0.06, 0.09)).clamp(0.02, 0.99);
        let mut dep_fail = rng.range(0.0, 0.01);
        let running = 1.0_f64;

        let ramp = if pre_warning {
            ((pos_in_ep - 60) as f64) / 60.0
        } else if active {
            1.0
        } else {
            0.0
        };

        if let Some(fault) = target_fault
            && ramp > 0.0
        {
            match fault {
                "elevated_latency" => {
                    p50 += rng.range(180.0, 520.0) * ramp;
                    hikari = (hikari + 0.35 * ramp).min(0.98);
                }
                "http_5xx" => {
                    err = (err + rng.range(0.22, 0.68) * ramp).min(0.98);
                    p50 += rng.range(60.0, 180.0) * ramp;
                    rps = (rps * (1.0 - 0.35 * ramp)).max(1.0);
                }
                "resource_saturation" => {
                    cpu = (cpu + rng.range(0.45, 0.68) * ramp).min(0.99);
                    mem = (mem + rng.range(0.28, 0.45) * ramp).min(0.99);
                    heap = (heap + rng.range(0.32, 0.46) * ramp).min(0.99);
                    p50 += rng.range(90.0, 240.0) * ramp;
                }
                "dependency_unavailable" => {
                    dep_fail = (dep_fail + rng.range(0.45, 0.92) * ramp).min(0.99);
                    err = (err + rng.range(0.28, 0.72) * ramp).min(0.98);
                    p50 += rng.range(140.0, 380.0) * ramp;
                    hikari = (hikari + 0.50 * ramp).min(0.99);
                }
                "db_pool_exhaustion" => {
                    hikari = (hikari + rng.range(0.62, 0.78) * ramp).min(0.99);
                    p50 += rng.range(120.0, 290.0) * ramp;
                    err = (err + rng.range(0.03, 0.14) * ramp).min(0.35);
                }
                "grpc_cascade_failure" => {
                    dep_fail = (dep_fail + rng.range(0.55, 0.96) * ramp).min(0.99);
                    p50 += rng.range(180.0, 440.0) * ramp;
                    err = (err + rng.range(0.16, 0.48) * ramp).min(0.90);
                }
                "traffic_anomaly_abuse" => {
                    rps *= 1.0 + rng.range(4.0, 8.5) * ramp;
                    err = (err + rng.range(0.20, 0.56) * ramp).min(0.95);
                    cpu = (cpu + rng.range(0.14, 0.30) * ramp).min(0.92);
                }
                _ => {}
            }
        }

        let p95 = p50 * rng.range(1.45, 1.85);
        let p99 = p95 * rng.range(1.18, 1.42);

        *label_counts.entry(label.to_owned()).or_insert(0) += 1;

        csv.push_str(&format!(
            "{ts},{svc_id},{rps:.2},{err:.4},{p50:.2},{p95:.2},{p99:.2},{cpu:.4},{mem:.4},{heap:.4},{hikari:.4},{dep_fail:.4},{running:.1},{label},{incident_next_60s}\n"
        ));
    }

    let filename = format!(
        "healops_{}_{}_{}.csv",
        preset.id,
        row_count,
        now.format("%Y%m%d_%H%M%S")
    );
    let summary = GeneratedDatasetSummary {
        filename,
        scenario_id: preset.id.to_owned(),
        scenario_label: preset.name.to_owned(),
        row_count,
        services,
        label_counts,
        baseline_end_utc,
        generated_at: now.to_rfc3339(),
    };

    let real_buffer_path = state.artifacts_dir.join("real_telemetry_buffer.csv");
    if let Ok(real_buf) = fs::read_to_string(&real_buffer_path) {
        for line in real_buf.lines().skip(1) {
            if !line.trim().is_empty() {
                csv.push_str(line);
                csv.push('\n');
            }
        }
    }

    let latest_csv_path = state.artifacts_dir.join("latest_dataset.csv");
    let _ = fs::write(&latest_csv_path, csv.as_bytes());

    let integrations_snapshot = state.inner.read().integrations.clone();
    let drive_upload = if integrations_snapshot.drive_configured() {
        Some(
            upload_csv_to_google_drive(&state.http_client, &integrations_snapshot, csv.as_bytes())
                .await,
        )
    } else {
        None
    };

    {
        let mut guard = state.inner.write();
        guard.last_generated_dataset = Some(summary.clone());
        if drive_upload.is_some() {
            guard.last_drive_upload = drive_upload.clone();
        }
        state.persist(&guard);
    }

    (
        StatusCode::OK,
        Json(GenerateDatasetResponse {
            summary,
            csv_content: csv,
            drive_upload,
        }),
    )
        .into_response()
}

async fn download_colab_dataset_csv(
    State(state): State<TrainingHttpState>,
    headers: HeaderMap,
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
    let path = state.artifacts_dir.join("latest_dataset.csv");
    match fs::read(&path) {
        Ok(bytes) => (
            StatusCode::OK,
            [(axum::http::header::CONTENT_TYPE, "text/csv; charset=utf-8")],
            bytes,
        )
            .into_response(),
        Err(_) => (
            StatusCode::NOT_FOUND,
            Json(ErrorBody {
                error: "Aún no se ha generado un dataset CSV en HealOps.".to_owned(),
            }),
        )
            .into_response(),
    }
}

async fn report_colab_phase(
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

    (StatusCode::OK, Json(updated_run)).into_response()
}

async fn upload_artifacts_from_ui(
    State(state): State<TrainingHttpState>,
    Extension(actor): Extension<AuthenticatedUser>,
    Json(payload): Json<ArtifactUploadRequest>,
) -> Response {
    if actor.role != AioPsRole::Admin {
        return (
            StatusCode::FORBIDDEN,
            Json(ErrorBody {
                error: "Solo administradores pueden cargar modelos ONNX.".to_owned(),
            }),
        )
            .into_response();
    }
    store_uploaded_artifacts(&state, payload, "ui-upload")
}

async fn upload_artifacts_from_colab(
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

fn sanitize_artifact_filename(raw: &str) -> Option<String> {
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

fn classify_artifact_kind(filename: &str) -> String {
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

fn decode_base64(input: &str) -> Result<Vec<u8>, ()> {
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

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn base64_roundtrip_and_sanitization() {
        assert_eq!(decode_base64("SGVsbG8=").unwrap(), b"Hello");
        assert_eq!(
            sanitize_artifact_filename("diagnosis_rf_openrca2.onnx").as_deref(),
            Some("diagnosis_rf_openrca2.onnx")
        );
        assert!(sanitize_artifact_filename("../evil.onnx").is_none());
        assert!(sanitize_artifact_filename("shell.sh").is_none());
    }

    #[test]
    fn mask_token_hides_middle() {
        let masked = mask_token("hltr_1234567890abcdef");
        assert!(masked.starts_with("hltr_123"));
        assert!(masked.ends_with("cdef"));
    }
}
