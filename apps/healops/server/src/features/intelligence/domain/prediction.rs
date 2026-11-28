use serde::Serialize;
use thiserror::Error;

#[derive(Clone, Copy, Debug, Eq, PartialEq, Serialize)]
#[serde(rename_all = "SCREAMING_SNAKE_CASE")]
pub enum PredictionStatus {
    Available,
    Unknown,
    Degraded,
}

#[derive(Clone, Debug, PartialEq, Serialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct PredictionResponse {
    status: PredictionStatus,
    horizon_seconds: u16,
    probability: Option<f64>,
    eligible_for_decision: bool,
    observed_at: Option<String>,
}

#[derive(Clone, Copy, Debug, Eq, Error, PartialEq)]
pub enum PredictionValidationError {
    #[error("probability must be finite and between zero and one")]
    InvalidProbability,
}

impl PredictionResponse {
    pub const HORIZON_SECONDS: u16 = 60;

    pub fn unknown(observed_at: Option<String>) -> Self {
        Self {
            status: PredictionStatus::Unknown,
            horizon_seconds: Self::HORIZON_SECONDS,
            probability: None,
            eligible_for_decision: false,
            observed_at,
        }
    }

    pub fn degraded(observed_at: Option<String>) -> Self {
        Self {
            status: PredictionStatus::Degraded,
            horizon_seconds: Self::HORIZON_SECONDS,
            probability: None,
            eligible_for_decision: false,
            observed_at,
        }
    }

    /// Creates a prediction value for display; this never grants decision eligibility.
    pub fn available(
        probability: f64,
        observed_at: String,
    ) -> Result<Self, PredictionValidationError> {
        if !probability.is_finite() || !(0.0..=1.0).contains(&probability) {
            return Err(PredictionValidationError::InvalidProbability);
        }

        Ok(Self {
            status: PredictionStatus::Available,
            horizon_seconds: Self::HORIZON_SECONDS,
            probability: Some(probability),
            eligible_for_decision: false,
            observed_at: Some(observed_at),
        })
    }

    pub const fn status(&self) -> PredictionStatus {
        self.status
    }

    pub const fn horizon_seconds(&self) -> u16 {
        self.horizon_seconds
    }

    pub const fn probability(&self) -> Option<f64> {
        self.probability
    }

    pub const fn eligible_for_decision(&self) -> bool {
        self.eligible_for_decision
    }

    pub fn observed_at(&self) -> Option<&str> {
        self.observed_at.as_deref()
    }
}

#[cfg(test)]
mod tests {
    use super::{PredictionResponse, PredictionStatus, PredictionValidationError};

    #[test]
    fn unknown_response_matches_contract_and_fails_closed() {
        let response = PredictionResponse::unknown(None);

        assert_eq!(response.status(), PredictionStatus::Unknown);
        assert_eq!(response.horizon_seconds(), 60);
        assert_eq!(response.probability(), None);
        assert!(!response.eligible_for_decision());
    }

    #[test]
    fn displayed_prediction_is_never_decision_eligible() {
        let response = PredictionResponse::available(0.9, "2026-11-23T10:00:00Z".into())
            .expect("valid probability");

        assert_eq!(response.status(), PredictionStatus::Available);
        assert_eq!(response.probability(), Some(0.9));
        assert!(!response.eligible_for_decision());
    }

    #[test]
    fn rejects_invalid_probabilities() {
        for probability in [f64::NAN, f64::INFINITY, -0.01, 1.01] {
            assert_eq!(
                PredictionResponse::available(probability, "observed".into()),
                Err(PredictionValidationError::InvalidProbability)
            );
        }
    }
}
