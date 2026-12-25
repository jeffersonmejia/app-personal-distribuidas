//! Periodic rule-based diagnosis combining measured call relations and
//! persisted incident chronology. Evidence is advisory only and never grants
//! automated recovery authorization.

use std::{collections::BTreeSet, sync::Arc, time::Duration};

use chrono::Utc;
use tokio::time::MissedTickBehavior;

use crate::features::{
    observability::{
        application::ports::TelemetrySnapshotSource,
        domain::{ObservationState, STALE_AFTER_MS, ServiceEdge},
        infrastructure::collector::PrometheusHttpAdapter,
    },
    rules::application::{
        hybrid_diagnosis::{
            DiagnosisFreshness, DiagnosisWindowMetadata, FaultState, HybridDiagnosisInput,
            TimedIncidentObservation, VerifiedCallGraph, diagnose_rules,
        },
        ports::{
            diagnosis_context::DiagnosisContextSource,
            diagnosis_evidence::{DiagnosisEvidenceRecord, DiagnosisEvidenceWriter},
        },
    },
};

use crate::runtime::training::TrainingHttpState;

pub fn spawn(
    collector: PrometheusHttpAdapter,
    context: Arc<dyn DiagnosisContextSource>,
    writer: Arc<dyn DiagnosisEvidenceWriter>,
    training: TrainingHttpState,
) -> tokio::task::JoinHandle<()> {
    tokio::spawn(async move {
        let mut interval = tokio::time::interval(Duration::from_secs(3));
        interval.set_missed_tick_behavior(MissedTickBehavior::Skip);
        loop {
            interval.tick().await;
            evaluate_once(&collector, context.as_ref(), writer.as_ref(), &training).await;
        }
    })
}

async fn evaluate_once(
    collector: &PrometheusHttpAdapter,
    context: &dyn DiagnosisContextSource,
    writer: &dyn DiagnosisEvidenceWriter,
    training: &TrainingHttpState,
) {
    let Ok(incidents) = context.active_incidents().await else {
        return;
    };
    if incidents.is_empty() {
        return;
    }
    let Ok(snapshot) = collector.latest_snapshot() else {
        return;
    };
    let now = Utc::now().timestamp_millis();

    let mut observed_incidents = Vec::new();
    for incident in incidents {
        let Some(node) = snapshot
            .topology
            .nodes
            .iter()
            .find(|node| node.id == incident.service_id)
        else {
            continue;
        };
        let Some(at) = node.observed_at_unix_ms else {
            continue;
        };
        if !now
            .checked_sub(at)
            .is_some_and(|age| (0..=STALE_AFTER_MS).contains(&age))
        {
            continue;
        }
        let state = match node.state {
            ObservationState::Down => FaultState::Down,
            ObservationState::Degraded => FaultState::Degraded,
            _ => continue,
        };
        observed_incidents.push((
            TimedIncidentObservation {
                incident_id: incident.id,
                service_id: incident.service_id,
                state,
                first_observed_at_unix_ms: incident.first_observed_at_unix_ms,
                last_observed_at_unix_ms: incident.last_observed_at_unix_ms,
            },
            at,
        ));
    }

    if observed_incidents.is_empty() {
        return;
    }

    let dependencies = collector
        .latest_dependency_failure_ratios()
        .unwrap_or_default();
    let mut seen_edges = BTreeSet::new();
    let mut edges = Vec::new();
    let mut graph_at = dependencies
        .iter()
        .map(|dependency| dependency.observed_at_unix_ms)
        .min();

    for dependency in dependencies {
        if dependency.application != dependency.dependency
            && seen_edges.insert((
                dependency.application.clone(),
                dependency.dependency.clone(),
            ))
        {
            edges.push(ServiceEdge::new(
                dependency.application,
                dependency.dependency,
                "CALLS",
            ));
        }
    }

    if let Some(snapshot_at) = snapshot.topology.observed_at_unix_ms
        && now
            .checked_sub(snapshot_at)
            .is_some_and(|age| (0..=STALE_AFTER_MS).contains(&age))
    {
        graph_at = Some(graph_at.map_or(snapshot_at, |existing| existing.min(snapshot_at)));
        for edge in &snapshot.topology.edges {
            if edge.relation == "CALLS"
                && edge.source != edge.target
                && seen_edges.insert((edge.source.clone(), edge.target.clone()))
            {
                edges.push(edge.clone());
            }
        }
    }

    let Some(graph_at) = graph_at else {
        return;
    };
    let Ok(call_graph) = VerifiedCallGraph::new(graph_at, edges) else {
        return;
    };

    let all_observations: Vec<TimedIncidentObservation> = observed_incidents
        .iter()
        .map(|(obs, _)| obs.clone())
        .collect();

    for (target, node_observed_at_ms) in observed_incidents {
        let last_sample_unix_ms = (node_observed_at_ms / 1_000) * 1_000;
        let Some(first_sample_unix_ms) = last_sample_unix_ms.checked_sub(29_000) else {
            continue;
        };
        let window = DiagnosisWindowMetadata {
            first_sample_unix_ms,
            last_sample_unix_ms,
            sample_count: 30,
            sample_interval_ms: 1_000,
        };
        let target_id = target.incident_id;
        let related_observations = all_observations
            .iter()
            .filter(|incident| incident.incident_id != target_id)
            .cloned()
            .collect();
        let model = snapshot
            .topology
            .nodes
            .iter()
            .find(|node| node.id == target.service_id)
            .and_then(|node| training.diagnosis_model_evidence(node));
        let input = HybridDiagnosisInput {
            target,
            related_observations,
            window: window.clone(),
            model,
            call_graph: call_graph.clone(),
        };
        let Ok(outcome) = diagnose_rules(
            input,
            now,
            DiagnosisFreshness {
                window_max_age_ms: STALE_AFTER_MS + 1_000,
                graph_max_age_ms: STALE_AFTER_MS,
                observation_max_age_ms: STALE_AFTER_MS,
            },
        ) else {
            continue;
        };
        let record = DiagnosisEvidenceRecord::new(target_id, window, outcome);
        if writer.persist_atomic(record).await.is_err() {
            tracing::warn!("Rule-based diagnosis evidence was not persisted");
        }
    }
}
