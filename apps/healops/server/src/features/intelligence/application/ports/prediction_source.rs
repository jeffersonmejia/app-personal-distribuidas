use crate::features::intelligence::domain::PredictionResponse;

#[derive(Clone, Copy, Debug, Eq, PartialEq)]
pub enum PredictionSourceError {
    Unavailable,
    InvalidModel,
}

/// Read-only predictions port. It does not train, evaluate, or activate models.
pub trait PredictionSource: Send + Sync {
    fn current_prediction(&self) -> Result<PredictionResponse, PredictionSourceError>;
}
