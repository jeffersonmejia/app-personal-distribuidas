use std::{
    collections::BTreeMap,
    num::NonZeroU64,
    sync::Arc,
    time::{Duration, SystemTime, UNIX_EPOCH},
};

use axum::{
    Extension, Json, Router,
    extract::{Path, State},
    http::{HeaderValue, StatusCode, header},
    response::{IntoResponse, Response},
    routing::post,
};
use ed25519_dalek::Signer;
use serde::{Deserialize, Serialize};
use uuid::Uuid;

use crate::features::{
    agents::{
        commands::{
            application::{
                ports::{
                    DispatchOutcome, DispatchPermit, ExecutorError, ExecutorOutcome,
                    RecoveryDispatchRequest,
                },
                services::{
                    DispatchCommandError, DispatchReceipt, RecoveryApprovalScope,
                    RecoveryApprovalService, RecoveryCommandDispatcher,
                },
            },
            domain::{
                LocalPolicy, RecoveryAction, RecoveryObservation, RecoveryVerification,
                RecoveryVerificationState, SignedCommand,
            },
        },
        identity::domain::{AgentId, CorrelationId, IncidentId, TargetId},
    },
    auth::domain::AuthenticatedUser,
    incidents::{application::ports::IncidentReader, domain::IncidentDetail},
    observability::{
        application::ports::TelemetrySnapshotSource, domain::ObservationState,
        infrastructure::collector::PrometheusHttpAdapter,
    },
    policies::domain::RecoveryPolicy,
};

pub(crate) struct RecoveryHttpState {
    pub incidents: Arc<dyn IncidentReader>,
    pub dispatcher: Arc<RecoveryCommandDispatcher>,
    pub approval_service: Arc<RecoveryApprovalService>,
    pub local_policy: LocalPolicy,
    pub policy: RecoveryPolicy,
    pub require_eligible_model: bool,
    pub signing_key: Arc<ed25519_dalek::SigningKey>,
    pub signing_key_id: String,
    pub agent_id: AgentId,
    pub maximum_command_ttl_ms: u64,
    pub target_service_ids: BTreeMap<TargetId, String>,
    pub telemetry: Arc<PrometheusHttpAdapter>,
    pub verification_healthy_period_ms: u64,
    pub verification_deadline_ms: u64,
    pub verification_max_sample_gap_ms: u64,
}

pub(crate) fn router(state: RecoveryHttpState) -> Router {
    Router::new()
        .route(
            "/api/v1/incidents/{incident_id}/recovery-approvals",
            post(grant_approval),
        )
        .route(
            "/api/v1/incidents/{incident_id}/recovery-dispatches",
            post(dispatch_recovery),
        )
        .with_state(Arc::new(state))
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
struct ApprovalRequest {
    target_id: Uuid,
    action: i32,
    valid_for_ms: u64,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
struct DispatchRequest {
    target_id: Uuid,
    action: i32,
    approval_id: Option<Uuid>,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
struct ApprovalResponse {
    approval_id: Uuid,
    issued_at_unix_ms: u64,
    expires_at_unix_ms: u64,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
struct DispatchResponse {
    command_id: Uuid,
    status: &'static str,
    recovered: bool,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
struct Problem {
    status: u16,
    code: &'static str,
    correlation_id: Uuid,
}

async fn grant_approval(
    State(state): State<Arc<RecoveryHttpState>>,
    Extension(actor): Extension<AuthenticatedUser>,
    Path(incident_uuid): Path<Uuid>,
    Json(body): Json<ApprovalRequest>,
) -> Result<Response, ApiError> {
    if !state.policy.is_enabled() {
        return Err(ApiError::new(
            StatusCode::CONFLICT,
            "RECOVERY_POLICY_DISABLED",
        ));
    }
    let incident = active_incident(&state, incident_uuid).await?;
    let action = RecoveryAction::try_from(body.action)
        .map_err(|_| ApiError::new(StatusCode::BAD_REQUEST, "INVALID_ACTION"))?;
    let valid_for_ms = NonZeroU64::new(body.valid_for_ms)
        .ok_or_else(|| ApiError::new(StatusCode::BAD_REQUEST, "INVALID_VALIDITY"))?;
    let approval = state
        .approval_service
        .grant(
            &actor,
            RecoveryApprovalScope {
                target_id: TargetId::from_uuid(body.target_id),
                incident_id: IncidentId::from_uuid(incident.id),
                correlation_id: CorrelationId::from_uuid(incident.correlation_id),
                action,
                valid_for_ms,
            },
            &state.local_policy,
        )
        .await
        .map_err(map_approval_error)?;
    Ok((
        StatusCode::CREATED,
        Json(ApprovalResponse {
            approval_id: approval.approval_id,
            issued_at_unix_ms: approval.issued_at_unix_ms,
            expires_at_unix_ms: approval.expires_at_unix_ms,
        }),
    )
        .into_response())
}

async fn dispatch_recovery(
    State(state): State<Arc<RecoveryHttpState>>,
    Extension(actor): Extension<AuthenticatedUser>,
    Path(incident_uuid): Path<Uuid>,
    Json(body): Json<DispatchRequest>,
) -> Result<Response, ApiError> {
    if !state.policy.is_enabled() {
        return Err(ApiError::new(
            StatusCode::CONFLICT,
            "RECOVERY_POLICY_DISABLED",
        ));
    }
    let incident = active_incident(&state, incident_uuid).await?;
    if incident.timeline.is_empty() {
        return Err(ApiError::new(
            StatusCode::CONFLICT,
            "INCIDENT_EVIDENCE_UNAVAILABLE",
        ));
    }
    let action = RecoveryAction::try_from(body.action)
        .map_err(|_| ApiError::new(StatusCode::BAD_REQUEST, "INVALID_ACTION"))?;
    let now = unix_time_ms()?;
    let expires = now
        .checked_add(state.maximum_command_ttl_ms)
        .ok_or_else(|| ApiError::new(StatusCode::SERVICE_UNAVAILABLE, "CLOCK_OUT_OF_RANGE"))?;
    let mut command = SignedCommand {
        protocol_version: 1,
        command_id: Uuid::new_v4(),
        agent_id: state.agent_id,
        target_id: TargetId::from_uuid(body.target_id),
        action,
        incident_id: IncidentId::from_uuid(incident.id),
        correlation_id: CorrelationId::from_uuid(incident.correlation_id),
        issued_at_unix_ms: now,
        expires_at_unix_ms: expires,
        policy_version: state.local_policy.version(),
        policy_digest: *state.local_policy.digest(),
        key_id: state.signing_key_id.clone(),
        signature: [0; 64],
    };
    command.signature = state
        .signing_key
        .sign(&command.canonical_signing_bytes().map_err(|_| {
            ApiError::new(StatusCode::INTERNAL_SERVER_ERROR, "COMMAND_ENCODING_FAILED")
        })?)
        .to_bytes();

    let result = state
        .dispatcher
        .dispatch(
            RecoveryDispatchRequest {
                command: command.clone(),
                policy: state.policy.clone(),
                actor_id: actor.id,
                approval_id: body.approval_id,
                evidence_available: true,
                model_required: state.require_eligible_model,
                model_eligible: false,
                now_unix_ms: now,
            },
            state.local_policy.clone(),
        )
        .await;

    match result {
        Ok(DispatchReceipt {
            permit,
            outcome: DispatchOutcome::Observed(observation),
            recorded_at_unix_ms,
        }) => {
            let status = match observation.outcome {
                ExecutorOutcome::RestartAcknowledged => {
                    if let Some(service_id) = state.target_service_ids.get(&command.target_id) {
                        if spawn_recovery_verification(
                            &state,
                            permit,
                            command.target_id,
                            service_id.clone(),
                            recorded_at_unix_ms,
                        ) {
                            "VERIFICATION_PENDING"
                        } else {
                            "VERIFICATION_SOURCE_UNSUPPORTED"
                        }
                    } else {
                        "VERIFICATION_SOURCE_UNCONFIGURED"
                    }
                }
                ExecutorOutcome::Inspected(_) | ExecutorOutcome::HealthChecked(_) => "OBSERVED",
            };
            Ok((
                StatusCode::ACCEPTED,
                Json(DispatchResponse {
                    command_id: command.command_id,
                    status,
                    recovered: false,
                }),
            )
                .into_response())
        }
        Ok(DispatchReceipt {
            outcome:
                DispatchOutcome::Rejected(
                    ExecutorError::OutcomeUnknown | ExecutorError::InvalidResponse,
                ),
            ..
        }) => Ok((
            StatusCode::ACCEPTED,
            Json(DispatchResponse {
                command_id: command.command_id,
                status: "OUTCOME_UNKNOWN",
                recovered: false,
            }),
        )
            .into_response()),
        Ok(DispatchReceipt {
            outcome: DispatchOutcome::Rejected(_),
            ..
        }) => Err(ApiError::new(StatusCode::CONFLICT, "RECOVERY_REJECTED")),
        Err(error) => Err(map_dispatch_error(error)),
    }
}

fn spawn_recovery_verification(
    state: &RecoveryHttpState,
    permit: DispatchPermit,
    target_id: TargetId,
    service_id: String,
    acknowledged_at_unix_ms: u64,
) -> bool {
    if service_id != "microservices-orders" {
        tracing::warn!(command_id = %permit.command_id, %service_id, "no passive business signal is configured for this recovery target");
        return false;
    }
    let dispatcher = Arc::clone(&state.dispatcher);
    let telemetry = Arc::clone(&state.telemetry);
    let healthy_period_ms = state.verification_healthy_period_ms;
    let deadline_ms = state.verification_deadline_ms;
    let maximum_sample_gap_ms = state.verification_max_sample_gap_ms;

    tokio::spawn(async move {
        let baseline = match telemetry.latest_order_create_business_counters().await {
            Ok(Some(counters)) => counters,
            Ok(None) | Err(_) => {
                tracing::warn!(command_id = %permit.command_id, "Orders business metric baseline is unavailable; recovery remains unresolved");
                return;
            }
        };
        let Some(deadline_unix_ms) = acknowledged_at_unix_ms.checked_add(deadline_ms) else {
            return;
        };
        let Ok(mut verifier) = RecoveryVerification::new(
            target_id,
            acknowledged_at_unix_ms,
            deadline_unix_ms,
            healthy_period_ms,
            maximum_sample_gap_ms,
        ) else {
            return;
        };

        let mut previous_counters = baseline;
        let mut business_operational = false;
        let mut last_observation_unix_ms = acknowledged_at_unix_ms;
        let mut poll = tokio::time::interval(Duration::from_secs(1));
        poll.set_missed_tick_behavior(tokio::time::MissedTickBehavior::Skip);

        loop {
            poll.tick().await;
            let Ok(now_unix_ms) = system_unix_time_ms() else {
                break;
            };
            let snapshot = telemetry.latest_snapshot().ok();
            let counters = telemetry
                .latest_order_create_business_counters()
                .await
                .ok()
                .flatten();
            let node = snapshot.as_ref().and_then(|snapshot| {
                snapshot
                    .topology
                    .nodes
                    .iter()
                    .find(|node| node.id == service_id)
            });
            let observed_at = node
                .and_then(|node| node.observed_at_unix_ms)
                .zip(counters.map(|sample| sample.observed_at_unix_ms))
                .map(|(health_at, business_at)| health_at.min(business_at));
            let fresh = observed_at.is_some_and(|observed_at| {
                observed_at > 0
                    && now_unix_ms >= observed_at as u64
                    && now_unix_ms.saturating_sub(observed_at as u64) <= maximum_sample_gap_ms
            });

            let (healthcheck_passed, business_probe_passed) = if fresh {
                let health = node.and_then(|node| match node.state {
                    ObservationState::Up => Some(true),
                    ObservationState::Degraded | ObservationState::Down => Some(false),
                    ObservationState::Unknown => None,
                });
                let business = counters
                    .map(|current| {
                        let reset = current.successes < previous_counters.successes
                            || current.failures < previous_counters.failures;
                        let result = if reset {
                            business_operational = false;
                            None
                        } else if current.failures > previous_counters.failures {
                            business_operational = false;
                            Some(false)
                        } else if current.successes > previous_counters.successes {
                            business_operational = true;
                            Some(true)
                        } else if business_operational {
                            Some(true)
                        } else {
                            None
                        };
                        previous_counters = current;
                        result
                    })
                    .flatten();
                (health, business)
            } else {
                (None, None)
            };

            if let Some(observed_at_unix_ms) =
                observed_at.filter(|observed_at| *observed_at as u64 > last_observation_unix_ms)
            {
                let observed_at_unix_ms = observed_at_unix_ms as u64;
                last_observation_unix_ms = observed_at_unix_ms;
                let observation = RecoveryObservation {
                    target_id,
                    observed_at_unix_ms,
                    healthcheck_passed,
                    business_probe_passed,
                };
                if verifier.observe(observation, now_unix_ms).is_err() {
                    if matches!(
                        verifier.check_at(now_unix_ms),
                        Ok(RecoveryVerificationState::TimedOut)
                    ) {
                        break;
                    }
                    continue;
                }
                if matches!(
                    verifier.check_at(now_unix_ms),
                    Ok(RecoveryVerificationState::TimedOut)
                ) {
                    break;
                }
                match dispatcher
                    .record_verified_recovery(permit, &mut verifier)
                    .await
                {
                    Ok(true) => break,
                    Ok(false) => {}
                    Err(error) => {
                        tracing::warn!(?error, command_id = %permit.command_id, "recovery verification persistence failed");
                        break;
                    }
                }
            } else if matches!(
                verifier.check_at(now_unix_ms),
                Ok(RecoveryVerificationState::TimedOut)
            ) {
                break;
            }
        }
    });
    true
}

fn system_unix_time_ms() -> Result<u64, std::time::SystemTimeError> {
    let millis = SystemTime::now().duration_since(UNIX_EPOCH)?.as_millis();
    Ok(u64::try_from(millis).unwrap_or(u64::MAX))
}

async fn active_incident(
    state: &RecoveryHttpState,
    incident_id: Uuid,
) -> Result<IncidentDetail, ApiError> {
    let incident = state
        .incidents
        .find_by_id(incident_id)
        .await
        .map_err(|_| {
            ApiError::new(
                StatusCode::SERVICE_UNAVAILABLE,
                "INCIDENT_STORE_UNAVAILABLE",
            )
        })?
        .ok_or_else(|| ApiError::new(StatusCode::NOT_FOUND, "INCIDENT_NOT_FOUND"))?;
    if incident.status.is_terminal() {
        return Err(ApiError::new(StatusCode::CONFLICT, "INCIDENT_NOT_ACTIVE"));
    }
    Ok(incident)
}

fn map_approval_error(
    error: crate::features::agents::commands::application::ports::RecoveryApprovalError,
) -> ApiError {
    use crate::features::agents::commands::application::ports::RecoveryApprovalError as E;
    match error {
        E::Unauthorized | E::NotAllowlisted => {
            ApiError::new(StatusCode::FORBIDDEN, "APPROVAL_DENIED")
        }
        E::InvalidRequest => ApiError::new(StatusCode::BAD_REQUEST, "INVALID_APPROVAL"),
        E::NotFound => ApiError::new(StatusCode::NOT_FOUND, "APPROVAL_NOT_FOUND"),
        E::AlreadyConsumed => ApiError::new(StatusCode::CONFLICT, "APPROVAL_ALREADY_CONSUMED"),
        E::Unavailable => ApiError::new(
            StatusCode::SERVICE_UNAVAILABLE,
            "APPROVAL_STORE_UNAVAILABLE",
        ),
    }
}

fn map_dispatch_error(error: DispatchCommandError) -> ApiError {
    use crate::features::agents::commands::application::ports::DispatchStoreError as E;
    match error {
        DispatchCommandError::Duplicate { .. } => {
            ApiError::new(StatusCode::CONFLICT, "COMMAND_ALREADY_ACCEPTED")
        }
        DispatchCommandError::ReconciliationRequired
        | DispatchCommandError::InvalidPermit
        | DispatchCommandError::Store(E::Unavailable) => {
            ApiError::new(StatusCode::SERVICE_UNAVAILABLE, "RECONCILIATION_REQUIRED")
        }
        DispatchCommandError::Store(E::Unauthorized | E::ApprovalRequired) => {
            ApiError::new(StatusCode::FORBIDDEN, "DISPATCH_DENIED")
        }
        DispatchCommandError::Store(E::Policy(_)) => {
            ApiError::new(StatusCode::CONFLICT, "POLICY_REJECTED")
        }
        DispatchCommandError::Store(_) => ApiError::new(StatusCode::CONFLICT, "DISPATCH_REJECTED"),
        DispatchCommandError::Acceptance(_) | DispatchCommandError::Verification(_) => {
            ApiError::new(StatusCode::BAD_REQUEST, "COMMAND_INVALID")
        }
    }
}

fn unix_time_ms() -> Result<u64, ApiError> {
    let millis = SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map_err(|_| ApiError::new(StatusCode::SERVICE_UNAVAILABLE, "CLOCK_UNAVAILABLE"))?
        .as_millis();
    u64::try_from(millis)
        .map_err(|_| ApiError::new(StatusCode::SERVICE_UNAVAILABLE, "CLOCK_OUT_OF_RANGE"))
}

struct ApiError {
    status: StatusCode,
    code: &'static str,
    correlation_id: Uuid,
}

impl ApiError {
    const fn new(status: StatusCode, code: &'static str) -> Self {
        Self {
            status,
            code,
            correlation_id: Uuid::new_v4(),
        }
    }
}

impl IntoResponse for ApiError {
    fn into_response(self) -> Response {
        let correlation_id = self.correlation_id.to_string();
        let mut response = (
            self.status,
            Json(Problem {
                status: self.status.as_u16(),
                code: self.code,
                correlation_id: self.correlation_id,
            }),
        )
            .into_response();
        response.headers_mut().insert(
            header::CONTENT_TYPE,
            HeaderValue::from_static("application/problem+json"),
        );
        if let Ok(value) = HeaderValue::from_bytes(correlation_id.as_bytes()) {
            response.headers_mut().insert("x-correlation-id", value);
        }
        response
    }
}
