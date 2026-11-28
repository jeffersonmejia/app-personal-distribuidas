use serde::{Deserialize, Serialize};

#[derive(Clone, Copy, Debug, Deserialize, Eq, PartialEq, Serialize)]
pub enum ObservationState {
    #[serde(rename = "UP")]
    Up,
    #[serde(rename = "DEGRADED")]
    Degraded,
    #[serde(rename = "DOWN")]
    Down,
    #[serde(rename = "UNKNOWN")]
    Unknown,
}

#[derive(Clone, Debug, Deserialize, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct IncidentObservation {
    pub service_id: String,
    pub service_name: String,
    pub state: ObservationState,
    pub requests_per_second: Option<f64>,
    pub http_p95_milliseconds: Option<f64>,
    pub http5xx_rate: Option<f64>,
    pub observed_at: String,
}

#[derive(Clone, Debug, Deserialize, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ServiceObservation {
    pub service_id: String,
    pub service_name: String,
    pub kind: String,
    pub state: ObservationState,
    pub observed_at: Option<String>,
    pub requests_per_second: Option<f64>,
    pub http_p95_milliseconds: Option<f64>,
    pub http5xx_rate: Option<f64>,
}

impl ServiceObservation {
    pub fn is_incident_candidate(&self) -> bool {
        self.kind != "DATABASE" && self.observed_at.as_deref().is_some_and(|at| !at.is_empty())
    }

    pub fn into_incident_observation(self) -> Option<IncidentObservation> {
        if !self.is_incident_candidate()
            || !matches!(
                self.state,
                ObservationState::Down | ObservationState::Degraded
            )
        {
            return None;
        }

        Some(IncidentObservation {
            service_id: self.service_id,
            service_name: self.service_name,
            state: self.state,
            requests_per_second: self.requests_per_second,
            http_p95_milliseconds: self.http_p95_milliseconds,
            http5xx_rate: self.http5xx_rate,
            observed_at: self.observed_at.expect("candidate timestamp checked"),
        })
    }
}

#[cfg(test)]
mod tests {
    use super::{ObservationState, ServiceObservation};

    fn service(
        kind: &str,
        state: ObservationState,
        observed_at: Option<&str>,
    ) -> ServiceObservation {
        ServiceObservation {
            service_id: "orders".into(),
            service_name: "Orders".into(),
            kind: kind.into(),
            state,
            observed_at: observed_at.map(str::to_owned),
            requests_per_second: Some(1.0),
            http_p95_milliseconds: Some(5.0),
            http5xx_rate: Some(0.0),
        }
    }

    #[test]
    fn ignores_database_unknown_and_missing_timestamps() {
        assert!(
            !service(
                "DATABASE",
                ObservationState::Down,
                Some("2026-01-01T00:00:00Z")
            )
            .is_incident_candidate()
        );
        assert!(
            service(
                "SERVICE",
                ObservationState::Unknown,
                Some("2026-01-01T00:00:00Z")
            )
            .into_incident_observation()
            .is_none()
        );
        assert!(!service("SERVICE", ObservationState::Up, None).is_incident_candidate());
    }

    #[test]
    fn converts_down_and_degraded_observations_without_losing_measurements() {
        for state in [ObservationState::Down, ObservationState::Degraded] {
            let observation = service("SERVICE", state, Some("2026-01-01T00:00:00Z"))
                .into_incident_observation()
                .expect("incident candidate");
            assert_eq!(observation.state, state);
            assert_eq!(observation.requests_per_second, Some(1.0));
            assert_eq!(observation.http_p95_milliseconds, Some(5.0));
        }
    }
}
