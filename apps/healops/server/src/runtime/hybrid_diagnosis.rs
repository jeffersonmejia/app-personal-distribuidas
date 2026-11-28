//! Composition of development inference, measured call relations and persisted
//! incident chronology. No prediction is promoted to operational eligibility.

use std::sync::Arc;

use chrono::Utc;

use super::development_diagnosis::{DevelopmentInferenceHandle, DevelopmentInferenceState};
use crate::features::{
    intelligence::application::{
        hybrid_diagnosis::{
            DiagnosisFreshness, DiagnosisModelEvidence, DiagnosisWindowMetadata, FaultState,
            HybridDiagnosisInput, TimedIncidentObservation, VerifiedCallGraph, diagnose_hybrid,
        },
        ports::{
            diagnosis_context::DiagnosisContextSource,
            diagnosis_evidence::{DiagnosisEvidenceRecord, DiagnosisEvidenceWriter},
        },
    },
    observability::{
        application::ports::TelemetrySnapshotSource,
        domain::{ObservationState, STALE_AFTER_MS, ServiceEdge},
        infrastructure::collector::PrometheusHttpAdapter,
    },
};

pub fn spawn(
    handle: DevelopmentInferenceHandle,
    collector: PrometheusHttpAdapter,
    context: Arc<dyn DiagnosisContextSource>,
    writer: Arc<dyn DiagnosisEvidenceWriter>,
) -> tokio::task::JoinHandle<()> {
    let mut observations = handle.subscribe();
    tokio::spawn(async move {
        while observations.changed().await.is_ok() {
            let state = observations.borrow_and_update().clone();
            let DevelopmentInferenceState::Observed(inference) = state else {
                continue;
            };
            if inference.eligible_for_decision()
                || inference.diagnosis.eligible_for_decision
                || inference.diagnosis_model.eligible_for_decision()
                || inference.prediction_model.eligible_for_decision()
            {
                continue;
            }
            let Ok(incidents) = context.active_incidents().await else {
                continue;
            };
            let Ok(snapshot) = collector.latest_snapshot() else {
                continue;
            };
            let now = Utc::now().timestamp_millis();
            let observed_incidents: Vec<_> = incidents
                .into_iter()
                .filter_map(|incident| {
                    let node = snapshot
                        .topology
                        .nodes
                        .iter()
                        .find(|node| node.id == incident.service_id)?;
                    let at = node.observed_at_unix_ms?;
                    if !now
                        .checked_sub(at)
                        .is_some_and(|age| (0..=STALE_AFTER_MS).contains(&age))
                    {
                        return None;
                    }
                    let state = match node.state {
                        ObservationState::Down => FaultState::Down,
                        ObservationState::Degraded => FaultState::Degraded,
                        _ => return None,
                    };
                    Some(TimedIncidentObservation {
                        incident_id: incident.id,
                        service_id: incident.service_id,
                        state,
                        first_observed_at_unix_ms: incident.first_observed_at_unix_ms,
                        last_observed_at_unix_ms: incident.last_observed_at_unix_ms,
                    })
                })
                .collect();
            let Some(target) = observed_incidents
                .iter()
                .find(|incident| incident.service_id == inference.service_id)
                .cloned()
            else {
                continue;
            };
            let Ok(dependencies) = collector.latest_dependency_failure_ratios() else {
                continue;
            };
            let Some(graph_at) = dependencies
                .iter()
                .map(|dependency| dependency.observed_at_unix_ms)
                .min()
            else {
                continue;
            };
            // These bounded labels come from measured caller-side attempt
            // counters. No configured/default topology is certified as observed.
            let edges = dependencies
                .into_iter()
                .map(|dependency| ServiceEdge {
                    source: dependency.application,
                    target: dependency.dependency,
                    relation: "CALLS".into(),
                })
                .collect();
            let Ok(call_graph) = VerifiedCallGraph::new(graph_at, edges) else {
                continue;
            };
            let Some(last_sample_unix_ms) = inference.window_end_seconds.checked_mul(1_000) else {
                continue;
            };
            let Some(first_sample_unix_ms) = last_sample_unix_ms.checked_sub(29_000) else {
                continue;
            };
            let window = DiagnosisWindowMetadata {
                first_sample_unix_ms,
                last_sample_unix_ms,
                sample_count: 30,
                sample_interval_ms: 1_000,
            };
            let Some(hash) = inference.diagnosis_model.checksum() else {
                continue;
            };
            let model = DiagnosisModelEvidence {
                artifact_id: inference.diagnosis_model.id().into(),
                sha256: hash.into(),
                decision_eligible: false,
                fault_label: Some(inference.diagnosis.label),
            };
            let target_id = target.incident_id;
            let input = HybridDiagnosisInput {
                target,
                related_observations: observed_incidents
                    .into_iter()
                    .filter(|incident| incident.incident_id != target_id)
                    .collect(),
                window: window.clone(),
                model: Some(model),
                call_graph,
            };
            let Ok(outcome) = diagnose_hybrid(
                input,
                now,
                DiagnosisFreshness {
                    // The source is <=3s old; a second-based window timestamp adds
                    // at most one second of quantization, hence a 4s upper bound.
                    window_max_age_ms: 4_000,
                    graph_max_age_ms: STALE_AFTER_MS,
                    observation_max_age_ms: STALE_AFTER_MS,
                },
            ) else {
                continue;
            };
            let record = DiagnosisEvidenceRecord::new(target_id, window, outcome);
            if writer.persist_atomic(record).await.is_err() {
                tracing::warn!("Development diagnosis evidence was not persisted");
            }
        }
    })
}
