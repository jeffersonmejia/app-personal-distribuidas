mod artifacts;
mod colab;
mod collector;
mod drive;
mod http;
mod inference;
mod scheduler;
mod types;

use std::fs;
use std::path::PathBuf;
use std::sync::Arc;

use axum::http::HeaderMap;
use chrono::Utc;
use parking_lot::RwLock;
use reqwest::Client;

use crate::features::applications::infrastructure::postgres::PostgresApplicationsRepository;
use crate::features::incidents::domain::IncidentStatusEvent;
use crate::features::incidents::presentation::websocket::TrainingProgressEvent;
use crate::features::intelligence::onnx_diagnosis::OnnxTreeEnsembleModel;
use crate::features::observability::application::ports::TelemetrySnapshotSource;
use crate::features::observability::domain::{ObservationState, ServiceNode};
use crate::features::rules::application::hybrid_diagnosis::DiagnosisModelEvidence;
use crate::runtime::fire_tests::ActiveLabFaultRegistry;

use self::collector::{MlSampleRow, TRAINING_CSV_HEADER, insert_ml_sample_batch};
use self::inference::{extract_service_features, load_model_with_sha};
use self::types::{
    TrainingStore, constant_time_eq, extract_manifest_metric, generate_sync_token, load_store,
    save_store,
};

pub use self::http::{colab_sync_router, protected_router};
pub use self::inference::spawn_onnx_monitor;
pub use self::types::{
    DriveUploadResult, GeneratedDatasetSummary, ModelInferencePolicy, OnnxDecisionItem,
    RetrainingScheduleConfig, TrainingIntegrationsConfig, TrainingPhaseState, TrainingRunState,
    UploadedArtifactInfo,
};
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
    training_events: Option<tokio::sync::broadcast::Sender<TrainingProgressEvent>>,
    lab_faults: ActiveLabFaultRegistry,
    db_sample_count: Arc<std::sync::atomic::AtomicUsize>,
    retraining_in_flight: Arc<std::sync::atomic::AtomicBool>,
}

fn resolve_default_artifacts_dir() -> PathBuf {
    let rel = PathBuf::from(".local").join("training-artifacts");
    if let Ok(cwd) = std::env::current_dir() {
        // Prefer an existing `.local/training-artifacts` or the repository root (`compose.yaml`).
        let mut cursor = Some(cwd.as_path());
        while let Some(dir) = cursor {
            let candidate = dir.join(&rel);
            if candidate.is_dir() || dir.join("compose.yaml").is_file() {
                return candidate;
            }
            cursor = dir.parent();
        }
    }
    rel
}

impl TrainingHttpState {
    pub fn new(telemetry: Arc<dyn TelemetrySnapshotSource>) -> Self {
        let artifacts_dir = std::env::var_os("AIOPS_TRAINING_STATE_DIR")
            .map(PathBuf::from)
            .filter(|p| !p.as_os_str().is_empty())
            .unwrap_or_else(resolve_default_artifacts_dir);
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
                inference_policy: ModelInferencePolicy::default(),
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
            training_events: None,
            lab_faults: ActiveLabFaultRegistry::new(),
            db_sample_count: Arc::new(std::sync::atomic::AtomicUsize::new(0)),
            retraining_in_flight: Arc::new(std::sync::atomic::AtomicBool::new(false)),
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

    pub fn with_training_events(
        mut self,
        training_events: tokio::sync::broadcast::Sender<TrainingProgressEvent>,
    ) -> Self {
        self.training_events = Some(training_events);
        self
    }

    pub fn with_lab_faults(mut self, lab_faults: ActiveLabFaultRegistry) -> Self {
        self.lab_faults = lab_faults;
        self
    }

    fn emit_training_progress(
        &self,
        run_id: &str,
        phase_index: u8,
        progress: Option<u8>,
        state: &str,
        title: impl Into<String>,
        detail: Option<String>,
    ) {
        if let Some(tx) = &self.training_events {
            let _ = tx.send(TrainingProgressEvent::new(
                run_id,
                phase_index,
                6,
                progress,
                state,
                title,
                detail,
            ));
        }
    }

    pub fn read_manifest(&self) -> Option<serde_json::Value> {
        let bytes = fs::read(self.artifacts_dir.join("manifest.json")).ok()?;
        serde_json::from_slice(&bytes).ok()
    }

    pub fn real_samples_count(&self) -> usize {
        let db_count = self
            .db_sample_count
            .load(std::sync::atomic::Ordering::Relaxed);
        if db_count > 0 {
            return db_count;
        }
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
        let now_dt = Utc::now();
        let now_iso = now_dt.to_rfc3339();
        let mut lines = String::new();
        if needs_header {
            lines.push_str(TRAINING_CSV_HEADER);
            lines.push('\n');
        }
        let mut db_rows: Vec<MlSampleRow> = Vec::new();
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
            let observed_label = if node.state == ObservationState::Down {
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
            let (label, source, run_id) = match self.lab_faults.get_active(&node.id) {
                Some(active_fault) => {
                    let gt_label = if active_fault.diagnosis_label == "healthy" {
                        observed_label.to_owned()
                    } else {
                        active_fault.diagnosis_label
                    };
                    (gt_label, "lab_ground_truth".to_owned(), active_fault.run_id)
                }
                None => (
                    observed_label.to_owned(),
                    "observed".to_owned(),
                    String::new(),
                ),
            };
            let inc_next = i16::from(label != "healthy");
            lines.push_str(&format!(
                "{now_iso},{},{rps:.2},{err:.4},{p50:.2},{p95:.2},{p99:.2},{cpu:.4},{mem:.4},{heap:.4},0.2000,0.0000,{running:.1},{label},{inc_next},{run_id},{source}\n",
                node.id
            ));
            db_rows.push(MlSampleRow {
                captured_at_iso: now_iso.clone(),
                service_id: node.id,
                source,
                rps,
                err,
                p50,
                p95,
                p99,
                cpu,
                mem,
                heap,
                hikari: 0.2,
                dep_fail: 0.0,
                running,
                label,
                inc60: inc_next,
                run_id,
            });
        }
        if !db_rows.is_empty() {
            if let Ok(mut file) = fs::OpenOptions::new().create(true).append(true).open(&path) {
                use std::io::Write;
                let _ = file.write_all(lines.as_bytes());
            }
            if let Some(pool) = self.pool.clone() {
                let counter = self.db_sample_count.clone();
                tokio::spawn(async move {
                    let count = db_rows.len();
                    if insert_ml_sample_batch(&pool, &db_rows).await {
                        counter.fetch_add(count, std::sync::atomic::Ordering::Relaxed);
                    }
                });
            }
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

    pub fn is_diagnosis_model_active(&self) -> bool {
        let policy = self.inner.read().inference_policy.clone();
        let manifest = self.read_manifest();
        self.is_diagnosis_eligible(&policy, manifest.as_ref())
    }

    pub fn is_prediction_model_active(&self) -> bool {
        let policy = self.inner.read().inference_policy.clone();
        let manifest = self.read_manifest();
        self.is_prediction_eligible(&policy, manifest.as_ref())
    }

    fn all_thresholds_met(
        &self,
        policy: &ModelInferencePolicy,
        manifest: Option<&serde_json::Value>,
    ) -> bool {
        let models_guard = self.models.read();
        if models_guard.diagnosis.is_none() || models_guard.prediction.is_none() {
            return false;
        }
        drop(models_guard);

        if let Some(ms) = extract_manifest_metric(manifest, &["onnxDiagnosisInferenceMsPerSample"])
            && ms > policy.max_inference_ms
        {
            return false;
        }
        if let Some(ms) = extract_manifest_metric(manifest, &["onnxPredictionInferenceMsPerSample"])
            && ms > policy.max_inference_ms
        {
            return false;
        }
        let diag_ok =
            extract_manifest_metric(manifest, &["diagnosisMacroF1", "diagnosisF1", "macroF1"])
                .is_some_and(|f1| f1 >= policy.min_diagnosis_f1);
        let pred_ok = extract_manifest_metric(manifest, &["predictionF1", "predictionF160s"])
            .is_some_and(|f1| f1 >= policy.min_prediction_f1);
        diag_ok && pred_ok
    }

    fn is_diagnosis_eligible(
        &self,
        policy: &ModelInferencePolicy,
        manifest: Option<&serde_json::Value>,
    ) -> bool {
        policy.enabled && self.all_thresholds_met(policy, manifest)
    }

    fn is_prediction_eligible(
        &self,
        policy: &ModelInferencePolicy,
        manifest: Option<&serde_json::Value>,
    ) -> bool {
        policy.enabled && self.all_thresholds_met(policy, manifest)
    }

    pub fn diagnosis_model_evidence(&self, node: &ServiceNode) -> Option<DiagnosisModelEvidence> {
        if !self.is_diagnosis_model_active() {
            return None;
        }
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

#[cfg(test)]
mod tests {
    use super::artifacts::{decode_base64, sanitize_artifact_filename};
    use super::types::mask_token;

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
