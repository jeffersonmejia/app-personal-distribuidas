use std::num::NonZeroU64;

use async_trait::async_trait;
use deadpool_postgres::{Pool, Transaction};
use serde_json::{Value, json};
use uuid::Uuid;

use crate::features::agents::commands::application::ports::{
    GrantRecoveryApproval, RecoveryApprovalError, RecoveryApprovalRecord, RecoveryApprovalStore,
};

#[derive(Clone)]
pub struct PostgresRecoveryApprovalStore {
    pool: Pool,
    maximum_lifetime_ms: NonZeroU64,
}

impl PostgresRecoveryApprovalStore {
    pub fn new(pool: Pool, maximum_lifetime_ms: NonZeroU64) -> Self {
        Self {
            pool,
            maximum_lifetime_ms,
        }
    }
}

fn unavailable<E>(_: E) -> RecoveryApprovalError {
    RecoveryApprovalError::Unavailable
}

async fn database_now(tx: &Transaction<'_>) -> Result<i64, RecoveryApprovalError> {
    tx.query_one(
        "SELECT floor(extract(epoch FROM clock_timestamp()) * 1000)::bigint AS now_ms",
        &[],
    )
    .await
    .map_err(unavailable)?
    .try_get("now_ms")
    .map_err(unavailable)
}

async fn require_admin(tx: &Transaction<'_>, actor: Uuid) -> Result<(), RecoveryApprovalError> {
    tx.batch_execute("SET LOCAL lock_timeout = '2s'; SET LOCAL statement_timeout = '5s';")
        .await
        .map_err(unavailable)?;
    if tx.query_opt(
        "SELECT id FROM aiops.aiops_users WHERE id = $1 AND active AND role IN ('ADMIN', 'DESARROLLADOR') FOR SHARE",
        &[&actor],
    ).await.map_err(unavailable)?.is_none() {
        return Err(RecoveryApprovalError::Unauthorized);
    }
    Ok(())
}

async fn audit_approval(
    tx: &Transaction<'_>,
    approval: Uuid,
    actor: Uuid,
    event_type: &str,
    now: i64,
    details: Value,
) -> Result<(), RecoveryApprovalError> {
    // Only caller-constructed, fixed metadata enters the audit document.
    let inserted = tx.execute(
        "INSERT INTO aiops.recovery_audit_events
         (id,approval_id,actor_id,actor_role,incident_id,target_id,correlation_id,event_type,occurred_at_ms,details)
         SELECT $1,a.id,$3,'ADMIN',a.incident_id,a.target_id,i.correlation_id,$4,$5,$6
         FROM aiops.recovery_approvals a JOIN aiops.ops_incidents i ON i.id = a.incident_id
         WHERE a.id = $2",
        &[&Uuid::new_v4(),&approval,&actor,&event_type,&now,&details],
    ).await.map_err(unavailable)?;
    if inserted != 1 {
        return Err(RecoveryApprovalError::Unavailable);
    }
    Ok(())
}

#[async_trait]
impl RecoveryApprovalStore for PostgresRecoveryApprovalStore {
    async fn grant(
        &self,
        request: GrantRecoveryApproval,
    ) -> Result<RecoveryApprovalRecord, RecoveryApprovalError> {
        if request.actor_id.is_nil()
            || request.target_id.is_nil()
            || request.incident_id.is_nil()
            || request.correlation_id.is_nil()
            || request.valid_for_ms > self.maximum_lifetime_ms
        {
            return Err(RecoveryApprovalError::InvalidRequest);
        }
        let lifetime = i64::try_from(request.valid_for_ms.get())
            .map_err(|_| RecoveryApprovalError::InvalidRequest)?;
        let target = request.target_id.as_uuid();
        let incident = request.incident_id.as_uuid();
        let correlation = request.correlation_id.as_uuid();
        let action = request.action as i16;
        let mut connection = self.pool.get().await.map_err(unavailable)?;
        let tx = connection.transaction().await.map_err(unavailable)?;
        require_admin(&tx, request.actor_id).await?;
        if tx
            .query_opt(
                "SELECT id FROM aiops.ops_incidents WHERE id = $1 AND correlation_id = $2
             AND status NOT IN ('RESUELTO','FALLIDO') FOR SHARE",
                &[&incident, &correlation],
            )
            .await
            .map_err(unavailable)?
            .is_none()
        {
            return Err(RecoveryApprovalError::InvalidRequest);
        }
        // Read wall-clock time only after authorization and incident locks.
        let issued = database_now(&tx).await?;
        let expires = issued
            .checked_add(lifetime)
            .filter(|_| issued >= 0)
            .ok_or(RecoveryApprovalError::InvalidRequest)?;
        let approval = Uuid::new_v4();
        tx.execute(
            "INSERT INTO aiops.recovery_approvals
             (id,approver_id,target_id,incident_id,action,issued_at_ms,expires_at_ms)
             VALUES ($1,$2,$3,$4,$5,$6,$7)",
            &[
                &approval,
                &request.actor_id,
                &target,
                &incident,
                &action,
                &issued,
                &expires,
            ],
        )
        .await
        .map_err(unavailable)?;
        audit_approval(
            &tx,
            approval,
            request.actor_id,
            "APPROVAL_GRANTED",
            issued,
            json!({"action": action, "validForMs": lifetime, "decision": "GRANTED"}),
        )
        .await?;
        let commit_now = database_now(&tx).await?;
        if commit_now < issued || commit_now >= expires {
            return Err(RecoveryApprovalError::InvalidRequest);
        }
        tx.commit().await.map_err(unavailable)?;
        Ok(RecoveryApprovalRecord {
            approval_id: approval,
            approver_id: request.actor_id,
            target_id: request.target_id,
            incident_id: request.incident_id,
            correlation_id: request.correlation_id,
            action: request.action,
            issued_at_unix_ms: u64::try_from(issued)
                .map_err(|_| RecoveryApprovalError::InvalidRequest)?,
            expires_at_unix_ms: u64::try_from(expires)
                .map_err(|_| RecoveryApprovalError::InvalidRequest)?,
        })
    }

    async fn revoke(&self, approval_id: Uuid, actor_id: Uuid) -> Result<(), RecoveryApprovalError> {
        if approval_id.is_nil() || actor_id.is_nil() {
            return Err(RecoveryApprovalError::InvalidRequest);
        }
        let mut connection = self.pool.get().await.map_err(unavailable)?;
        let tx = connection.transaction().await.map_err(unavailable)?;
        require_admin(&tx, actor_id).await?;
        let row = tx.query_opt(
            "SELECT consumed_command_id,revoked_at_ms,issued_at_ms FROM aiops.recovery_approvals WHERE id = $1 FOR UPDATE",
            &[&approval_id],
        ).await.map_err(unavailable)?.ok_or(RecoveryApprovalError::NotFound)?;
        if row
            .try_get::<_, Option<Uuid>>("consumed_command_id")
            .map_err(unavailable)?
            .is_some()
        {
            return Err(RecoveryApprovalError::AlreadyConsumed);
        }
        if row
            .try_get::<_, Option<i64>>("revoked_at_ms")
            .map_err(unavailable)?
            .is_some()
        {
            tx.commit().await.map_err(unavailable)?;
            return Ok(());
        }
        let now = database_now(&tx).await?;
        if now < row.try_get::<_, i64>("issued_at_ms").map_err(unavailable)? {
            return Err(RecoveryApprovalError::InvalidRequest);
        }
        let updated = tx
            .execute(
                "UPDATE aiops.recovery_approvals SET revoked_at_ms = $2
             WHERE id = $1 AND revoked_at_ms IS NULL AND consumed_command_id IS NULL",
                &[&approval_id, &now],
            )
            .await
            .map_err(unavailable)?;
        if updated != 1 {
            return Err(RecoveryApprovalError::AlreadyConsumed);
        }
        audit_approval(
            &tx,
            approval_id,
            actor_id,
            "APPROVAL_REVOKED",
            now,
            json!({"decision": "REVOKED"}),
        )
        .await?;
        tx.commit().await.map_err(unavailable)?;
        Ok(())
    }
}
