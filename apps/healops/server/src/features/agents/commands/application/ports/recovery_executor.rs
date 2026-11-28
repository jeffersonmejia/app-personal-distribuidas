use async_trait::async_trait;
use thiserror::Error;
use uuid::Uuid;

use crate::features::agents::{
    commands::domain::{RecoveryAction, RetryFailure, SignedCommand},
    identity::domain::TargetId,
    telemetry::ContainerState,
};

/// A measured healthcheck result. Unknown must never be treated as healthy.
#[derive(Clone, Copy, Debug, Eq, PartialEq)]
pub enum TargetHealth {
    Healthy,
    Unhealthy,
    Unknown,
}

#[derive(Clone, Copy, Debug, Eq, PartialEq)]
pub enum ExecutorOutcome {
    Inspected(ContainerState),
    HealthChecked(TargetHealth),
    /// Docker acknowledged the restart. Recovery still requires independently
    /// observed health and business signals over the verification period.
    RestartAcknowledged,
}

#[derive(Clone, Copy, Debug, Eq, PartialEq)]
pub struct ExecutorObservation {
    pub command_id: Uuid,
    pub target_id: TargetId,
    pub observed_at_unix_ms: u64,
    pub outcome: ExecutorOutcome,
}

impl ExecutorObservation {
    /// Bind measured evidence to the signed request before persisting it as an
    /// executor result. The caller supplies its trusted current clock and limit.
    pub fn validate_for(
        &self,
        command: &SignedCommand,
        now_unix_ms: u64,
        maximum_age_ms: u64,
    ) -> Result<(), ExecutorError> {
        let action_matches = matches!(
            (command.action, self.outcome),
            (RecoveryAction::Inspect, ExecutorOutcome::Inspected(_))
                | (
                    RecoveryAction::HealthCheck,
                    ExecutorOutcome::HealthChecked(_)
                )
                | (
                    RecoveryAction::RestartApprovedContainer,
                    ExecutorOutcome::RestartAcknowledged
                )
        );
        if maximum_age_ms == 0
            || self.command_id != command.command_id
            || self.target_id != command.target_id
            || !action_matches
            || matches!(self.outcome, ExecutorOutcome::Inspected(state) if !state.is_consistent())
            || self.observed_at_unix_ms < command.issued_at_unix_ms
            || self.observed_at_unix_ms > now_unix_ms
            || now_unix_ms - self.observed_at_unix_ms > maximum_age_ms
        {
            return Err(ExecutorError::InvalidResponse);
        }
        Ok(())
    }
}

/// Errors intentionally exclude raw transport bodies, socket paths and secrets.
#[derive(Clone, Copy, Debug, Eq, PartialEq, Error)]
pub enum ExecutorError {
    #[error("executor identity or command authentication failed")]
    Authentication,
    #[error("executor target or action is not allowlisted")]
    NotAllowed,
    #[error("executor command expired or policy changed")]
    StaleCommand,
    #[error("executor cannot confirm durable command acceptance")]
    JournalUnavailable,
    #[error("executor target already has an action in progress")]
    TargetBusy,
    #[error("executor command exceeds its restart or retry limits")]
    LimitReached,
    #[error("executor is unavailable before command dispatch")]
    Unavailable,
    #[error("executor rejected the command before execution")]
    Rejected,
    /// A timeout/disconnect after dispatch cannot establish whether a restart
    /// happened. Reconcile the same command ID; do not issue a blind retry.
    #[error("executor outcome is unknown and requires reconciliation")]
    OutcomeUnknown,
    #[error("executor response identity, action or observation is invalid")]
    InvalidResponse,
}

impl ExecutorError {
    pub const fn retry_failure(self) -> RetryFailure {
        match self {
            Self::Unavailable => RetryFailure::TransientBeforeDispatch,
            // An invalid response cannot establish whether a side effect occurred.
            Self::OutcomeUnknown | Self::InvalidResponse => RetryFailure::DispatchOutcomeUnknown,
            Self::Authentication
            | Self::NotAllowed
            | Self::StaleCommand
            | Self::JournalUnavailable
            | Self::TargetBusy
            | Self::LimitReached
            | Self::Rejected => RetryFailure::PermanentRejection,
        }
    }
}

/// Port to an isolated executor; no shell, image, URL or Docker socket is
/// accepted from callers. Target IDs resolve only through its local allowlist.
///
/// Before dispatch the caller must persist the decision/audit, reserve the
/// target and enforce recovery policy. The executor independently authenticates
/// its peer, verifies SignedCommand and local policy, and durably deduplicates
/// command IDs before acting. Inspect, HealthCheck and RestartApprovedContainer
/// are the complete action set in SignedCommand's RecoveryAction enum.
///
/// Implementations must bind response identity and outcome to the original
/// command/action, impose bounded deadlines, and return OutcomeUnknown when
/// dispatch may have occurred. A successful call alone never closes an incident.
/// All other errors guarantee no side effect was dispatched. Any uncertainty
/// after dispatch, including a late persistence failure, is OutcomeUnknown.
#[async_trait]
pub trait RecoveryExecutor: Send + Sync {
    async fn execute(&self, command: &SignedCommand) -> Result<ExecutorObservation, ExecutorError>;
}
