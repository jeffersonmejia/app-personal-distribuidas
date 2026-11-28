use async_trait::async_trait;
use uuid::Uuid;

use crate::features::{
    agents::commands::domain::{SignedCommand, VerifiedRecovery},
    policies::{PolicyDenial, RecoveryPolicy},
};

use super::{ExecutorError, ExecutorObservation};

/// Internal trusted inputs, never deserialized from an HTTP request. Evidence
/// and model eligibility must come from server-side evidence/registry readers.
pub struct RecoveryDispatchRequest {
    pub command: SignedCommand,
    pub policy: RecoveryPolicy,
    pub actor_id: Uuid,
    pub approval_id: Option<Uuid>,
    pub evidence_available: bool,
    pub model_required: bool,
    pub model_eligible: bool,
    pub now_unix_ms: u64,
}

#[derive(Clone, Copy, Debug, Eq, PartialEq)]
pub struct DispatchPermit {
    pub command_id: Uuid,
    pub reservation_id: Uuid,
}

#[derive(Clone, Copy, Debug, Eq, PartialEq)]
pub enum DispatchOutcome {
    Observed(ExecutorObservation),
    Rejected(ExecutorError),
}

#[derive(Debug, thiserror::Error)]
pub enum DispatchStoreError {
    #[error("recovery persistence or audit is unavailable")]
    Unavailable,
    #[error("recovery actor is inactive or unauthorized")]
    Unauthorized,
    #[error("recovery target already has an unresolved action")]
    TargetBusy,
    #[error("recovery command was already reserved; reconcile without redispatch")]
    DuplicateCommand,
    #[error("recovery dispatch context is invalid")]
    InvalidContext,
    #[error("recovery requires a valid ADMIN approval")]
    ApprovalRequired,
    #[error(transparent)]
    Policy(#[from] PolicyDenial),
}

#[async_trait]
pub trait RecoveryDispatchStore: Send + Sync {
    /// Read only a terminal, previously committed verification for this exact
    /// permit. Used to repair a lagging journal; never authorize redispatch.
    async fn has_verified_recovery(
        &self,
        permit: DispatchPermit,
    ) -> Result<bool, DispatchStoreError>;

    /// Accept only fresh verifier-produced evidence for this target, whose
    /// verification start equals the persisted restart acknowledgement time.
    /// Commit evidence, audit and reservation release atomically. UNKNOWN
    /// dispatches cannot be released by health evidence alone.
    async fn complete_verified_recovery(
        &self,
        permit: DispatchPermit,
        evidence: VerifiedRecovery,
    ) -> Result<(), DispatchStoreError>;

    /// One transaction: check active actor and persisted ADMIN approval, lock
    /// target, read restart/cooldown history, evaluate policy, reserve target,
    /// and append audit. Commit must precede return. DB/audit failure denies.
    async fn reserve(
        &self,
        request: RecoveryDispatchRequest,
    ) -> Result<DispatchPermit, DispatchStoreError>;

    /// Persist result and append audit atomically. A restart acknowledgement or
    /// uncertain outcome retains the target reservation until reconciliation
    /// and independent recovery verification; it never closes the incident.
    /// Return the persisted outcome: invalid evidence must be normalized to
    /// uncertainty, so callers cannot report a success the store rejected.
    async fn record_outcome(
        &self,
        permit: DispatchPermit,
        outcome: DispatchOutcome,
        now_unix_ms: u64,
    ) -> Result<DispatchOutcome, DispatchStoreError>;

    /// Durably record a definitely pre-dispatch retry before waiting or calling
    /// the executor again. Attempt numbering is monotonic for the reservation.
    async fn record_retry(
        &self,
        permit: DispatchPermit,
        retry_number: u8,
        delay_ms: u64,
        now_unix_ms: u64,
    ) -> Result<(), DispatchStoreError>;
}
