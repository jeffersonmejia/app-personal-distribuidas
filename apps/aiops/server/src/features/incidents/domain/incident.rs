use serde::{Deserialize, Serialize};
use uuid::Uuid;

use super::{
    IncidentObservation, IncidentSeverity, IncidentStatus, IncidentStatusEvent, ObservationState,
};

#[derive(Clone, Debug, Deserialize, Eq, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct IncidentTimelineEntry {
    pub at: String,
    pub kind: IncidentEventKind,
    pub summary: String,
}

#[derive(Clone, Copy, Debug, Deserialize, Eq, PartialEq, Serialize)]
pub enum IncidentEventKind {
    #[serde(rename = "OBSERVATION")]
    Observation,
    #[serde(rename = "STATE_CHANGE")]
    StateChange,
    #[serde(rename = "DIAGNOSIS")]
    Diagnosis,
}

#[derive(Clone, Debug, Deserialize, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Incident {
    pub id: Uuid,
    pub correlation_id: Uuid,
    pub fingerprint: String,
    pub service_id: String,
    pub severity: IncidentSeverity,
    pub status: IncidentStatus,
    pub title: String,
    pub probable_cause: Option<String>,
    pub confidence: Option<f64>,
    pub evidence_summary: String,
    pub first_observed_at: String,
    pub last_observed_at: String,
    pub resolved_at: Option<String>,
    pub timeline: Vec<IncidentTimelineEntry>,
}

#[derive(Clone, Debug, Deserialize, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct IncidentSummary {
    pub id: Uuid,
    pub correlation_id: Uuid,
    pub service_id: String,
    pub severity: IncidentSeverity,
    pub status: IncidentStatus,
    pub title: String,
    pub first_observed_at: String,
    pub last_observed_at: String,
}

#[derive(Clone, Debug, Deserialize, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct IncidentDetail {
    pub id: Uuid,
    pub correlation_id: Uuid,
    pub service_id: String,
    pub severity: IncidentSeverity,
    pub status: IncidentStatus,
    pub title: String,
    pub first_observed_at: String,
    pub last_observed_at: String,
    pub probable_cause: Option<String>,
    pub confidence: Option<f64>,
    pub affected_services: Vec<String>,
    pub timeline: Vec<IncidentTimelineEntry>,
}

#[derive(Clone, Debug, Deserialize, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct IncidentPage {
    pub items: Vec<IncidentSummary>,
    pub page: u32,
    pub size: u32,
    pub total_elements: u64,
    pub total_pages: u32,
}

impl Incident {
    pub fn detected(observation: IncidentObservation, correlation_id: Uuid) -> Self {
        let id = Uuid::new_v4();
        let severity = severity_for(observation.state);
        let title = match observation.state {
            ObservationState::Down => format!("{} no responde", observation.service_name),
            ObservationState::Degraded => {
                format!("{} presenta degradación", observation.service_name)
            }
            ObservationState::Up | ObservationState::Unknown => {
                unreachable!("only DOWN or DEGRADED observations create an incident")
            }
        };
        let evidence_summary = evidence_for(&observation);
        let occurred_at = observation.observed_at.clone();

        Self {
            id,
            correlation_id,
            fingerprint: fingerprint_for_service(&observation.service_id),
            service_id: observation.service_id,
            severity,
            status: IncidentStatus::Detectado,
            title,
            probable_cause: None,
            confidence: None,
            evidence_summary: evidence_summary.clone(),
            first_observed_at: occurred_at.clone(),
            last_observed_at: occurred_at.clone(),
            resolved_at: None,
            timeline: vec![IncidentTimelineEntry {
                at: occurred_at,
                kind: IncidentEventKind::Observation,
                summary: evidence_summary,
            }],
        }
    }

    pub fn summary(&self) -> IncidentSummary {
        IncidentSummary {
            id: self.id,
            correlation_id: self.correlation_id,
            service_id: self.service_id.clone(),
            severity: self.severity,
            status: self.status,
            title: self.title.clone(),
            first_observed_at: self.first_observed_at.clone(),
            last_observed_at: self.last_observed_at.clone(),
        }
    }

    pub fn detail(&self, affected_services: Vec<String>) -> IncidentDetail {
        IncidentDetail {
            id: self.id,
            correlation_id: self.correlation_id,
            service_id: self.service_id.clone(),
            severity: self.severity,
            status: self.status,
            title: self.title.clone(),
            first_observed_at: self.first_observed_at.clone(),
            last_observed_at: self.last_observed_at.clone(),
            probable_cause: self.probable_cause.clone(),
            confidence: self.confidence,
            affected_services,
            timeline: self.timeline.clone(),
        }
    }

    /// Applies a later DOWN/DEGRADED observation to an active incident.
    /// Returns a status event only when severity changes, matching the existing store.
    pub fn observe(&mut self, observation: &IncidentObservation) -> Option<IncidentStatusEvent> {
        if self.status.is_terminal()
            || self.service_id != observation.service_id
            || !matches!(
                observation.state,
                ObservationState::Down | ObservationState::Degraded
            )
        {
            return None;
        }

        let next_severity = severity_for(observation.state);
        let changed = self.severity != next_severity;
        let evidence = evidence_for(observation);
        self.severity = next_severity;
        self.evidence_summary = evidence.clone();
        self.last_observed_at.clone_from(&observation.observed_at);
        if changed {
            self.timeline.push(IncidentTimelineEntry {
                at: observation.observed_at.clone(),
                kind: IncidentEventKind::StateChange,
                summary: format!("Severidad actualizada a {:?}: {evidence}", next_severity),
            });
            Some(IncidentStatusEvent::new(
                self.id,
                self.correlation_id,
                self.status,
                observation.observed_at.clone(),
            ))
        } else {
            None
        }
    }

    /// Resolves an active incident after an UP observation.
    pub fn resolve(&mut self, observed_at: impl Into<String>) -> Option<IncidentStatusEvent> {
        if self.status.is_terminal() {
            return None;
        }
        let observed_at = observed_at.into();
        self.status = IncidentStatus::Resuelto;
        self.last_observed_at.clone_from(&observed_at);
        self.resolved_at = Some(observed_at.clone());
        self.timeline.push(IncidentTimelineEntry {
            at: observed_at.clone(),
            kind: IncidentEventKind::StateChange,
            summary: "Servicio observado UP; incidente marcado RESUELTO.".into(),
        });
        Some(IncidentStatusEvent::new(
            self.id,
            self.correlation_id,
            self.status,
            observed_at,
        ))
    }
}

pub fn fingerprint_for_service(service_id: &str) -> String {
    format!("service-health:{service_id}")
}

fn severity_for(state: ObservationState) -> IncidentSeverity {
    match state {
        ObservationState::Down => IncidentSeverity::Critical,
        ObservationState::Degraded => IncidentSeverity::Warning,
        ObservationState::Up | ObservationState::Unknown => {
            unreachable!("UP and UNKNOWN do not create or update incidents")
        }
    }
}

fn evidence_for(observation: &IncidentObservation) -> String {
    format!(
        "Observed state={:?}, RPS={}, HTTP p95 ms={}, HTTP 5xx ratio={}",
        observation.state,
        value(observation.requests_per_second),
        value(observation.http_p95_milliseconds),
        value(observation.http5xx_rate),
    )
}

fn value(value: Option<f64>) -> String {
    value.map_or_else(|| "UNKNOWN".into(), |number| number.to_string())
}

#[cfg(test)]
mod tests {
    use uuid::Uuid;

    use super::{Incident, IncidentEventKind, fingerprint_for_service};
    use crate::features::incidents::domain::{
        IncidentObservation, IncidentSeverity, IncidentStatus, ObservationState,
    };

    fn observation(state: ObservationState, at: &str) -> IncidentObservation {
        IncidentObservation {
            service_id: "orders".into(),
            service_name: "Orders".into(),
            state,
            requests_per_second: Some(2.5),
            http_p95_milliseconds: None,
            http5xx_rate: Some(0.2),
            observed_at: at.into(),
        }
    }

    #[test]
    fn detection_matches_existing_severity_title_fingerprint_and_initial_state() {
        let incident = Incident::detected(
            observation(ObservationState::Down, "2026-11-23T10:00:00Z"),
            Uuid::from_u128(11),
        );
        assert_eq!(incident.status, IncidentStatus::Detectado);
        assert_eq!(incident.severity, IncidentSeverity::Critical);
        assert_eq!(incident.title, "Orders no responde");
        assert_eq!(incident.fingerprint, "service-health:orders");
        assert_eq!(incident.timeline[0].kind, IncidentEventKind::Observation);
    }

    #[test]
    fn repeated_same_severity_deduplicates_and_only_severity_change_emits_event() {
        let mut incident = Incident::detected(
            observation(ObservationState::Degraded, "2026-11-23T10:00:00Z"),
            Uuid::from_u128(12),
        );
        assert!(
            incident
                .observe(&observation(
                    ObservationState::Degraded,
                    "2026-11-23T10:00:01Z"
                ))
                .is_none()
        );
        let event = incident
            .observe(&observation(ObservationState::Down, "2026-11-23T10:00:02Z"))
            .expect("severity change emits event");
        assert_eq!(incident.severity, IncidentSeverity::Critical);
        assert_eq!(event.payload.status, incident.status);
        assert_eq!(incident.timeline.len(), 2);
        assert_eq!(incident.last_observed_at, "2026-11-23T10:00:02Z");
    }

    #[test]
    fn resolve_is_terminal_and_carries_the_existing_event_contract() {
        let correlation = Uuid::from_u128(13);
        let mut incident = Incident::detected(
            observation(ObservationState::Down, "2026-11-23T10:00:00Z"),
            correlation,
        );
        let event = incident
            .resolve("2026-11-23T10:00:05Z")
            .expect("active incident resolves");
        assert_eq!(incident.status, IncidentStatus::Resuelto);
        assert_eq!(
            incident.resolved_at.as_deref(),
            Some("2026-11-23T10:00:05Z")
        );
        assert_eq!(event.correlation_id, correlation);
        assert_eq!(event.event_type, "incident.status.v1");
        assert!(incident.resolve("2026-11-23T10:00:06Z").is_none());
    }

    #[test]
    fn fingerprint_is_stable_for_repeated_observations_of_one_service() {
        assert_eq!(fingerprint_for_service("orders"), "service-health:orders");
    }
}
