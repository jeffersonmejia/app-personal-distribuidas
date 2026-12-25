use std::{
    sync::Arc,
    time::{SystemTime, UNIX_EPOCH},
};

use async_trait::async_trait;
use axum::{
    Extension, Json, Router,
    extract::{Path, State, rejection::JsonRejection},
    http::{HeaderMap, HeaderName, HeaderValue, StatusCode, header},
    response::{IntoResponse, Response},
    routing::{delete, get, post},
};
use chrono::Utc;
use deadpool_postgres::Pool;
use serde::{Deserialize, Serialize};
use uuid::Uuid;

use crate::features::{
    auth::domain::{AioPsRole, AuthenticatedUser},
    observability::{
        application::ports::TelemetrySnapshotSource,
        domain::telemetry_signals::DependencyFailureRatio,
    },
    rules::domain::{
        RuleCatalog, RuleCategory, RuleDefinition, RuleEvaluationRequest, RuleSeverity,
        RuleThresholds, assess_snapshot, default_rule_catalog, evaluate_rules,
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
    pool: Option<Pool>,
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
            pool: None,
        }
    }

    pub fn with_pool(mut self, pool: Pool) -> Self {
        self.pool = Some(pool);
        self
    }
}

pub fn router(state: RulesHttpState) -> Router {
    Router::new()
        .route("/api/v1/rules", get(list_rules).post(create_rule))
        .route("/api/v1/rules/{rule_id}", delete(delete_rule))
        .route("/api/v1/rules/assessment", get(get_assessment))
        .route("/api/v1/rules/evaluate", post(evaluate))
        .with_state(state)
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
struct CreateRuleRequest {
    name: String,
    category: RuleCategory,
    description: String,
    severity: RuleSeverity,
    #[serde(default = "default_true")]
    enabled: bool,
    condition_summary: String,
    #[serde(default)]
    eligible_for_decision: bool,
}

fn default_true() -> bool {
    true
}

fn slugify_rule_id(name: &str) -> String {
    let mut slug = String::from("rule-custom-");
    let mut prev_dash = true;
    for ch in name.chars() {
        let lower = ch.to_ascii_lowercase();
        if lower.is_ascii_alphanumeric() {
            slug.push(lower);
            prev_dash = false;
        } else if !prev_dash {
            slug.push('-');
            prev_dash = true;
        }
        if slug.len() >= 68 {
            break;
        }
    }
    let trimmed = slug.trim_end_matches('-');
    let suffix = &Uuid::new_v4().simple().to_string()[..6];
    if trimmed.len() <= 12 {
        format!("rule-custom-{suffix}")
    } else {
        format!("{trimmed}-{suffix}")
    }
}

fn category_to_db(cat: RuleCategory) -> &'static str {
    match cat {
        RuleCategory::Health => "HEALTH",
        RuleCategory::Diagnosis => "DIAGNOSIS",
        RuleCategory::RiskAssessment => "RISK_ASSESSMENT",
    }
}

fn category_from_db(raw: &str) -> RuleCategory {
    match raw {
        "DIAGNOSIS" => RuleCategory::Diagnosis,
        "RISK_ASSESSMENT" => RuleCategory::RiskAssessment,
        _ => RuleCategory::Health,
    }
}

fn severity_to_db(sev: RuleSeverity) -> &'static str {
    match sev {
        RuleSeverity::Info => "INFO",
        RuleSeverity::Warning => "WARNING",
        RuleSeverity::Critical => "CRITICAL",
    }
}

fn severity_from_db(raw: &str) -> RuleSeverity {
    match raw {
        "CRITICAL" => RuleSeverity::Critical,
        "WARNING" => RuleSeverity::Warning,
        _ => RuleSeverity::Info,
    }
}

async fn list_rules(
    State(state): State<RulesHttpState>,
    Extension(_user): Extension<AuthenticatedUser>,
    headers: HeaderMap,
) -> Response {
    let correlation_id = correlation_id(&headers);
    let mut catalog = default_rule_catalog();
    if let Some(pool) = &state.pool {
        if let Ok(client) = pool.get().await {
            if let Ok(rows) = client
                .query(
                    "SELECT id, name, category, description, severity, enabled, condition_summary, eligible_for_decision
                     FROM aiops.custom_rules
                     ORDER BY created_at DESC",
                    &[],
                )
                .await
            {
                let mut custom_items: Vec<RuleDefinition> = rows
                    .into_iter()
                    .map(|row| RuleDefinition {
                        id: row.get(0),
                        name: row.get(1),
                        category: category_from_db(row.get::<_, String>(2).as_str()),
                        description: row.get(3),
                        severity: severity_from_db(row.get::<_, String>(4).as_str()),
                        enabled: row.get(5),
                        condition_summary: row.get(6),
                        eligible_for_decision: row.get(7),
                    })
                    .collect();
                custom_items.extend(catalog.items);
                catalog = RuleCatalog { items: custom_items };
            }
        }
    }
    json_response(StatusCode::OK, catalog, correlation_id)
}

async fn create_rule(
    State(state): State<RulesHttpState>,
    Extension(user): Extension<AuthenticatedUser>,
    headers: HeaderMap,
    body: Result<Json<CreateRuleRequest>, JsonRejection>,
) -> Result<Response, ApiError> {
    let correlation_id = correlation_id(&headers);
    if user.role != AioPsRole::Admin {
        return Err(ApiError {
            status: StatusCode::FORBIDDEN,
            code: "FORBIDDEN",
            title: "Acceso denegado",
            detail: "Solo un administrador puede gestionar reglas.",
            correlation_id,
        });
    }
    let Json(request) =
        body.map_err(|_| ApiError::bad_request("INVALID_REQUEST", correlation_id))?;
    let name = request.name.trim();
    let description = request.description.trim();
    let condition_summary = request.condition_summary.trim();
    if name.is_empty()
        || name.chars().count() > 120
        || description.is_empty()
        || description.chars().count() > 600
        || condition_summary.is_empty()
        || condition_summary.chars().count() > 240
    {
        return Err(ApiError::bad_request("INVALID_RULE_DEFINITION", correlation_id));
    }
    let pool = state
        .pool
        .as_ref()
        .ok_or_else(|| ApiError::unavailable(correlation_id))?;
    let client = pool
        .get()
        .await
        .map_err(|_| ApiError::unavailable(correlation_id))?;
    let id = slugify_rule_id(name);
    client
        .execute(
            "INSERT INTO aiops.custom_rules (id, name, category, description, severity, enabled, condition_summary, eligible_for_decision)
             VALUES ($1, $2, $3, $4, $5, $6, $7, $8)",
            &[
                &id,
                &name,
                &category_to_db(request.category),
                &description,
                &severity_to_db(request.severity),
                &request.enabled,
                &condition_summary,
                &request.eligible_for_decision,
            ],
        )
        .await
        .map_err(|_| ApiError::unavailable(correlation_id))?;

    let created = RuleDefinition {
        id,
        name: name.to_owned(),
        category: request.category,
        description: description.to_owned(),
        severity: request.severity,
        enabled: request.enabled,
        condition_summary: condition_summary.to_owned(),
        eligible_for_decision: request.eligible_for_decision,
    };
    Ok(json_response(StatusCode::CREATED, created, correlation_id))
}

async fn delete_rule(
    State(state): State<RulesHttpState>,
    Extension(user): Extension<AuthenticatedUser>,
    headers: HeaderMap,
    Path(rule_id): Path<String>,
) -> Result<Response, ApiError> {
    let correlation_id = correlation_id(&headers);
    if user.role != AioPsRole::Admin {
        return Err(ApiError {
            status: StatusCode::FORBIDDEN,
            code: "FORBIDDEN",
            title: "Acceso denegado",
            detail: "Solo un administrador puede gestionar reglas.",
            correlation_id,
        });
    }
    let pool = state
        .pool
        .as_ref()
        .ok_or_else(|| ApiError::unavailable(correlation_id))?;
    let client = pool
        .get()
        .await
        .map_err(|_| ApiError::unavailable(correlation_id))?;
    let deleted = client
        .execute("DELETE FROM aiops.custom_rules WHERE id = $1", &[&rule_id])
        .await
        .map_err(|_| ApiError::unavailable(correlation_id))?;
    if deleted == 0 {
        return Err(ApiError::not_found(correlation_id));
    }
    let mut response = StatusCode::NO_CONTENT.into_response();
    if let Ok(value) = HeaderValue::from_str(&correlation_id.to_string()) {
        response
            .headers_mut()
            .insert(HeaderName::from_static(CORRELATION_HEADER), value);
    }
    Ok(response)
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
