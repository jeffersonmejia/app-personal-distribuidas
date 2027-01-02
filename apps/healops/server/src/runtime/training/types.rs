use std::collections::BTreeMap;
use std::fs;
use std::path::Path;

use serde::{Deserialize, Serialize};
use uuid::Uuid;
pub(super) const MAX_ARTIFACT_UPLOAD_BYTES: usize = 32 * 1024 * 1024;
pub(super) const DEFAULT_GITHUB_REPO: &str = "jeffersonmejia/app-personal-distribuidas";
pub(super) const DEFAULT_GITHUB_BRANCH: &str = "dev";
pub(super) const DEFAULT_NOTEBOOK_PATH: &str = "apps/workloads/ml/notebooks/notebook.ipynb";
pub(super) const DEFAULT_DRIVE_FILE_NAME: &str = "healops_latest.csv";
pub(super) const GOOGLE_DRIVE_TOKEN_URI: &str = "https://oauth2.googleapis.com/token";
pub(super) const GOOGLE_DRIVE_SCOPE: &str =
    "https://www.googleapis.com/auth/drive.file https://www.googleapis.com/auth/drive";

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
    #[serde(default = "default_schedule_execution_mode")]
    pub execution_mode: String,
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
    "observed_only".to_owned()
}

fn default_schedule_execution_mode() -> String {
    "colab_wsl".to_owned()
}

impl Default for RetrainingScheduleConfig {
    fn default() -> Self {
        Self {
            enabled: true,
            frequency: default_schedule_frequency(),
            hour: default_schedule_hour(),
            min_new_samples: default_schedule_min_samples(),
            dataset_mode: default_schedule_dataset_mode(),
            execution_mode: default_schedule_execution_mode(),
            last_triggered_at: None,
            last_sample_count: 0,
            last_status: None,
        }
    }
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
pub(super) struct UpdateRetrainingScheduleRequest {
    pub(super) enabled: bool,
    pub(super) frequency: String,
    pub(super) hour: u8,
    pub(super) min_new_samples: usize,
    pub(super) dataset_mode: String,
    #[serde(default)]
    pub(super) execution_mode: Option<String>,
}

#[derive(Clone, Debug, Default, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub(super) struct ColabWslStatusResponse {
    pub(super) wsl_available: bool,
    pub(super) ubuntu_installed: bool,
    pub(super) uv_installed: bool,
    pub(super) gcloud_installed: bool,
    pub(super) colab_installed: bool,
    pub(super) adc_present: bool,
    pub(super) adc_valid: bool,
    pub(super) tools_ready: bool,
    pub(super) ready: bool,
    #[serde(default)]
    pub(super) error: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ModelInferencePolicy {
    #[serde(default = "default_model_enabled")]
    pub enabled: bool,
    #[serde(default = "default_min_diagnosis_f1")]
    pub min_diagnosis_f1: f64,
    #[serde(default = "default_min_prediction_f1")]
    pub min_prediction_f1: f64,
    #[serde(default = "default_max_inference_ms")]
    pub max_inference_ms: f64,
}

fn default_model_enabled() -> bool {
    true
}

fn default_min_diagnosis_f1() -> f64 {
    0.70
}

fn default_min_prediction_f1() -> f64 {
    0.70
}

fn default_max_inference_ms() -> f64 {
    1.0
}

impl Default for ModelInferencePolicy {
    fn default() -> Self {
        Self {
            enabled: default_model_enabled(),
            min_diagnosis_f1: default_min_diagnosis_f1(),
            min_prediction_f1: default_min_prediction_f1(),
            max_inference_ms: default_max_inference_ms(),
        }
    }
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
pub(super) struct UpdateModelInferencePolicyRequest {
    #[serde(default)]
    pub(super) enabled: Option<bool>,
    #[serde(default)]
    pub(super) min_diagnosis_f1: Option<f64>,
    #[serde(default)]
    pub(super) min_prediction_f1: Option<f64>,
    #[serde(default)]
    pub(super) max_inference_ms: Option<f64>,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub(super) struct ModelInferencePolicyResponse {
    pub(super) inference_policy: ModelInferencePolicy,
    pub(super) diagnosis_eligible: bool,
    pub(super) prediction_eligible: bool,
}

#[derive(Clone, Debug, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub(super) struct TrainingStore {
    pub(super) sync_token: String,
    pub(super) active_run: Option<TrainingRunState>,
    pub(super) active_artifacts: Vec<UploadedArtifactInfo>,
    pub(super) last_generated_dataset: Option<GeneratedDatasetSummary>,
    #[serde(default)]
    pub(super) integrations: TrainingIntegrationsConfig,
    #[serde(default)]
    pub(super) last_drive_upload: Option<DriveUploadResult>,
    #[serde(default)]
    pub(super) decisions: Vec<OnnxDecisionItem>,
    #[serde(default)]
    pub(super) retraining_schedule: RetrainingScheduleConfig,
    #[serde(default)]
    pub(super) inference_policy: ModelInferencePolicy,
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

pub(super) fn default_github_repo() -> String {
    DEFAULT_GITHUB_REPO.to_owned()
}

pub(super) fn default_github_branch() -> String {
    DEFAULT_GITHUB_BRANCH.to_owned()
}

pub(super) fn default_notebook_path() -> String {
    DEFAULT_NOTEBOOK_PATH.to_owned()
}

pub(super) fn default_drive_file_name() -> String {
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
    pub(super) fn colab_notebook_url(&self) -> String {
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

    pub(super) fn drive_configured(&self) -> bool {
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
pub(super) struct BaseDatasetOption {
    pub(super) id: &'static str,
    pub(super) name: &'static str,
    pub(super) source: &'static str,
    pub(super) repo_id: &'static str,
    pub(super) recommended: bool,
    pub(super) size_hint: &'static str,
    pub(super) summary: &'static str,
    pub(super) fault_classes: Vec<&'static str>,
}

#[derive(Clone, Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub(super) struct ScenarioPreset {
    pub(super) id: &'static str,
    pub(super) name: &'static str,
    pub(super) category: &'static str,
    pub(super) summary: &'static str,
    pub(super) default_rows: usize,
    pub(super) labels: Vec<&'static str>,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub(super) struct TrainingStateResponse {
    pub(super) sync_token: Option<String>,
    pub(super) sync_token_masked: String,
    pub(super) colab_notebook_url: String,
    pub(super) public_healops_url: String,
    pub(super) drive_configured: bool,
    pub(super) drive_file_name: String,
    pub(super) last_drive_upload: Option<DriveUploadResult>,
    pub(super) onnx_ready: bool,
    pub(super) manifest: Option<serde_json::Value>,
    pub(super) real_samples_collected: usize,
    pub(super) real_capture_schedule: String,
    pub(super) base_datasets: Vec<BaseDatasetOption>,
    pub(super) scenarios: Vec<ScenarioPreset>,
    pub(super) active_run: Option<TrainingRunState>,
    pub(super) active_artifacts: Vec<UploadedArtifactInfo>,
    pub(super) last_generated_dataset: Option<GeneratedDatasetSummary>,
    pub(super) retraining_schedule: RetrainingScheduleConfig,
    pub(super) inference_policy: ModelInferencePolicy,
    pub(super) diagnosis_eligible: bool,
    pub(super) prediction_eligible: bool,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub(super) struct TrainingIntegrationsResponse {
    pub(super) public_healops_url: String,
    pub(super) github_repo: String,
    pub(super) github_branch: String,
    pub(super) github_notebook_path: String,
    pub(super) has_github_token: bool,
    pub(super) colab_notebook_url: String,
    pub(super) drive_folder_id: String,
    pub(super) drive_file_name: String,
    pub(super) has_drive_credentials: bool,
    pub(super) drive_service_account_email: Option<String>,
    pub(super) drive_configured: bool,
    pub(super) last_drive_upload: Option<DriveUploadResult>,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
pub(super) struct UpdateTrainingIntegrationsRequest {
    #[serde(default)]
    pub(super) public_healops_url: Option<String>,
    #[serde(default)]
    pub(super) github_repo: Option<String>,
    #[serde(default)]
    pub(super) github_branch: Option<String>,
    #[serde(default)]
    pub(super) github_notebook_path: Option<String>,
    #[serde(default)]
    pub(super) github_token: Option<String>,
    #[serde(default)]
    pub(super) clear_github_token: bool,
    #[serde(default)]
    pub(super) drive_folder_id: Option<String>,
    #[serde(default)]
    pub(super) drive_file_name: Option<String>,
    #[serde(default)]
    pub(super) drive_service_account_json: Option<String>,
    #[serde(default)]
    pub(super) clear_drive_credentials: bool,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
pub(super) struct GenerateDatasetRequest {
    pub(super) scenario_id: String,
    #[serde(default = "default_row_count")]
    pub(super) row_count: usize,
    #[serde(default)]
    pub(super) service_ids: Vec<String>,
    #[serde(default = "default_true")]
    pub(super) include_live_baseline: bool,
}

fn default_row_count() -> usize {
    10_000
}

fn default_true() -> bool {
    true
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub(super) struct GenerateDatasetResponse {
    pub(super) summary: GeneratedDatasetSummary,
    pub(super) csv_content: String,
    pub(super) drive_upload: Option<DriveUploadResult>,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
pub(super) struct ColabPhaseReportRequest {
    pub(super) run_id: String,
    pub(super) phase_index: u8,
    pub(super) status: String,
    #[serde(default)]
    pub(super) summary: Option<String>,
    #[serde(default)]
    pub(super) hardware: Option<String>,
    #[serde(default)]
    pub(super) dataset_name: Option<String>,
    #[serde(default)]
    pub(super) metrics: BTreeMap<String, serde_json::Value>,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
pub(super) struct ArtifactUploadItem {
    pub(super) filename: String,
    pub(super) content_base64: String,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
pub(super) struct ArtifactUploadRequest {
    pub(super) files: Vec<ArtifactUploadItem>,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub(super) struct ArtifactUploadResponse {
    pub(super) uploaded: Vec<UploadedArtifactInfo>,
    pub(super) onnx_ready: bool,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub(super) struct ErrorBody {
    pub(super) error: String,
}

pub(super) fn percent_encode_query(input: &str) -> String {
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

pub(super) fn generate_sync_token() -> String {
    format!(
        "hltr_{}{}",
        Uuid::new_v4().simple(),
        Uuid::new_v4().simple()
    )
}

pub(super) fn mask_token(token: &str) -> String {
    if token.len() <= 12 {
        return "••••••••".to_owned();
    }
    format!("{}••••••••{}", &token[..8], &token[token.len() - 4..])
}

pub(super) fn constant_time_eq(a: &[u8], b: &[u8]) -> bool {
    if a.len() != b.len() {
        return false;
    }
    let mut diff = 0u8;
    for (&x, &y) in a.iter().zip(b.iter()) {
        diff |= x ^ y;
    }
    diff == 0
}

pub(super) fn load_store(path: &Path) -> Option<TrainingStore> {
    let bytes = fs::read(path).ok()?;
    let clean = bytes.strip_prefix(&[0xEF, 0xBB, 0xBF]).unwrap_or(&bytes);
    serde_json::from_slice(clean).ok()
}

pub(super) fn save_store(path: &Path, store: &TrainingStore) -> std::io::Result<()> {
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

pub(super) fn default_crisp_dm_phases() -> Vec<TrainingPhaseState> {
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

pub(super) fn base_dataset_catalog() -> Vec<BaseDatasetOption> {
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

pub(super) fn scenario_presets() -> Vec<ScenarioPreset> {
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

pub(super) fn extract_manifest_metric(
    manifest: Option<&serde_json::Value>,
    keys: &[&str],
) -> Option<f64> {
    let metrics = manifest?.get("metrics")?.as_object()?;
    for key in keys {
        if let Some(val) = metrics.get(*key).and_then(serde_json::Value::as_f64)
            && val.is_finite()
        {
            return Some(val);
        }
    }
    None
}

pub(super) fn onnx_artifacts_ready(artifacts: &[UploadedArtifactInfo]) -> bool {
    let has_diagnosis = artifacts.iter().any(|a| a.kind == "diagnosis_onnx");
    let has_prediction = artifacts.iter().any(|a| a.kind == "prediction_onnx");
    let has_manifest = artifacts.iter().any(|a| a.kind == "manifest");
    has_diagnosis && (has_prediction || has_manifest)
}
