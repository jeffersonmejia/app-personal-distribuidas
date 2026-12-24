use std::{
    sync::Arc,
    time::{SystemTime, UNIX_EPOCH},
};

use async_trait::async_trait;
use axum::{
    Extension, Json, Router,
    extract::{State, rejection::JsonRejection},
    http::{HeaderMap, HeaderName, HeaderValue, StatusCode, header},
    response::{IntoResponse, Response},
    routing::{get, post},
};
use chrono::Utc;
use serde::Serialize;
use uuid::Uuid;

use crate::features::{
    auth::domain::AuthenticatedUser,
    observability::{
        application::ports::TelemetrySnapshotSource,
        domain::telemetry_signals::DependencyFailureRatio,
    },
    rules::domain::{
        RuleEvaluationRequest, RuleThresholds, assess_snapshot, default_rule_catalog,
        evaluate_rules,
    },
};

const CORRELATION_HEADER: &str = "x-correlation-id";

#[derive(Clone, Copy, Debug, Eq, PartialEq)]
pub enum ThresholdsLookupError {
    Unavailable,
}

#[async_trait]
pub trait ApplicationThresholdsSource: Send + Sync {
    async fn thresholds_for_application(
        &self,
        application_id: Uuid,
    ) -> Result<Option<RuleThresholds>, ThresholdsLookupError>;

    async fn default_lab_thresholds(&self) -> Option<RuleThresholds>;
}

#[derive(Clone)]
pub struct RulesHttpState {
    telemetry: Arc<dyn TelemetrySnapshotSource>,
    dependencies: Arc<dyn Fn() -> Vec<DependencyFailureRatio> + Send + Sync>,
    thresholds_source: Arc<dyn ApplicationThresholdsSource>,
}

impl RulesHttpState {
    pub fn new(
        telemetry: Arc<dyn TelemetrySnapshotSource>,
        dependencies: impl Fn() -> Vec<DependencyFailureRatio> + Send + Sync + 'static,
        thresholds_source: Arc<dyn ApplicationThresholdsSource>,
    ) -> Self {
        Self {
            telemetry,
            dependencies: Arc::new(dependencies),
            thresholds_source,
        }
    }
}

pub fn router(state: RulesHttpState) -> Router {
    Router::new()
        .route("/api/v1/rules", get(list_rules))
        .route("/api/v1/rules/assessment", get(get_assessment))
        .route("/api/v1/rules/evaluate", post(evaluate))
        .with_state(state)
}

async fn list_rules(
    Extension(_user): Extension<AuthenticatedUser>,
    headers: HeaderMap,
) -> Response {
    let correlation_id = correlation_id(&headers);
    json_response(StatusCode::OK, default_rule_catalog(), correlation_id)
}

async fn get_assessment(
    State(state): State<RulesHttpState>,
    Extension(_user): Extension<AuthenticatedUser>,
    headers: HeaderMap,
) -> Response {
    let correlation_id = correlation_id(&headers);
    let thresholds = state
        .thresholds_source
        .default_lab_thresholds()
        .await
        .unwrap_or_default();
    let snapshot = state.telemetry.latest_snapshot().ok();
    let dependencies = (state.dependencies)();
    let now_unix_ms = SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map_or(0, |d| i64::try_from(d.as_millis()).unwrap_or(i64::MAX));
    let assessment = assess_snapshot(snapshot.as_ref(), &dependencies, &thresholds, now_unix_ms);
    json_response(StatusCode::OK, assessment, correlation_id)
}

async fn evaluate(
    State(state): State<RulesHttpState>,
    Extension(_user): Extension<AuthenticatedUser>,
    headers: HeaderMap,
    body: Result<Json<RuleEvaluationRequest>, JsonRejection>,
) -> Result<Response, ApiError> {
    let correlation_id = correlation_id(&headers);
    let Json(request) =
        body.map_err(|_| ApiError::bad_request("INVALID_REQUEST", correlation_id))?;
    request
        .validate()
        .map_err(|_| ApiError::bad_request("INVALID_RULE_EVALUATION_INPUT", correlation_id))?;

    let thresholds = if let Some(app_id) = request.application_id {
        state
            .thresholds_source
            .thresholds_for_application(app_id)
            .await
            .map_err(|_| ApiError::unavailable(correlation_id))?
            .ok_or_else(|| ApiError::not_found(correlation_id))?
    } else {
        RuleThresholds::default()
    };

    let result = evaluate_rules(&request, &thresholds, Utc::now())
        .map_err(|_| ApiError::bad_request("INVALID_RULE_EVALUATION_INPUT", correlation_id))?;
    Ok(json_response(StatusCode::OK, result, correlation_id))
}

fn correlation_id(headers: &HeaderMap) -> Uuid {
    headers
        .get(CORRELATION_HEADER)
        .and_then(|value| value.to_str().ok())
        .and_then(|value| Uuid::parse_str(value).ok())
        .filter(|id| !id.is_nil())
        .unwrap_or_else(Uuid::new_v4)
}

fn json_response<T: Serialize>(status: StatusCode, body: T, correlation_id: Uuid) -> Response {
    let mut response = (status, Json(body)).into_response();
    if let (Ok(name), Ok(value)) = (
        HeaderName::from_bytes(CORRELATION_HEADER.as_bytes()),
        HeaderValue::try_from(correlation_id.to_string()),
    ) {
        response.headers_mut().insert(name, value);
    }
    response
}

#[derive(Serialize)]
struct ApiProblem {
    #[serde(rename = "type")]
    problem_type: &'static str,
    title: &'static str,
    status: u16,
    code: &'static str,
    detail: &'static str,
    #[serde(rename = "correlationId")]
    correlation_id: Uuid,
}

#[derive(Debug)]
struct ApiError {
    status: StatusCode,
    code: &'static str,
    title: &'static str,
    detail: &'static str,
    correlation_id: Uuid,
}

impl ApiError {
    const fn bad_request(code: &'static str, correlation_id: Uuid) -> Self {
        Self {
            status: StatusCode::BAD_REQUEST,
            code,
            title: "Invalid request",
            detail: "The rule evaluation input failed validation.",
            correlation_id,
        }
    }

    const fn not_found(correlation_id: Uuid) -> Self {
        Self {
            status: StatusCode::NOT_FOUND,
            code: "APPLICATION_NOT_FOUND",
            title: "Not found",
            detail: "The requested supervised application was not found.",
            correlation_id,
        }
    }

    const fn unavailable(correlation_id: Uuid) -> Self {
        Self {
            status: StatusCode::SERVICE_UNAVAILABLE,
            code: "APPLICATION_STORE_UNAVAILABLE",
            title: "Service unavailable",
            detail: "Application configuration storage is temporarily unavailable.",
            correlation_id,
        }
    }
}

impl IntoResponse for ApiError {
    fn into_response(self) -> Response {
        let mut response = (
            self.status,
            [(header::CONTENT_TYPE, "application/problem+json")],
            Json(ApiProblem {
                problem_type: "about:blank",
                title: self.title,
                status: self.status.as_u16(),
                code: self.code,
                detail: self.detail,
                correlation_id: self.correlation_id,
            }),
        )
            .into_response();
        if let (Ok(name), Ok(value)) = (
            HeaderName::from_bytes(CORRELATION_HEADER.as_bytes()),
            HeaderValue::try_from(self.correlation_id.to_string()),
        ) {
            response.headers_mut().insert(name, value);
        }
        response
    }
}

#[cfg(test)]
mod tests {
    use std::sync::Arc;

    use axum::{
        Extension, Json,
        extract::State,
        http::{HeaderMap, StatusCode},
        response::IntoResponse,
    };
    use uuid::Uuid;

    use crate::features::{
        auth::domain::{AioPsRole, AuthenticatedUser},
        observability::{
            application::ports::{TelemetryReadError, TelemetrySnapshotSource},
            domain::TelemetrySnapshot,
        },
        rules::domain::{RuleEvaluationRequest, RuleThresholds},
    };

    use super::{
        ApplicationThresholdsSource, RulesHttpState, ThresholdsLookupError, evaluate,
        get_assessment,
    };

    struct UnavailableTelemetry;
    impl TelemetrySnapshotSource for UnavailableTelemetry {
        fn latest_snapshot(&self) -> Result<TelemetrySnapshot, TelemetryReadError> {
            Err(TelemetryReadError::Unavailable)
        }
    }

    struct EmptyThresholds;
    #[async_trait::async_trait]
    impl ApplicationThresholdsSource for EmptyThresholds {
        async fn thresholds_for_application(
            &self,
            _application_id: Uuid,
        ) -> Result<Option<RuleThresholds>, ThresholdsLookupError> {
            Ok(None)
        }

        async fn default_lab_thresholds(&self) -> Option<RuleThresholds> {
            None
        }
    }

    fn test_user() -> AuthenticatedUser {
        AuthenticatedUser {
            id: Uuid::new_v4(),
            username: "operador".to_owned(),
            role: AioPsRole::Operador,
        }
    }

    #[tokio::test]
    async fn unavailable_telemetry_assessment_returns_unknown_and_ineligible() {
        let state = RulesHttpState::new(
            Arc::new(UnavailableTelemetry),
            Vec::new,
            Arc::new(EmptyThresholds),
        );
        let response = get_assessment(State(state), Extension(test_user()), HeaderMap::new()).await;
        assert_eq!(response.status(), StatusCode::OK);
        let body = axum::body::to_bytes(response.into_body(), 65_536)
            .await
            .unwrap();
        let json: serde_json::Value = serde_json::from_slice(&body).unwrap();
        assert_eq!(json["status"], "UNKNOWN");
        assert_eq!(json["riskLevel"], "UNKNOWN");
        assert_eq!(json["horizonSeconds"], 60);
        assert_eq!(json["eligibleForDecision"], false);
    }

    #[tokio::test]
    async fn evaluate_returns_404_when_application_id_is_missing() {
        let state = RulesHttpState::new(
            Arc::new(UnavailableTelemetry),
            Vec::new,
            Arc::new(EmptyThresholds),
        );
        let req = RuleEvaluationRequest {
            application_id: Some(Uuid::new_v4()),
            service_id: "orders".to_owned(),
            service_up: Some(true),
            requests_per_second: None,
            http5xx_rate: Some(0.0),
            http_p95_milliseconds: Some(50.0),
            cpu_usage_ratio: None,
            memory_usage_ratio: None,
            dependency_failure_ratio: None,
            upstream_down_services: Vec::new(),
            sample_age_seconds: None,
        };
        let err = evaluate(
            State(state),
            Extension(test_user()),
            HeaderMap::new(),
            Ok(Json(req)),
        )
        .await
        .unwrap_err()
        .into_response();
        assert_eq!(err.status(), StatusCode::NOT_FOUND);
    }
}
