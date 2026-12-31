#![forbid(unsafe_code)]

use std::{
    collections::{BTreeMap, BTreeSet},
    num::NonZeroU64,
    sync::{Arc, Mutex},
    time::Duration,
};

use aiops_platform::features::{
    agents::{
        commands::{
            application::{
                ports::{
                    GrantRecoveryApproval, RecoveryApprovalError, RecoveryApprovalRecord,
                    RecoveryApprovalStore,
                },
                services::{RecoveryApprovalScope, RecoveryApprovalService},
            },
            domain::{LocalPolicy, RecoveryAction},
        },
        identity::domain::{CorrelationId, IncidentId, TargetId},
    },
    auth::domain::{AioPsRole, AuthenticatedUser},
    incidents::domain::{
        ApprovalActionLinks, ChatNotificationChannel, IncidentSeverity, InteractiveChatNotifier,
        InteractiveNotificationPayload,
    },
    intelligence::llm_diagnosis::{
        ContainerLogProvider, IncidentMetricsWindow, LlmDiagnosisAdapter, LlmDiagnosisConfig,
        ProposedActionDecision,
    },
    policies::domain::{PolicyLimits, RecoveryPolicy},
};
use async_trait::async_trait;
use axum::{Json, Router, extract::State, http::StatusCode, routing::post};
use serde_json::{Value, json};
use tokio::net::TcpListener;
use uuid::Uuid;

struct StaticLogProvider(Vec<String>);

#[async_trait]
impl ContainerLogProvider for StaticLogProvider {
    async fn tail_logs(&self, _container_name: &str, max_lines: usize) -> Vec<String> {
        self.0.iter().take(max_lines).cloned().collect()
    }
}

#[derive(Default)]
struct AuditedMemoryApprovalStore {
    audit_log: Mutex<Vec<String>>,
    records: Mutex<BTreeMap<Uuid, RecoveryApprovalRecord>>,
}

#[async_trait]
impl RecoveryApprovalStore for AuditedMemoryApprovalStore {
    async fn grant(
        &self,
        request: GrantRecoveryApproval,
    ) -> Result<RecoveryApprovalRecord, RecoveryApprovalError> {
        let approval_id = Uuid::new_v4();
        let record = RecoveryApprovalRecord {
            approval_id,
            approver_id: request.actor_id,
            target_id: request.target_id,
            incident_id: request.incident_id,
            correlation_id: request.correlation_id,
            action: request.action,
            issued_at_unix_ms: 1_700_000_000_000,
            expires_at_unix_ms: 1_700_000_000_000 + request.valid_for_ms.get(),
        };
        self.records
            .lock()
            .unwrap()
            .insert(approval_id, record.clone());
        self.audit_log.lock().unwrap().push(format!(
            "GRANT:{}:{}:{:?}",
            request.actor_id, request.incident_id, request.action
        ));
        Ok(record)
    }

    async fn revoke(&self, approval_id: Uuid, actor_id: Uuid) -> Result<(), RecoveryApprovalError> {
        let mut guard = self.records.lock().unwrap();
        if guard.remove(&approval_id).is_none() {
            return Err(RecoveryApprovalError::NotFound);
        }
        self.audit_log
            .lock()
            .unwrap()
            .push(format!("REVOKE:{actor_id}:{approval_id}"));
        Ok(())
    }
}

type MockState = (Arc<Value>, Arc<Mutex<Vec<Value>>>);

async fn start_mock_server(llm_reply_json: Value) -> (String, Arc<Mutex<Vec<Value>>>) {
    let captured_webhooks: Arc<Mutex<Vec<Value>>> = Arc::new(Mutex::new(Vec::new()));
    let reply = Arc::new(llm_reply_json);
    let state: MockState = (reply, captured_webhooks.clone());

    let app = Router::new()
        .route(
            "/v1/chat/completions",
            post(
                |State((reply, _)): State<MockState>, Json(_body): Json<Value>| async move {
                    (
                        StatusCode::OK,
                        Json(json!({
                            "choices": [{
                                "message": {
                                    "content": reply.to_string()
                                }
                            }]
                        })),
                    )
                },
            ),
        )
        .route(
            "/chat-webhook",
            post(
                |State((_, webhooks)): State<MockState>, Json(body): Json<Value>| async move {
                    webhooks.lock().unwrap().push(body);
                    StatusCode::OK
                },
            ),
        )
        .with_state(state);

    let listener = TcpListener::bind("127.0.0.1:0").await.unwrap();
    let addr = listener.local_addr().unwrap();
    tokio::spawn(async move {
        let _ = axum::serve(listener, app).await;
    });
    (format!("http://{addr}"), captured_webhooks)
}

fn sample_metrics() -> IncidentMetricsWindow {
    IncidentMetricsWindow {
        service_id: "billing-api".to_owned(),
        container_name: "billing-api-1".to_owned(),
        requests_per_second: Some(42.5),
        http5xx_rate: Some(0.18),
        http_p95_milliseconds: Some(1240.0),
        cpu_usage_ratio: Some(0.91),
        memory_usage_ratio: Some(0.84),
    }
}

#[tokio::test]
async fn llm_diagnosis_proposes_allowlisted_action_and_notifies_chat_with_approval_audit() {
    let target_id = TargetId::from_uuid(Uuid::new_v4());
    let incident_id = IncidentId::from_uuid(Uuid::new_v4());
    let correlation_id = CorrelationId::from_uuid(Uuid::new_v4());

    let (base_url, captured_webhooks) = start_mock_server(json!({
        "rootCauseSummary": "Connection pool exhaustion triggered 18% HTTP 5xx and 1.24s p95 latency.",
        "evidence": [
            "HTTP 5xx rate reached 0.18",
            "Container log: HikariPool-1 - Connection is not available, request timed out after 3000ms"
        ],
        "proposedAction": "restart_approved_container"
    }))
    .await;

    let mut allowed = BTreeMap::new();
    allowed.insert(
        target_id,
        BTreeSet::from([RecoveryAction::RestartApprovedContainer]),
    );
    let policy = RecoveryPolicy::configured(
        1,
        true,
        allowed,
        BTreeSet::from([RecoveryAction::RestartApprovedContainer]),
        PolicyLimits::default(),
    );

    let adapter = LlmDiagnosisAdapter::new(LlmDiagnosisConfig {
        enabled: true,
        base_url: base_url.clone(),
        model: "mock-sre-model".to_owned(),
        api_key: Some("test-key".to_owned()),
        log_tail_lines: 20,
        timeout: Duration::from_secs(5),
    })
    .unwrap();

    let logs = StaticLogProvider(vec![
        "WARN HikariPool-1 - Connection is not available, request timed out after 3000ms"
            .to_owned(),
        "ERROR HTTP 500 on /api/v1/billing".to_owned(),
    ]);

    let proposal = adapter
        .diagnose_incident(target_id, &sample_metrics(), &policy, &logs)
        .await
        .expect("LLM diagnosis should succeed");

    assert_eq!(
        proposal.proposed_action,
        Some(RecoveryAction::RestartApprovedContainer)
    );
    assert_eq!(proposal.log_lines_analyzed, 2);
    assert!(matches!(
        proposal.decision,
        ProposedActionDecision::AllowedPendingApproval {
            requires_human_approval: true,
            ..
        }
    ));

    // Send interactive chat notification with approve/reject links
    let notifier = InteractiveChatNotifier::new(vec![ChatNotificationChannel::Webhook {
        url: format!("{base_url}/chat-webhook"),
        bearer_token: Some("webhook-secret".to_owned()),
    }]);
    let links = ApprovalActionLinks::for_incident(
        "https://healops.internal",
        incident_id.as_uuid(),
        target_id.as_uuid(),
    );
    let payload = InteractiveNotificationPayload {
        incident_id: incident_id.as_uuid(),
        target_id: target_id.as_uuid(),
        service_id: "billing-api".to_owned(),
        severity: IncidentSeverity::Critical,
        title: "Billing API 5xx spike".to_owned(),
        root_cause_summary: proposal.root_cause_summary.clone(),
        evidence: proposal.evidence.clone(),
        proposed_action: Some("restart_approved_container".to_owned()),
        links,
    };

    let delivered = notifier
        .send_approval_request(&payload)
        .await
        .expect("chat webhook should deliver");
    assert_eq!(delivered, 1);
    assert_eq!(captured_webhooks.lock().unwrap().len(), 1);

    // Exercise human-in-the-loop approval & rejection with audit in RecoveryApprovalService
    let store = Arc::new(AuditedMemoryApprovalStore::default());
    let approval_service = RecoveryApprovalService::new(store.clone());
    let admin = AuthenticatedUser {
        id: Uuid::new_v4(),
        username: "sre-admin".to_owned(),
        role: AioPsRole::Admin,
        module_permissions: None,
    };
    let local_policy = LocalPolicy::from_allowlist(
        1,
        [0u8; 32],
        BTreeMap::from([(
            target_id,
            BTreeSet::from([RecoveryAction::RestartApprovedContainer]),
        )]),
    );

    let grant = approval_service
        .grant(
            &admin,
            RecoveryApprovalScope {
                target_id,
                incident_id,
                correlation_id,
                action: RecoveryAction::RestartApprovedContainer,
                valid_for_ms: NonZeroU64::new(60_000).unwrap(),
            },
            &local_policy,
        )
        .await
        .expect("admin should be able to grant allowlisted action");

    approval_service
        .revoke(&admin, grant.approval_id)
        .await
        .expect("admin should be able to revoke/reject approval");

    let audit = store.audit_log.lock().unwrap().clone();
    assert_eq!(audit.len(), 2);
    assert!(audit[0].starts_with("GRANT:"));
    assert!(audit[1].starts_with("REVOKE:"));
}

#[tokio::test]
async fn rejects_llm_proposed_action_outside_recovery_policy_allowlist() {
    let target_id = TargetId::from_uuid(Uuid::new_v4());
    let unlisted_target = TargetId::from_uuid(Uuid::new_v4());
    let incident_id = IncidentId::from_uuid(Uuid::new_v4());
    let correlation_id = CorrelationId::from_uuid(Uuid::new_v4());

    // Case 1: LLM proposes unsupported dangerous action ("drop_database")
    let (base_url, _) = start_mock_server(json!({
        "rootCauseSummary": "Database lock contention",
        "evidence": ["deadlock detected"],
        "proposedAction": "drop_database"
    }))
    .await;

    let mut allowed = BTreeMap::new();
    allowed.insert(target_id, BTreeSet::from([RecoveryAction::Inspect]));
    let policy = RecoveryPolicy::configured(
        1,
        true,
        allowed,
        BTreeSet::from([RecoveryAction::RestartApprovedContainer]),
        PolicyLimits::default(),
    );

    let adapter = LlmDiagnosisAdapter::new(LlmDiagnosisConfig {
        enabled: true,
        base_url,
        model: "mock-sre-model".to_owned(),
        api_key: None,
        log_tail_lines: 10,
        timeout: Duration::from_secs(5),
    })
    .unwrap();

    let proposal = adapter
        .diagnose_incident(
            target_id,
            &sample_metrics(),
            &policy,
            &StaticLogProvider(vec![]),
        )
        .await
        .unwrap();

    assert_eq!(proposal.proposed_action, None);
    assert!(matches!(
        proposal.decision,
        ProposedActionDecision::RejectedOutsideAllowlist { .. }
    ));

    // Case 2: RecoveryApprovalService also refuses grant for a target/action outside LocalPolicy
    let store = Arc::new(AuditedMemoryApprovalStore::default());
    let approval_service = RecoveryApprovalService::new(store.clone());
    let admin = AuthenticatedUser {
        id: Uuid::new_v4(),
        username: "sre-admin".to_owned(),
        role: AioPsRole::Admin,
        module_permissions: None,
    };
    let local_policy = LocalPolicy::from_allowlist(
        1,
        [0u8; 32],
        BTreeMap::from([(target_id, BTreeSet::from([RecoveryAction::Inspect]))]),
    );

    let err = approval_service
        .grant(
            &admin,
            RecoveryApprovalScope {
                target_id: unlisted_target,
                incident_id,
                correlation_id,
                action: RecoveryAction::RestartApprovedContainer,
                valid_for_ms: NonZeroU64::new(60_000).unwrap(),
            },
            &local_policy,
        )
        .await
        .unwrap_err();

    assert!(matches!(err, RecoveryApprovalError::NotAllowlisted));
    assert!(store.audit_log.lock().unwrap().is_empty());
}
