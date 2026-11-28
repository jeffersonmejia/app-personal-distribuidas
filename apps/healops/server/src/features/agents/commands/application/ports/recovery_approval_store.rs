use std::num::NonZeroU64;

use async_trait::async_trait;
use uuid::Uuid;

use crate::features::agents::{
    commands::domain::RecoveryAction,
    identity::domain::{CorrelationId, IncidentId, TargetId},
};

/// Actor comes from the authenticated server identity, not the request body.
pub struct GrantRecoveryApproval {
    pub actor_id: Uuid,
    pub target_id: TargetId,
    pub incident_id: IncidentId,
    pub correlation_id: CorrelationId,
    pub action: RecoveryAction,
    pub valid_for_ms: NonZeroU64,
}

#[derive(Clone, Debug)]
pub struct RecoveryApprovalRecord {
    pub approval_id: Uuid,
    pub approver_id: Uuid,
    pub target_id: TargetId,
    pub incident_id: IncidentId,
    pub correlation_id: CorrelationId,
    pub action: RecoveryAction,
    pub issued_at_unix_ms: u64,
    pub expires_at_unix_ms: u64,
}

#[derive(Debug, thiserror::Error)]
pub enum RecoveryApprovalError {
    #[error("recovery approval persistence or audit is unavailable")]
    Unavailable,
    #[error("recovery approval requires an active ADMIN")]
    Unauthorized,
    #[error("recovery approval request is invalid")]
    InvalidRequest,
    #[error("recovery approval action or target is not allowlisted")]
    NotAllowlisted,
    #[error("recovery approval was not found")]
    NotFound,
    #[error("consumed approval cannot be revoked; reconcile the reserved action")]
    AlreadyConsumed,
}

#[async_trait]
pub trait RecoveryApprovalStore: Send + Sync {
    /// Revalidate active ADMIN and active incident/correlation in a transaction.
    /// Bound lifetime by server configuration, use DB time, and commit audit
    /// with the new grant. Approval alone never executes a command.
    async fn grant(
        &self,
        request: GrantRecoveryApproval,
    ) -> Result<RecoveryApprovalRecord, RecoveryApprovalError>;

    /// Revalidate ADMIN and lock the approval against concurrent consumption.
    /// Audit revocation atomically; consumed grants require reconciliation.
    async fn revoke(&self, approval_id: Uuid, actor_id: Uuid) -> Result<(), RecoveryApprovalError>;
}
