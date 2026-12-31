use async_trait::async_trait;
use deadpool_postgres::{Pool, Transaction};
use serde_json::{Value, json};
use sha2::{Digest, Sha256};
use uuid::Uuid;

use crate::features::{
    agents::{
        commands::{
            application::ports::{
                DispatchOutcome, DispatchPermit, DispatchStoreError, ExecutorError,
                ExecutorOutcome, RecoveryDispatchRequest, RecoveryDispatchStore, TargetHealth,
            },
            domain::{RecoveryAction, VerifiedRecovery},
        },
        identity::domain::{IncidentId, TargetId},
    },
    policies::{ActionContext, ActionDecision, HumanApproval, PolicyDenial},
};

#[derive(Clone)]
pub struct PostgresRecoveryDispatchStore {
    pool: Pool,
}

impl PostgresRecoveryDispatchStore {
    pub fn new(pool: Pool) -> Self {
        Self { pool }
    }
}

fn unavailable<E>(_: E) -> DispatchStoreError {
    DispatchStoreError::Unavailable
}

fn checked_ms(value: u64) -> Result<i64, DispatchStoreError> {
    i64::try_from(value).map_err(|_| DispatchStoreError::InvalidContext)
}

async fn prepare(tx: &Transaction<'_>) -> Result<i64, DispatchStoreError> {
    tx.batch_execute("SET LOCAL lock_timeout = '2s'; SET LOCAL statement_timeout = '5s';")
        .await
        .map_err(unavailable)?;
    database_now(tx).await
}

async fn database_now(tx: &Transaction<'_>) -> Result<i64, DispatchStoreError> {
    tx.query_one(
        "SELECT floor(extract(epoch FROM clock_timestamp()) * 1000)::bigint AS now_ms",
        &[],
    )
    .await
    .map_err(unavailable)?
    .try_get("now_ms")
    .map_err(unavailable)
}

async fn lock_target(tx: &Transaction<'_>, target: Uuid) -> Result<(), DispatchStoreError> {
    // Hash collisions only serialize unrelated targets; they cannot weaken exclusion.
    tx.query_one(
        "SELECT pg_advisory_xact_lock(hashtextextended($1::text, 42004))",
        &[&target.to_string()],
    )
    .await
    .map_err(unavailable)?;
    Ok(())
}

async fn audit(
    tx: &Transaction<'_>,
    command: Uuid,
    event: &str,
    now: i64,
    details: Value,
) -> Result<(), DispatchStoreError> {
    // Metadata is constructed from fixed keys/enums, never a request body or error string.
    let inserted = tx
        .execute(
            "INSERT INTO aiops.recovery_audit_events
         (id, command_id, actor_id, actor_role, incident_id, target_id, correlation_id,
          event_type, occurred_at_ms, details)
         SELECT $1, d.command_id, d.actor_id, u.role, d.incident_id, d.target_id,
                d.correlation_id, $3, $4, $5
         FROM aiops.recovery_dispatches d JOIN aiops.aiops_users u ON u.id = d.actor_id
         WHERE d.command_id = $2",
            &[&Uuid::new_v4(), &command, &event, &now, &details],
        )
        .await
        .map_err(unavailable)?;
    if inserted != 1 {
        return Err(DispatchStoreError::Unavailable);
    }
    Ok(())
}

async fn audit_denied_dispatch(
    tx: &Transaction<'_>,
    request: &RecoveryDispatchRequest,
    actor_role: &str,
    now: i64,
    reason: &'static str,
) -> Result<(), DispatchStoreError> {
    let inserted = tx
        .execute(
            "INSERT INTO aiops.recovery_audit_events
             (id, command_id, approval_id, actor_id, actor_role, incident_id, target_id,
              correlation_id, event_type, occurred_at_ms, details)
             VALUES ($1, NULL, NULL, $2, $3, $4, $5, $6, 'DISPATCH_DENIED', $7, $8)",
            &[
                &Uuid::new_v4(),
                &request.actor_id,
                &actor_role,
                &request.command.incident_id.as_uuid(),
                &request.command.target_id.as_uuid(),
                &request.command.correlation_id.as_uuid(),
                &now,
                &json!({
                    "commandId": request.command.command_id,
                    "action": request.command.action as i16,
                    "policyVersion": request.policy.version(),
                    "reason": reason,
                }),
            ],
        )
        .await
        .map_err(unavailable)?;
    if inserted != 1 {
        return Err(DispatchStoreError::Unavailable);
    }
    Ok(())
}

fn policy_denial_code(reason: PolicyDenial) -> &'static str {
    match reason {
        PolicyDenial::PolicyDisabled => "POLICY_DISABLED",
        PolicyDenial::TargetNotAllowlisted => "TARGET_NOT_ALLOWLISTED",
        PolicyDenial::ActionNotAllowlisted => "ACTION_NOT_ALLOWLISTED",
        PolicyDenial::EvidenceUnavailable => "EVIDENCE_UNAVAILABLE",
        PolicyDenial::AuditUnavailable => "AUDIT_UNAVAILABLE",
        PolicyDenial::ModelNotEligible => "MODEL_NOT_ELIGIBLE",
        PolicyDenial::RestartLimitReached => "RESTART_LIMIT_REACHED",
        PolicyDenial::RetryLimitReached => "RETRY_LIMIT_REACHED",
        PolicyDenial::RestartLimitExceedsMaximum => "RESTART_LIMIT_INVALID",
        PolicyDenial::RetryLimitExceedsMaximum => "RETRY_LIMIT_INVALID",
        PolicyDenial::CooldownMustBePositive => "COOLDOWN_INVALID",
        PolicyDenial::CooldownActive => "COOLDOWN_ACTIVE",
        PolicyDenial::InvalidApprovalIdentity => "APPROVAL_INVALID",
        PolicyDenial::InvalidApprovalWindow => "APPROVAL_INVALID",
        PolicyDenial::ApprovalDoesNotMatch => "APPROVAL_MISMATCH",
    }
}

#[async_trait]
impl RecoveryDispatchStore for PostgresRecoveryDispatchStore {
    async fn has_verified_recovery(
        &self,
        permit: DispatchPermit,
    ) -> Result<bool, DispatchStoreError> {
        if permit.command_id.is_nil() || permit.reservation_id.is_nil() {
            return Err(DispatchStoreError::InvalidContext);
        }
        let connection = self.pool.get().await.map_err(unavailable)?;
        let row = connection
            .query_one(
                "SELECT EXISTS (SELECT 1 FROM aiops.recovery_dispatches
             WHERE command_id = $1 AND reservation_id = $2 AND action = 3
               AND state = 'RECOVERY_VERIFIED' AND acknowledged_at_ms IS NOT NULL
               AND verification_evidence IS NOT NULL) AS verified",
                &[&permit.command_id, &permit.reservation_id],
            )
            .await
            .map_err(unavailable)?;
        row.try_get("verified").map_err(unavailable)
    }

    async fn complete_verified_recovery(
        &self,
        permit: DispatchPermit,
        evidence: VerifiedRecovery,
    ) -> Result<(), DispatchStoreError> {
        if permit.command_id.is_nil() || permit.reservation_id.is_nil() {
            return Err(DispatchStoreError::InvalidContext);
        }
        let evidence_json =
            serde_json::to_value(&evidence).map_err(|_| DispatchStoreError::InvalidContext)?;
        let mut connection = self.pool.get().await.map_err(unavailable)?;
        let tx = connection.transaction().await.map_err(unavailable)?;
        prepare(&tx).await?;
        let target: Uuid = tx.query_opt(
            "SELECT target_id FROM aiops.recovery_dispatches WHERE command_id = $1 AND reservation_id = $2",
            &[&permit.command_id, &permit.reservation_id],
        ).await.map_err(unavailable)?.ok_or(DispatchStoreError::InvalidContext)?
            .try_get("target_id").map_err(unavailable)?;
        lock_target(&tx, target).await?;
        let row = tx
            .query_opt(
                "SELECT action, state, acknowledged_at_ms FROM aiops.recovery_dispatches
             WHERE command_id = $1 AND reservation_id = $2 FOR UPDATE",
                &[&permit.command_id, &permit.reservation_id],
            )
            .await
            .map_err(unavailable)?
            .ok_or(DispatchStoreError::InvalidContext)?;
        let now = database_now(&tx).await?;
        let acknowledged: Option<i64> = row.try_get("acknowledged_at_ms").map_err(unavailable)?;
        if row.try_get::<_, i16>("action").map_err(unavailable)? != 3
            || row.try_get::<_, String>("state").map_err(unavailable)? != "RESTART_ACKNOWLEDGED"
            || evidence.target_id().as_uuid() != target
            || acknowledged != Some(checked_ms(evidence.started_at_unix_ms())?)
            || !evidence
                .is_fresh_at(u64::try_from(now).map_err(|_| DispatchStoreError::InvalidContext)?)
        {
            return Err(DispatchStoreError::InvalidContext);
        }
        let changed = tx
            .execute(
                "UPDATE aiops.recovery_dispatches
             SET state = 'RECOVERY_VERIFIED', changed_at_ms = $3, verification_evidence = $4
             WHERE command_id = $1 AND reservation_id = $2 AND state = 'RESTART_ACKNOWLEDGED'",
                &[
                    &permit.command_id,
                    &permit.reservation_id,
                    &now,
                    &evidence_json,
                ],
            )
            .await
            .map_err(unavailable)?;
        if changed != 1 {
            return Err(DispatchStoreError::InvalidContext);
        }
        audit(
            &tx,
            permit.command_id,
            "RECOVERY_VERIFIED",
            now,
            json!({
                "outcome": "RECOVERY_VERIFIED",
                "verificationStartedAtMs": evidence.started_at_unix_ms(),
                "recoveredAtMs": evidence.recovered_at_unix_ms(),
            }),
        )
        .await?;
        let commit_now = database_now(&tx).await?;
        if !evidence
            .is_fresh_at(u64::try_from(commit_now).map_err(|_| DispatchStoreError::InvalidContext)?)
        {
            return Err(DispatchStoreError::InvalidContext);
        }
        // Reservation release, evidence and audit commit together. Incident
        // closure remains the monitor's independent responsibility.
        tx.commit().await.map_err(unavailable)?;
        Ok(())
    }

    async fn reserve(
        &self,
        request: RecoveryDispatchRequest,
    ) -> Result<DispatchPermit, DispatchStoreError> {
        let command = &request.command;
        let issued = checked_ms(command.issued_at_unix_ms)?;
        let expires = checked_ms(command.expires_at_unix_ms)?;
        let policy_version = i64::try_from(request.policy.version())
            .map_err(|_| DispatchStoreError::InvalidContext)?;
        if command.command_id.is_nil()
            || command.agent_id.is_nil()
            || command.target_id.is_nil()
            || command.incident_id.is_nil()
            || command.correlation_id.is_nil()
            || request.actor_id.is_nil()
            || command.protocol_version != 1
            || command.policy_version != request.policy.version()
            || issued >= expires
            || request.now_unix_ms < command.issued_at_unix_ms
            || request.now_unix_ms >= command.expires_at_unix_ms
        {
            return Err(DispatchStoreError::InvalidContext);
        }
        let canonical = command
            .canonical_signing_bytes()
            .map_err(|_| DispatchStoreError::InvalidContext)?;
        let digest = Sha256::digest(&canonical).to_vec();
        let target = command.target_id.as_uuid();
        let incident = command.incident_id.as_uuid();
        let correlation = command.correlation_id.as_uuid();
        let action = command.action as i16;
        let mut connection = self.pool.get().await.map_err(unavailable)?;
        let tx = connection.transaction().await.map_err(unavailable)?;
        let now = prepare(&tx).await?;
        lock_target(&tx, target).await?;
        if now < issued || now >= expires {
            return Err(DispatchStoreError::InvalidContext);
        }
        let actor = tx.query_opt(
            "SELECT id, role FROM aiops.aiops_users WHERE id = $1 AND active AND role IN ('ADMIN','DESARROLLADOR','OPERADOR') FOR SHARE",
            &[&request.actor_id],
        ).await.map_err(unavailable)?;
        let Some(actor) = actor else {
            return Err(DispatchStoreError::Unauthorized);
        };
        let actor_role: String = actor.try_get("role").map_err(unavailable)?;
        let current_incident = tx
            .query_opt(
                "SELECT id FROM aiops.ops_incidents WHERE id = $1 AND correlation_id = $2
             AND status NOT IN ('RESUELTO','FALLIDO') FOR SHARE",
                &[&incident, &correlation],
            )
            .await
            .map_err(unavailable)?;
        if current_incident.is_none() {
            return Err(DispatchStoreError::InvalidContext);
        }
        if tx
            .query_opt(
                "SELECT command_id FROM aiops.recovery_dispatches WHERE command_id = $1",
                &[&command.command_id],
            )
            .await
            .map_err(unavailable)?
            .is_some()
        {
            return Err(DispatchStoreError::DuplicateCommand);
        }
        if tx.query_opt("SELECT command_id FROM aiops.recovery_dispatches WHERE target_id = $1 AND state IN ('RESERVED','RESTART_ACKNOWLEDGED','OUTCOME_UNKNOWN')", &[&target])
            .await.map_err(unavailable)?.is_some()
        { return Err(DispatchStoreError::TargetBusy); }
        let counts = tx
            .query_one(
                "SELECT count(*) FILTER (WHERE incident_id = $2)::bigint AS restarts,
                    max(reserved_at_ms) AS last_restart
             FROM aiops.recovery_dispatches WHERE target_id = $1 AND action = 3
             AND state <> 'REJECTED_BEFORE_DISPATCH'",
                &[&target, &incident],
            )
            .await
            .map_err(unavailable)?;
        let count: i64 = counts.try_get("restarts").map_err(unavailable)?;
        let last: Option<i64> = counts.try_get("last_restart").map_err(unavailable)?;
        let mut approval = None;
        let mut approval_window = None;
        if let Some(id) = request.approval_id {
            if id.is_nil() {
                return Err(DispatchStoreError::ApprovalRequired);
            }
            let row = tx.query_opt(
                "SELECT a.approver_id, a.target_id, a.incident_id, a.action, a.issued_at_ms, a.expires_at_ms
                 FROM aiops.recovery_approvals a JOIN aiops.aiops_users u ON u.id = a.approver_id
                 WHERE a.id = $1 AND a.revoked_at_ms IS NULL AND a.consumed_command_id IS NULL
                   AND a.issued_at_ms <= $2 AND a.expires_at_ms > $2 AND u.active AND u.role IN ('ADMIN', 'DESARROLLADOR')
                 FOR UPDATE OF a FOR SHARE OF u", &[&id, &now],
            ).await.map_err(unavailable)?.ok_or(DispatchStoreError::ApprovalRequired)?;
            let approval_action: i16 = row.try_get("action").map_err(unavailable)?;
            approval_window = Some((
                row.try_get::<_, i64>("issued_at_ms").map_err(unavailable)?,
                row.try_get::<_, i64>("expires_at_ms")
                    .map_err(unavailable)?,
            ));
            approval = Some(HumanApproval::new(
                id,
                row.try_get("approver_id").map_err(unavailable)?,
                TargetId::from_uuid(row.try_get("target_id").map_err(unavailable)?),
                IncidentId::from_uuid(row.try_get("incident_id").map_err(unavailable)?),
                RecoveryAction::try_from(i32::from(approval_action))
                    .map_err(|_| DispatchStoreError::InvalidContext)?,
                u64::try_from(row.try_get::<_, i64>("issued_at_ms").map_err(unavailable)?)
                    .map_err(|_| DispatchStoreError::InvalidContext)?,
                u64::try_from(
                    row.try_get::<_, i64>("expires_at_ms")
                        .map_err(unavailable)?,
                )
                .map_err(|_| DispatchStoreError::InvalidContext)?,
            )?);
            // Bind even optional approval records to this exact operation.
            if row.try_get::<_, Uuid>("target_id").map_err(unavailable)? != target
                || row.try_get::<_, Uuid>("incident_id").map_err(unavailable)? != incident
                || approval_action != action
            {
                return Err(DispatchStoreError::ApprovalRequired);
            }
        }
        // Locks can wait. TTL, approval and cooldown use the database clock
        // after all policy-related row locks have been acquired.
        let now = database_now(&tx).await?;
        if now < issued || now >= expires {
            return Err(DispatchStoreError::InvalidContext);
        }
        if approval_window.is_some_and(|(start, end)| now < start || now >= end) {
            return Err(DispatchStoreError::ApprovalRequired);
        }
        let context = ActionContext {
            target_id: command.target_id,
            incident_id: command.incident_id,
            action: command.action,
            restarts_for_incident: u8::try_from(count).unwrap_or(u8::MAX),
            retries_for_action: 0,
            is_retry: false,
            last_restart_at_unix_ms: last
                .map(u64::try_from)
                .transpose()
                .map_err(|_| DispatchStoreError::InvalidContext)?,
            evidence_available: request.evidence_available,
            audit_available: true,
            model_required: request.model_required,
            model_eligible: request.model_eligible,
            now_unix_ms: u64::try_from(now).map_err(|_| DispatchStoreError::InvalidContext)?,
        };
        match request.policy.decide(&context, approval.as_ref()) {
            ActionDecision::Denied(reason) => {
                audit_denied_dispatch(&tx, &request, &actor_role, now, policy_denial_code(reason))
                    .await?;
                tx.commit().await.map_err(unavailable)?;
                return Err(reason.into());
            }
            ActionDecision::RequiresHumanApproval => {
                audit_denied_dispatch(&tx, &request, &actor_role, now, "HUMAN_APPROVAL_REQUIRED")
                    .await?;
                tx.commit().await.map_err(unavailable)?;
                return Err(DispatchStoreError::ApprovalRequired);
            }
            ActionDecision::PermittedForOrchestration => {}
        }
        let permit = DispatchPermit {
            command_id: command.command_id,
            reservation_id: Uuid::new_v4(),
        };
        tx.execute(
            "INSERT INTO aiops.recovery_dispatches
             (command_id,reservation_id,target_id,incident_id,correlation_id,actor_id,approval_id,action,
              policy_version,command_sha256,issued_at_ms,expires_at_ms,reserved_at_ms,changed_at_ms,state)
             VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$13,'RESERVED')",
            &[&permit.command_id,&permit.reservation_id,&target,&incident,&correlation,&request.actor_id,
              &request.approval_id,&action,&policy_version,&digest,&issued,&expires,&now],
        ).await.map_err(|error| {
            if error.as_db_error().is_some_and(|db| db.code().code() == "23505") {
                DispatchStoreError::DuplicateCommand
            } else { DispatchStoreError::Unavailable }
        })?;
        if let Some(id) = request.approval_id {
            let changed = tx.execute("UPDATE aiops.recovery_approvals SET consumed_command_id = $2 WHERE id = $1 AND consumed_command_id IS NULL AND revoked_at_ms IS NULL", &[&id,&permit.command_id])
                .await.map_err(unavailable)?;
            if changed != 1 {
                return Err(DispatchStoreError::ApprovalRequired);
            }
        }
        audit(
            &tx,
            permit.command_id,
            "DISPATCH_RESERVED",
            now,
            json!({"action": action, "policyVersion": policy_version, "decision": "RESERVED"}),
        )
        .await?;
        // Audit/FK writes can also wait: do not commit a permission that expired
        // while persisting it. No executor call occurs inside this transaction.
        let commit_now = database_now(&tx).await?;
        if commit_now >= expires {
            return Err(DispatchStoreError::InvalidContext);
        }
        if approval_window.is_some_and(|(_, end)| commit_now >= end) {
            return Err(DispatchStoreError::ApprovalRequired);
        }
        tx.commit().await.map_err(unavailable)?;
        Ok(permit)
    }

    async fn record_outcome(
        &self,
        permit: DispatchPermit,
        outcome: DispatchOutcome,
        now_unix_ms: u64,
    ) -> Result<DispatchOutcome, DispatchStoreError> {
        if permit.command_id.is_nil() || permit.reservation_id.is_nil() {
            return Err(DispatchStoreError::InvalidContext);
        }
        let reported_now = checked_ms(now_unix_ms)?;
        let mut connection = self.pool.get().await.map_err(unavailable)?;
        let tx = connection.transaction().await.map_err(unavailable)?;
        prepare(&tx).await?;
        let target: Uuid = tx.query_opt(
            "SELECT target_id FROM aiops.recovery_dispatches WHERE command_id = $1 AND reservation_id = $2",
            &[&permit.command_id, &permit.reservation_id],
        ).await.map_err(unavailable)?.ok_or(DispatchStoreError::InvalidContext)?
            .try_get("target_id").map_err(unavailable)?;
        lock_target(&tx, target).await?;
        let row = tx.query_opt("SELECT target_id,action,issued_at_ms,reserved_at_ms,state FROM aiops.recovery_dispatches WHERE command_id = $1 AND reservation_id = $2 FOR UPDATE", &[&permit.command_id,&permit.reservation_id])
            .await.map_err(unavailable)?.ok_or(DispatchStoreError::InvalidContext)?;
        let now = database_now(&tx).await?;
        let state: String = row.try_get("state").map_err(unavailable)?;
        if state != "RESERVED" {
            return Err(DispatchStoreError::InvalidContext);
        }
        let target: Uuid = row.try_get("target_id").map_err(unavailable)?;
        let action: i16 = row.try_get("action").map_err(unavailable)?;
        let reserved: i64 = row.try_get("reserved_at_ms").map_err(unavailable)?;
        let issued: i64 = row.try_get("issued_at_ms").map_err(unavailable)?;
        if now < reserved || reported_now < reserved {
            return Err(DispatchStoreError::InvalidContext);
        }
        let mut recorded_outcome = outcome;
        let (next, details) = match outcome {
            DispatchOutcome::Rejected(
                ExecutorError::OutcomeUnknown | ExecutorError::InvalidResponse,
            ) => ("OUTCOME_UNKNOWN", json!({"outcome": "UNKNOWN"})),
            DispatchOutcome::Rejected(_) => (
                "REJECTED_BEFORE_DISPATCH",
                json!({"outcome": "REJECTED_BEFORE_DISPATCH"}),
            ),
            DispatchOutcome::Observed(observation) => {
                let timestamp = checked_ms(observation.observed_at_unix_ms).ok();
                let valid_time = timestamp.is_some_and(|value| {
                    value >= issued && value >= reserved && value <= now && value <= reported_now
                });
                let matching_action = matches!(
                    (action, observation.outcome),
                    (1, ExecutorOutcome::Inspected(_))
                        | (2, ExecutorOutcome::HealthChecked(_))
                        | (3, ExecutorOutcome::RestartAcknowledged)
                );
                if observation.command_id != permit.command_id
                    || observation.target_id.as_uuid() != target
                    || !valid_time
                    || !matching_action
                {
                    recorded_outcome = DispatchOutcome::Rejected(ExecutorError::InvalidResponse);
                    ("OUTCOME_UNKNOWN", json!({"outcome": "INVALID_RESPONSE"}))
                } else {
                    match observation.outcome {
                        ExecutorOutcome::Inspected(state) => (
                            "INSPECTED",
                            json!({"outcome": "INSPECTED", "running": state.running}),
                        ),
                        ExecutorOutcome::HealthChecked(health) => (
                            "HEALTH_CHECKED",
                            json!({"outcome": "HEALTH_CHECKED", "health": match health {TargetHealth::Healthy=>"HEALTHY",TargetHealth::Unhealthy=>"UNHEALTHY",TargetHealth::Unknown=>"UNKNOWN"}}),
                        ),
                        ExecutorOutcome::RestartAcknowledged => (
                            "RESTART_ACKNOWLEDGED",
                            json!({"outcome": "RESTART_ACKNOWLEDGED"}),
                        ),
                    }
                }
            }
        };
        let acknowledged_at = match recorded_outcome {
            DispatchOutcome::Observed(observation) if next == "RESTART_ACKNOWLEDGED" => {
                Some(checked_ms(observation.observed_at_unix_ms)?)
            }
            _ => None,
        };
        tx.execute("UPDATE aiops.recovery_dispatches SET state = $3, changed_at_ms = $4, acknowledged_at_ms = $5 WHERE command_id = $1 AND reservation_id = $2 AND state = 'RESERVED'", &[&permit.command_id,&permit.reservation_id,&next,&now,&acknowledged_at])
            .await.map_err(unavailable)?;
        audit(&tx, permit.command_id, "DISPATCH_OUTCOME", now, details).await?;
        tx.commit().await.map_err(unavailable)?;
        Ok(recorded_outcome)
    }

    async fn record_retry(
        &self,
        permit: DispatchPermit,
        retry_number: u8,
        delay_ms: u64,
        now_unix_ms: u64,
    ) -> Result<(), DispatchStoreError> {
        if permit.command_id.is_nil()
            || permit.reservation_id.is_nil()
            || retry_number == 0
            || retry_number > 3
        {
            return Err(DispatchStoreError::InvalidContext);
        }
        let retry_number = i16::from(retry_number);
        let delay_ms = checked_ms(delay_ms)?;
        let reported_now = checked_ms(now_unix_ms)?;
        let mut connection = self.pool.get().await.map_err(unavailable)?;
        let tx = connection.transaction().await.map_err(unavailable)?;
        let now = prepare(&tx).await?;
        let row = tx
            .query_opt(
                "SELECT retry_count, reserved_at_ms FROM aiops.recovery_dispatches
                 WHERE command_id = $1 AND reservation_id = $2 AND state = 'RESERVED'
                 FOR UPDATE",
                &[&permit.command_id, &permit.reservation_id],
            )
            .await
            .map_err(unavailable)?
            .ok_or(DispatchStoreError::InvalidContext)?;
        let retry_count: i16 = row.try_get("retry_count").map_err(unavailable)?;
        let reserved_at: i64 = row.try_get("reserved_at_ms").map_err(unavailable)?;
        if now < reserved_at || reported_now < reserved_at || retry_number != retry_count + 1 {
            return Err(DispatchStoreError::InvalidContext);
        }
        let changed = tx
            .execute(
                "UPDATE aiops.recovery_dispatches SET retry_count = $3, changed_at_ms = $4
                 WHERE command_id = $1 AND reservation_id = $2 AND state = 'RESERVED'
                   AND retry_count = $5",
                &[
                    &permit.command_id,
                    &permit.reservation_id,
                    &retry_number,
                    &now,
                    &retry_count,
                ],
            )
            .await
            .map_err(unavailable)?;
        if changed != 1 {
            return Err(DispatchStoreError::InvalidContext);
        }
        audit(
            &tx,
            permit.command_id,
            "DISPATCH_RETRY_SCHEDULED",
            now,
            json!({"retryNumber": retry_number, "delayMs": delay_ms}),
        )
        .await?;
        let commit_now = database_now(&tx).await?;
        if commit_now < now {
            return Err(DispatchStoreError::InvalidContext);
        }
        tx.commit().await.map_err(unavailable)?;
        Ok(())
    }
}
