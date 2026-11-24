use std::sync::Arc;

use axum::{Json, Router, extract::State, routing::get};
use chrono::{DateTime, SecondsFormat, Utc};

use crate::features::intelligence::{
    application::ports::{ModelRegistry, PredictionSource, PredictionSourceError},
    domain::{ModelList, PredictionResponse},
};

#[derive(Clone)]
pub struct IntelligenceHttpState {
    models: Arc<dyn ModelRegistry>,
    predictions: Arc<dyn PredictionSource>,
    observed_at: Arc<dyn Fn() -> Option<String> + Send + Sync>,
}

impl IntelligenceHttpState {
    pub fn new(
        models: Arc<dyn ModelRegistry>,
        predictions: Arc<dyn PredictionSource>,
        observed_at: impl Fn() -> Option<String> + Send + Sync + 'static,
    ) -> Self {
        Self {
            models,
            predictions,
            observed_at: Arc::new(observed_at),
        }
    }
}

/// Exposes the existing read-only AIOps intelligence endpoints.
/// Model registry and prediction failures stay closed by default.
pub fn router(state: IntelligenceHttpState) -> Router {
    Router::new()
        .route("/api/v1/ai/models", get(list_models))
        .route("/api/v1/ai/predictions", get(current_prediction))
        .with_state(state)
}

async fn list_models(State(state): State<IntelligenceHttpState>) -> Json<ModelList> {
    Json(models_or_default(state.models.as_ref()))
}

async fn current_prediction(
    State(state): State<IntelligenceHttpState>,
) -> Json<PredictionResponse> {
    Json(prediction_or_unknown(
        state.predictions.current_prediction(),
        (state.observed_at)(),
    ))
}

fn models_or_default(registry: &dyn ModelRegistry) -> ModelList {
    registry
        .list()
        .unwrap_or_else(|_| ModelList::unavailable_defaults())
}

fn prediction_or_unknown(
    result: Result<PredictionResponse, PredictionSourceError>,
    observed_at: Option<String>,
) -> PredictionResponse {
    result.unwrap_or_else(|_| PredictionResponse::unknown(observed_at))
}

/// Formats telemetry timestamps in the same RFC 3339 form as Java `Instant`.
pub fn observed_at_rfc3339(timestamp_unix_ms: Option<i64>) -> Option<String> {
    timestamp_unix_ms
        .and_then(DateTime::<Utc>::from_timestamp_millis)
        .map(|value| value.to_rfc3339_opts(SecondsFormat::AutoSi, true))
}

#[cfg(test)]
mod tests {
    use super::{models_or_default, observed_at_rfc3339, prediction_or_unknown};
    use crate::features::intelligence::{
        application::ports::{ModelRegistry, ModelRegistryError, PredictionSourceError},
        domain::{ModelStatus, PredictionStatus},
    };

    struct UnavailableRegistry;

    impl ModelRegistry for UnavailableRegistry {
        fn list(
            &self,
        ) -> Result<crate::features::intelligence::domain::ModelList, ModelRegistryError> {
            Err(ModelRegistryError::Unavailable)
        }
    }

    #[test]
    fn observation_timestamp_matches_instant_rfc3339_shape() {
        assert_eq!(
            observed_at_rfc3339(Some(1_700_000_000_125)).as_deref(),
            Some("2023-11-14T22:13:20.125Z")
        );
        assert_eq!(observed_at_rfc3339(None), None);
        assert_eq!(observed_at_rfc3339(Some(i64::MAX)), None);
    }

    #[test]
    fn unavailable_registry_serializes_the_closed_catalog_contract() {
        let models = models_or_default(&UnavailableRegistry);
        assert_eq!(models.items.len(), 2);
        assert!(models.items.iter().all(|model| {
            model.status() == ModelStatus::NotConfigured && !model.eligible_for_decision()
        }));
        let json = serde_json::to_value(models).expect("serialize catalog");
        assert_eq!(json["items"][0]["task"], "DIAGNOSIS");
        assert_eq!(json["items"][0]["eligibleForDecision"], false);
        assert_eq!(json["items"][0]["version"], serde_json::Value::Null);
    }

    #[test]
    fn prediction_errors_serialize_as_unknown_and_ineligible() {
        let response = prediction_or_unknown(
            Err(PredictionSourceError::InvalidModel),
            Some("2023-11-14T22:13:20Z".to_owned()),
        );
        assert_eq!(response.status(), PredictionStatus::Unknown);
        assert!(!response.eligible_for_decision());
        let json = serde_json::to_value(response).expect("serialize prediction");
        assert_eq!(json["status"], "UNKNOWN");
        assert_eq!(json["horizonSeconds"], 60);
        assert_eq!(json["probability"], serde_json::Value::Null);
        assert_eq!(json["eligibleForDecision"], false);
        assert_eq!(json["observedAt"], "2023-11-14T22:13:20Z");
    }
}
