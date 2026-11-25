use std::{num::NonZeroU64, sync::Arc};

use uuid::Uuid;

use crate::features::{
    agents::{
        commands::{
            application::ports::{
                GrantRecoveryApproval, RecoveryApprovalError, RecoveryApprovalRecord,
                RecoveryApprovalStore,
            },
            domain::{LocalPolicy, RecoveryAction},
        },
        identity::domain::{CorrelationId, IncidentId, TargetId},
    },
    auth::domain::{AioPsRole, AuthenticatedUser},
};

pub struct RecoveryApprovalScope {
    pub target_id: TargetId,
    pub incident_id: IncidentId,
    pub correlation_id: CorrelationId,
    pub action: RecoveryAction,
    pub valid_for_ms: NonZeroU64,
}

pub struct RecoveryApprovalService {
    store: Arc<dyn RecoveryApprovalStore>,
}

impl RecoveryApprovalService {
    pub fn new(store: Arc<dyn RecoveryApprovalStore>) -> Self {
        Self { store }
    }

    /// Identity is supplied by server authentication. The store revalidates
    /// its current DB role/status; no actor ID is taken from the approval body.
    pub async fn grant(
        &self,
        principal: &AuthenticatedUser,
        scope: RecoveryApprovalScope,
        local_policy: &LocalPolicy,
    ) -> Result<RecoveryApprovalRecord, RecoveryApprovalError> {
        require_admin(principal)?;
        if scope.target_id.is_nil() || scope.incident_id.is_nil() || scope.correlation_id.is_nil() {
            return Err(RecoveryApprovalError::InvalidRequest);
        }
        if !local_policy.allows(scope.target_id, scope.action) {
            return Err(RecoveryApprovalError::NotAllowlisted);
        }
        self.store
            .grant(GrantRecoveryApproval {
                actor_id: principal.id,
                target_id: scope.target_id,
                incident_id: scope.incident_id,
                correlation_id: scope.correlation_id,
                action: scope.action,
                valid_for_ms: scope.valid_for_ms,
            })
            .await
    }

    /// Revocation does not cancel a command that has already consumed a grant.
    pub async fn revoke(
        &self,
        principal: &AuthenticatedUser,
        approval_id: Uuid,
    ) -> Result<(), RecoveryApprovalError> {
        require_admin(principal)?;
        if approval_id.is_nil() {
            return Err(RecoveryApprovalError::InvalidRequest);
        }
        self.store.revoke(approval_id, principal.id).await
    }
}

fn require_admin(principal: &AuthenticatedUser) -> Result<(), RecoveryApprovalError> {
    if principal.id.is_nil() || principal.role != AioPsRole::Admin {
        return Err(RecoveryApprovalError::Unauthorized);
    }
    Ok(())
}
