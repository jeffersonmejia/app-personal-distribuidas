use std::collections::{BTreeMap, BTreeSet, VecDeque};

use serde::{Deserialize, Serialize};
use thiserror::Error;
use uuid::Uuid;

use crate::features::observability::domain::ServiceEdge;

const EXPECTED_SAMPLE_COUNT: u16 = 30;
const EXPECTED_SAMPLE_INTERVAL_MS: i64 = 1_000;
const DEPENDENCY_LOOKBACK_MS: i64 = 30_000;
const SHA256_HEX_LENGTH: usize = 64;

#[derive(Clone, Copy, Debug, Eq, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "SCREAMING_SNAKE_CASE")]
pub enum FaultState {
    Down,
    Degraded,
}

#[derive(Clone, Debug, Error, Eq, PartialEq)]
pub enum HybridDiagnosisError {
    #[error("diagnosis time must be non-negative")]
    InvalidEvaluationTime,
    #[error("diagnosis freshness limits must be positive")]
    InvalidFreshnessLimits,
    #[error("diagnosis window does not contain 30 consecutive one-second samples")]
    InvalidWindow,
    #[error("diagnosis window is from the future")]
    FutureWindow,
    #[error("diagnosis window is stale")]
    StaleWindow,
    #[error("the verified call graph timestamp is from the future")]
    FutureGraph,
    #[error("the verified call graph is stale")]
    StaleGraph,
    #[error("the call graph contains an empty, self-referencing, or non-CALLS edge")]
    InvalidCallEdge,
    #[error("the call graph contains a duplicate CALLS edge")]
    DuplicateCallEdge,
    #[error("incident observations contain an empty service or invalid time range")]
    InvalidIncidentObservation,
    #[error("incident observations contain a future timestamp")]
    FutureIncidentObservation,
    #[error("incident observations contain stale data")]
    StaleIncidentObservation,
    #[error("the target incident must describe a DOWN or DEGRADED observation")]
    InvalidTargetState,
    #[error("the target incident is repeated in related observations")]
    DuplicateTargetIncident,
    #[error("the model identifier is empty or too long")]
    InvalidModelId,
    #[error("the model SHA-256 must contain exactly 64 hexadecimal characters")]
    InvalidModelHash,
    #[error("the model fault label is empty or too long")]
    InvalidFaultLabel,
}

#[derive(Clone, Copy, Debug, Eq, PartialEq)]
pub struct DiagnosisFreshness {
    pub window_max_age_ms: i64,
    pub graph_max_age_ms: i64,
    pub observation_max_age_ms: i64,
}

impl DiagnosisFreshness {
    fn validate(self) -> Result<(), HybridDiagnosisError> {
        if self.window_max_age_ms <= 0
            || self.graph_max_age_ms <= 0
            || self.observation_max_age_ms <= 0
        {
            return Err(HybridDiagnosisError::InvalidFreshnessLimits);
        }
        Ok(())
    }
}

#[derive(Clone, Debug, Eq, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct DiagnosisWindowMetadata {
    pub first_sample_unix_ms: i64,
    pub last_sample_unix_ms: i64,
    pub sample_count: u16,
    pub sample_interval_ms: i64,
}

impl DiagnosisWindowMetadata {
    fn validate(&self, now_unix_ms: i64, max_age_ms: i64) -> Result<(), HybridDiagnosisError> {
        if self.first_sample_unix_ms < 0
            || self.last_sample_unix_ms < self.first_sample_unix_ms
            || self.sample_count != EXPECTED_SAMPLE_COUNT
            || self.sample_interval_ms != EXPECTED_SAMPLE_INTERVAL_MS
            || self
                .sample_interval_ms
                .checked_mul(i64::from(self.sample_count - 1))
                != self
                    .last_sample_unix_ms
                    .checked_sub(self.first_sample_unix_ms)
        {
            return Err(HybridDiagnosisError::InvalidWindow);
        }
        if self.last_sample_unix_ms > now_unix_ms {
            return Err(HybridDiagnosisError::FutureWindow);
        }
        if now_unix_ms.saturating_sub(self.last_sample_unix_ms) > max_age_ms {
            return Err(HybridDiagnosisError::StaleWindow);
        }
        Ok(())
    }
}

/// Caller-to-dependency edges validated as CALLS-only before diagnosis.
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct VerifiedCallGraph {
    pub observed_at_unix_ms: i64,
    edges: Vec<ServiceEdge>,
}

impl VerifiedCallGraph {
    pub fn new(
        observed_at_unix_ms: i64,
        edges: Vec<ServiceEdge>,
    ) -> Result<Self, HybridDiagnosisError> {
        let mut unique = BTreeSet::new();
        for edge in &edges {
            if edge.relation != "CALLS"
                || edge.source.trim().is_empty()
                || edge.target.trim().is_empty()
                || edge.source == edge.target
            {
                return Err(HybridDiagnosisError::InvalidCallEdge);
            }
            if !unique.insert((edge.source.clone(), edge.target.clone())) {
                return Err(HybridDiagnosisError::DuplicateCallEdge);
            }
        }
        Ok(Self {
            observed_at_unix_ms,
            edges,
        })
    }

    pub fn edges(&self) -> &[ServiceEdge] {
        &self.edges
    }
}

#[derive(Clone, Debug, Eq, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct TimedIncidentObservation {
    pub incident_id: Uuid,
    pub service_id: String,
    pub state: FaultState,
    pub first_observed_at_unix_ms: i64,
    pub last_observed_at_unix_ms: i64,
}

#[derive(Clone, Debug, Eq, PartialEq)]
pub struct DiagnosisModelEvidence {
    pub artifact_id: String,
    pub sha256: String,
    pub decision_eligible: bool,
    pub fault_label: Option<String>,
}

#[derive(Clone, Debug, Eq, PartialEq)]
pub struct HybridDiagnosisInput {
    pub target: TimedIncidentObservation,
    pub related_observations: Vec<TimedIncidentObservation>,
    pub window: DiagnosisWindowMetadata,
    pub model: Option<DiagnosisModelEvidence>,
    pub call_graph: VerifiedCallGraph,
}

#[derive(Clone, Debug, Eq, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ModelEvidenceReference {
    pub artifact_id: String,
    pub sha256: String,
    pub fault_label: Option<String>,
    pub decision_eligible: bool,
    pub advisory_only: bool,
}

#[derive(Clone, Debug, Eq, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ProbableOrigin {
    pub service_id: String,
    pub incident_id: Uuid,
    pub first_observed_at_unix_ms: i64,
    /// Ordered from the incident service to the candidate dependency.
    pub call_path: Vec<String>,
}

#[derive(Clone, Copy, Debug, Eq, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum AmbiguousDiagnosisReason {
    MultipleUpstreamAnomalies,
    ModelContradictsObservedFault,
    ModelDoesNotSupportDependencyOrigin,
}

#[derive(Clone, Copy, Debug, Eq, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum UnknownDiagnosisReason {
    ModelUnavailable,
    ModelLabelUnavailable,
    NoUpstreamAnomaly,
}

#[derive(Clone, Debug, Eq, PartialEq, Serialize, Deserialize)]
#[serde(tag = "kind", rename_all = "snake_case")]
pub enum DiagnosisConclusion {
    ProbableOrigin {
        origin: ProbableOrigin,
    },
    Ambiguous {
        reason: AmbiguousDiagnosisReason,
        candidates: Vec<ProbableOrigin>,
    },
    Unknown {
        reason: UnknownDiagnosisReason,
    },
}

#[derive(Clone, Debug, Eq, PartialEq, Serialize, Deserialize)]
#[serde(tag = "kind", rename_all = "snake_case")]
pub enum DiagnosisEvidenceReference {
    TargetIncident {
        incident_id: Uuid,
        service_id: String,
        state: FaultState,
        first_observed_at_unix_ms: i64,
        last_observed_at_unix_ms: i64,
    },
    RelatedIncident {
        incident_id: Uuid,
        service_id: String,
        state: FaultState,
        first_observed_at_unix_ms: i64,
        last_observed_at_unix_ms: i64,
        call_path: Vec<String>,
    },
    Model {
        artifact_id: String,
        sha256: String,
        fault_label: Option<String>,
        decision_eligible: bool,
        advisory_only: bool,
    },
}

#[derive(Clone, Debug, Eq, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct HybridDiagnosisOutcome {
    pub conclusion: DiagnosisConclusion,
    pub evidence: Vec<DiagnosisEvidenceReference>,
    pub model: Option<ModelEvidenceReference>,
    /// This application service only reports evidence; policy and recovery are separate.
    pub decision_eligible: bool,
}

/// Combines model metadata with validated CALLS reachability and persisted fault chronology.
/// It never returns confidence or an action authorization.
pub fn diagnose_hybrid(
    input: HybridDiagnosisInput,
    now_unix_ms: i64,
    freshness: DiagnosisFreshness,
) -> Result<HybridDiagnosisOutcome, HybridDiagnosisError> {
    if now_unix_ms < 0 {
        return Err(HybridDiagnosisError::InvalidEvaluationTime);
    }
    freshness.validate()?;
    input
        .window
        .validate(now_unix_ms, freshness.window_max_age_ms)?;
    validate_timestamp(
        input.call_graph.observed_at_unix_ms,
        now_unix_ms,
        freshness.graph_max_age_ms,
        HybridDiagnosisError::FutureGraph,
        HybridDiagnosisError::StaleGraph,
    )?;
    validate_incident(&input.target, now_unix_ms, freshness.observation_max_age_ms)?;
    if !matches!(input.target.state, FaultState::Down | FaultState::Degraded) {
        return Err(HybridDiagnosisError::InvalidTargetState);
    }

    let mut seen_incidents = BTreeSet::from([input.target.incident_id]);
    for observation in &input.related_observations {
        if !seen_incidents.insert(observation.incident_id) {
            return Err(HybridDiagnosisError::DuplicateTargetIncident);
        }
        validate_incident(observation, now_unix_ms, freshness.observation_max_age_ms)?;
    }
    let model = input.model.map(validate_model).transpose()?;
    let model_reference = model.as_ref().map(ModelEvidenceReference::from);
    let mut evidence = vec![DiagnosisEvidenceReference::TargetIncident {
        incident_id: input.target.incident_id,
        service_id: input.target.service_id.clone(),
        state: input.target.state,
        first_observed_at_unix_ms: input.target.first_observed_at_unix_ms,
        last_observed_at_unix_ms: input.target.last_observed_at_unix_ms,
    }];
    if let Some(model) = model.as_ref() {
        evidence.push(DiagnosisEvidenceReference::Model {
            artifact_id: model.artifact_id.clone(),
            sha256: model.sha256.to_ascii_lowercase(),
            fault_label: model.fault_label.clone(),
            decision_eligible: model.decision_eligible,
            advisory_only: !model.decision_eligible,
        });
    }

    let dependency_paths = dependency_paths(&input.target.service_id, input.call_graph.edges());
    let target_start = input.target.first_observed_at_unix_ms;
    let mut candidates = input
        .related_observations
        .iter()
        .filter(|observation| {
            matches!(observation.state, FaultState::Down | FaultState::Degraded)
                && dependency_paths.contains_key(&observation.service_id)
                && observation.first_observed_at_unix_ms < target_start
                && target_start.saturating_sub(observation.first_observed_at_unix_ms)
                    <= DEPENDENCY_LOOKBACK_MS
                && observation.last_observed_at_unix_ms >= target_start
        })
        .map(|observation| {
            let call_path = dependency_paths
                .get(&observation.service_id)
                .expect("candidate path was checked")
                .clone();
            (observation, call_path)
        })
        .collect::<Vec<_>>();
    candidates.sort_by(|(left, left_path), (right, right_path)| {
        left.first_observed_at_unix_ms
            .cmp(&right.first_observed_at_unix_ms)
            .then_with(|| left.service_id.cmp(&right.service_id))
            .then_with(|| left_path.cmp(right_path))
            .then_with(|| left.incident_id.cmp(&right.incident_id))
    });

    for (observation, call_path) in &candidates {
        evidence.push(DiagnosisEvidenceReference::RelatedIncident {
            incident_id: observation.incident_id,
            service_id: observation.service_id.clone(),
            state: observation.state,
            first_observed_at_unix_ms: observation.first_observed_at_unix_ms,
            last_observed_at_unix_ms: observation.last_observed_at_unix_ms,
            call_path: call_path.clone(),
        });
    }

    let conclusion = match model.as_ref() {
        None => DiagnosisConclusion::Unknown {
            reason: UnknownDiagnosisReason::ModelUnavailable,
        },
        Some(model) if model.fault_label.is_none() => DiagnosisConclusion::Unknown {
            reason: UnknownDiagnosisReason::ModelLabelUnavailable,
        },
        Some(model) if is_healthy_label(model.fault_label.as_deref().unwrap_or_default()) => {
            DiagnosisConclusion::Ambiguous {
                reason: AmbiguousDiagnosisReason::ModelContradictsObservedFault,
                candidates: candidate_origins(&candidates),
            }
        }
        Some(_) if candidates.is_empty() => DiagnosisConclusion::Unknown {
            reason: UnknownDiagnosisReason::NoUpstreamAnomaly,
        },
        Some(_) if candidates.len() > 1 => DiagnosisConclusion::Ambiguous {
            reason: AmbiguousDiagnosisReason::MultipleUpstreamAnomalies,
            candidates: candidate_origins(&candidates),
        },
        Some(model)
            if is_dependency_unavailable_label(
                model.fault_label.as_deref().unwrap_or_default(),
            ) =>
        {
            DiagnosisConclusion::ProbableOrigin {
                origin: candidate_origins(&candidates)
                    .into_iter()
                    .next()
                    .expect("one candidate was checked"),
            }
        }
        Some(_) => DiagnosisConclusion::Ambiguous {
            reason: AmbiguousDiagnosisReason::ModelDoesNotSupportDependencyOrigin,
            candidates: candidate_origins(&candidates),
        },
    };

    Ok(HybridDiagnosisOutcome {
        conclusion,
        evidence,
        model: model_reference,
        decision_eligible: false,
    })
}

fn candidate_origins(
    candidates: &[(&TimedIncidentObservation, Vec<String>)],
) -> Vec<ProbableOrigin> {
    candidates
        .iter()
        .map(|(observation, call_path)| ProbableOrigin {
            service_id: observation.service_id.clone(),
            incident_id: observation.incident_id,
            first_observed_at_unix_ms: observation.first_observed_at_unix_ms,
            call_path: call_path.clone(),
        })
        .collect()
}

fn dependency_paths(root: &str, edges: &[ServiceEdge]) -> BTreeMap<String, Vec<String>> {
    let mut adjacency = BTreeMap::<String, Vec<String>>::new();
    for edge in edges {
        adjacency
            .entry(edge.source.clone())
            .or_default()
            .push(edge.target.clone());
    }
    for targets in adjacency.values_mut() {
        targets.sort();
        targets.dedup();
    }

    let mut paths = BTreeMap::from([(root.to_owned(), vec![root.to_owned()])]);
    let mut queue = VecDeque::from([root.to_owned()]);
    while let Some(source) = queue.pop_front() {
        let Some(targets) = adjacency.get(&source) else {
            continue;
        };
        for target in targets {
            if paths.contains_key(target) {
                continue;
            }
            let mut path = paths
                .get(&source)
                .expect("queued service has a path")
                .clone();
            path.push(target.clone());
            paths.insert(target.clone(), path);
            queue.push_back(target.clone());
        }
    }
    paths.remove(root);
    paths
}

fn validate_incident(
    observation: &TimedIncidentObservation,
    now_unix_ms: i64,
    max_age_ms: i64,
) -> Result<(), HybridDiagnosisError> {
    if observation.service_id.trim().is_empty()
        || observation.first_observed_at_unix_ms < 0
        || observation.last_observed_at_unix_ms < observation.first_observed_at_unix_ms
    {
        return Err(HybridDiagnosisError::InvalidIncidentObservation);
    }
    validate_timestamp(
        observation.first_observed_at_unix_ms,
        now_unix_ms,
        max_age_ms,
        HybridDiagnosisError::FutureIncidentObservation,
        HybridDiagnosisError::StaleIncidentObservation,
    )?;
    validate_timestamp(
        observation.last_observed_at_unix_ms,
        now_unix_ms,
        max_age_ms,
        HybridDiagnosisError::FutureIncidentObservation,
        HybridDiagnosisError::StaleIncidentObservation,
    )
}

fn validate_timestamp(
    timestamp_unix_ms: i64,
    now_unix_ms: i64,
    max_age_ms: i64,
    future_error: HybridDiagnosisError,
    stale_error: HybridDiagnosisError,
) -> Result<(), HybridDiagnosisError> {
    if timestamp_unix_ms < 0 || timestamp_unix_ms > now_unix_ms {
        return Err(future_error);
    }
    if now_unix_ms.saturating_sub(timestamp_unix_ms) > max_age_ms {
        return Err(stale_error);
    }
    Ok(())
}

fn validate_model(
    mut model: DiagnosisModelEvidence,
) -> Result<DiagnosisModelEvidence, HybridDiagnosisError> {
    if model.artifact_id.trim().is_empty() || model.artifact_id.len() > 128 {
        return Err(HybridDiagnosisError::InvalidModelId);
    }
    if model.sha256.len() != SHA256_HEX_LENGTH
        || !model.sha256.bytes().all(|byte| byte.is_ascii_hexdigit())
    {
        return Err(HybridDiagnosisError::InvalidModelHash);
    }
    model.sha256.make_ascii_lowercase();
    if let Some(label) = model.fault_label.as_mut() {
        if label.trim().is_empty() || label.len() > 128 {
            return Err(HybridDiagnosisError::InvalidFaultLabel);
        }
        *label = label.trim().to_owned();
    }
    Ok(model)
}

impl From<&DiagnosisModelEvidence> for ModelEvidenceReference {
    fn from(model: &DiagnosisModelEvidence) -> Self {
        Self {
            artifact_id: model.artifact_id.clone(),
            sha256: model.sha256.to_ascii_lowercase(),
            fault_label: model.fault_label.clone(),
            decision_eligible: model.decision_eligible,
            advisory_only: !model.decision_eligible,
        }
    }
}

fn is_healthy_label(label: &str) -> bool {
    label.eq_ignore_ascii_case("healthy")
}

fn is_dependency_unavailable_label(label: &str) -> bool {
    label.eq_ignore_ascii_case("dependency_unavailable")
}

#[cfg(test)]
mod tests {
    use uuid::Uuid;

    use crate::features::{
        intelligence::application::ports::diagnosis_evidence::{
            DiagnosisEvidenceRecord, DiagnosisEvidenceStoreError, DiagnosisEvidenceWriter,
            PersistDiagnosisOutcome,
        },
        observability::domain::ServiceEdge,
    };

    use super::{
        AmbiguousDiagnosisReason, DiagnosisConclusion, DiagnosisFreshness, DiagnosisModelEvidence,
        DiagnosisWindowMetadata, FaultState, HybridDiagnosisError, HybridDiagnosisInput,
        TimedIncidentObservation, UnknownDiagnosisReason, VerifiedCallGraph, diagnose_hybrid,
    };

    const NOW: i64 = 1_700_000_030_000;
    const HASH: &str = "0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef";
    const TARGET: Uuid = Uuid::from_u128(1);
    const DEP_A: Uuid = Uuid::from_u128(2);
    const DEP_B: Uuid = Uuid::from_u128(3);

    fn observation(
        incident_id: Uuid,
        service_id: &str,
        state: FaultState,
        first: i64,
        last: i64,
    ) -> TimedIncidentObservation {
        TimedIncidentObservation {
            incident_id,
            service_id: service_id.into(),
            state,
            first_observed_at_unix_ms: first,
            last_observed_at_unix_ms: last,
        }
    }

    fn model(label: &str, decision_eligible: bool) -> DiagnosisModelEvidence {
        DiagnosisModelEvidence {
            artifact_id: "diagnosis-rf-development".into(),
            sha256: HASH.into(),
            decision_eligible,
            fault_label: Some(label.into()),
        }
    }

    fn input(
        label: &str,
        related_observations: Vec<TimedIncidentObservation>,
    ) -> HybridDiagnosisInput {
        HybridDiagnosisInput {
            target: observation(
                TARGET,
                "microservices-orders",
                FaultState::Down,
                NOW - 5_000,
                NOW,
            ),
            related_observations,
            window: DiagnosisWindowMetadata {
                first_sample_unix_ms: NOW - 29_000,
                last_sample_unix_ms: NOW,
                sample_count: 30,
                sample_interval_ms: 1_000,
            },
            model: Some(model(label, false)),
            call_graph: VerifiedCallGraph::new(
                NOW,
                vec![ServiceEdge::new(
                    "microservices-orders",
                    "microservices-products",
                    "CALLS",
                )],
            )
            .expect("verified graph"),
        }
    }

    fn freshness() -> DiagnosisFreshness {
        DiagnosisFreshness {
            window_max_age_ms: 5_000,
            graph_max_age_ms: 5_000,
            observation_max_age_ms: 35_000,
        }
    }

    #[test]
    fn one_unique_overlapping_dependency_preceding_the_incident_is_probable_and_advisory() {
        let input = input(
            "dependency_unavailable",
            vec![observation(
                DEP_A,
                "microservices-products",
                FaultState::Down,
                NOW - 15_000,
                NOW - 2_000,
            )],
        );

        let result = diagnose_hybrid(input, NOW, freshness()).expect("valid evidence");

        let DiagnosisConclusion::ProbableOrigin { origin } = result.conclusion else {
            panic!("expected a unique possible origin")
        };
        assert_eq!(origin.service_id, "microservices-products");
        assert_eq!(
            origin.call_path,
            ["microservices-orders", "microservices-products"]
        );
        assert!(
            result
                .model
                .as_ref()
                .is_some_and(|model| model.advisory_only)
        );
        assert!(!result.decision_eligible);
        assert!(!result.evidence.is_empty());
    }

    #[test]
    fn any_multiple_upstream_candidates_are_ambiguous_even_when_their_times_differ() {
        let mut input = input(
            "dependency_unavailable",
            vec![observation(
                DEP_A,
                "microservices-products",
                FaultState::Down,
                NOW - 18_000,
                NOW - 2_000,
            )],
        );
        input.call_graph = VerifiedCallGraph::new(
            NOW,
            vec![
                ServiceEdge::new("microservices-orders", "microservices-products", "CALLS"),
                ServiceEdge::new("microservices-orders", "auth", "CALLS"),
            ],
        )
        .expect("verified graph");
        input.related_observations.push(observation(
            DEP_B,
            "auth",
            FaultState::Degraded,
            NOW - 10_000,
            NOW - 1_000,
        ));

        let result = diagnose_hybrid(input, NOW, freshness()).expect("valid evidence");

        assert!(matches!(
            result.conclusion,
            DiagnosisConclusion::Ambiguous {
                reason: AmbiguousDiagnosisReason::MultipleUpstreamAnomalies,
                ..
            }
        ));
        assert!(!result.decision_eligible);
    }

    #[test]
    fn equal_time_upstream_candidates_are_ambiguous() {
        let mut input = input(
            "dependency_unavailable",
            vec![observation(
                DEP_A,
                "microservices-products",
                FaultState::Down,
                NOW - 12_000,
                NOW - 1_000,
            )],
        );
        input.call_graph = VerifiedCallGraph::new(
            NOW,
            vec![
                ServiceEdge::new("microservices-orders", "microservices-products", "CALLS"),
                ServiceEdge::new("microservices-orders", "auth", "CALLS"),
            ],
        )
        .expect("verified graph");
        input.related_observations.push(observation(
            DEP_B,
            "auth",
            FaultState::Down,
            NOW - 12_000,
            NOW - 1_000,
        ));

        let result = diagnose_hybrid(input, NOW, freshness()).expect("valid evidence");

        assert!(matches!(
            result.conclusion,
            DiagnosisConclusion::Ambiguous {
                reason: AmbiguousDiagnosisReason::MultipleUpstreamAnomalies,
                ..
            }
        ));
    }

    #[test]
    fn healthy_model_disagrees_with_the_persisted_fault_and_never_names_a_cause() {
        let input = input(
            "healthy",
            vec![observation(
                DEP_A,
                "microservices-products",
                FaultState::Down,
                NOW - 12_000,
                NOW - 1_000,
            )],
        );

        let result = diagnose_hybrid(input, NOW, freshness()).expect("valid evidence");

        assert!(matches!(
            result.conclusion,
            DiagnosisConclusion::Ambiguous {
                reason: AmbiguousDiagnosisReason::ModelContradictsObservedFault,
                ..
            }
        ));
    }

    #[test]
    fn absent_model_and_unsupported_label_are_not_imputed_as_a_cause() {
        let mut missing = input(
            "dependency_unavailable",
            vec![observation(
                DEP_A,
                "microservices-products",
                FaultState::Down,
                NOW - 12_000,
                NOW - 1_000,
            )],
        );
        missing.model = None;
        let missing_result = diagnose_hybrid(missing, NOW, freshness()).expect("valid evidence");
        assert_eq!(
            missing_result.conclusion,
            DiagnosisConclusion::Unknown {
                reason: UnknownDiagnosisReason::ModelUnavailable,
            }
        );

        let unsupported = input(
            "resource_saturation",
            vec![observation(
                DEP_A,
                "microservices-products",
                FaultState::Down,
                NOW - 12_000,
                NOW - 1_000,
            )],
        );
        let unsupported_result =
            diagnose_hybrid(unsupported, NOW, freshness()).expect("valid evidence");
        assert!(matches!(
            unsupported_result.conclusion,
            DiagnosisConclusion::Ambiguous {
                reason: AmbiguousDiagnosisReason::ModelDoesNotSupportDependencyOrigin,
                ..
            }
        ));
    }

    #[test]
    fn observations_outside_freshness_or_in_the_future_are_rejected() {
        let stale = input(
            "dependency_unavailable",
            vec![observation(
                DEP_A,
                "microservices-products",
                FaultState::Down,
                NOW - 80_000,
                NOW - 60_000,
            )],
        );
        assert_eq!(
            diagnose_hybrid(stale, NOW, freshness()),
            Err(HybridDiagnosisError::StaleIncidentObservation)
        );

        let future = input(
            "dependency_unavailable",
            vec![observation(
                DEP_A,
                "microservices-products",
                FaultState::Down,
                NOW + 1,
                NOW + 1,
            )],
        );
        assert_eq!(
            diagnose_hybrid(future, NOW, freshness()),
            Err(HybridDiagnosisError::FutureIncidentObservation)
        );
    }

    #[test]
    fn dependency_must_precede_and_overlap_target_within_thirty_seconds() {
        let future_relative = input(
            "dependency_unavailable",
            vec![observation(
                DEP_A,
                "microservices-products",
                FaultState::Down,
                NOW - 4_000,
                NOW - 1_000,
            )],
        );
        assert!(matches!(
            diagnose_hybrid(future_relative, NOW, freshness())
                .expect("valid evidence")
                .conclusion,
            DiagnosisConclusion::Unknown {
                reason: UnknownDiagnosisReason::NoUpstreamAnomaly
            }
        ));

        let stale_dependency = input(
            "dependency_unavailable",
            vec![observation(
                DEP_A,
                "microservices-products",
                FaultState::Down,
                NOW - 40_000,
                NOW - 6_000,
            )],
        );
        assert!(matches!(
            diagnose_hybrid(stale_dependency, NOW, freshness()),
            Err(HybridDiagnosisError::StaleIncidentObservation)
        ));
    }

    struct RecordingWriter {
        outcome: PersistDiagnosisOutcome,
    }

    #[async_trait::async_trait]
    impl DiagnosisEvidenceWriter for RecordingWriter {
        async fn persist_atomic(
            &self,
            _record: DiagnosisEvidenceRecord,
        ) -> Result<PersistDiagnosisOutcome, DiagnosisEvidenceStoreError> {
            Ok(self.outcome)
        }
    }

    #[tokio::test]
    async fn persistence_port_is_async_and_exposes_window_hash_dedup_identity() {
        let result = diagnose_hybrid(
            input("dependency_unavailable", Vec::new()),
            NOW,
            freshness(),
        )
        .expect("valid evidence");
        let window = DiagnosisWindowMetadata {
            first_sample_unix_ms: NOW - 29_000,
            last_sample_unix_ms: NOW,
            sample_count: 30,
            sample_interval_ms: 1_000,
        };
        let record = DiagnosisEvidenceRecord::new(TARGET, window, result);
        assert_eq!(record.deduplication_key().incident_id, TARGET);
        assert_eq!(
            record.deduplication_key().model_sha256.as_deref(),
            Some(HASH)
        );

        let writer = RecordingWriter {
            outcome: PersistDiagnosisOutcome::Inserted,
        };
        assert_eq!(
            writer.persist_atomic(record).await,
            Ok(PersistDiagnosisOutcome::Inserted)
        );
    }
}
