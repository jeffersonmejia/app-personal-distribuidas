use std::{num::NonZeroU64, sync::Arc, time::Duration};
use uuid::Uuid;

use crate::features::agents::commands::{
    application::ports::{
        AcceptOutcome, DispatchOutcome, DispatchPermit, DispatchStoreError, ExecutorError,
        RecoveryDispatchRequest, RecoveryDispatchStore, RecoveryExecutor,
    },
    domain::{
        CommandState, LocalPolicy, RecoveryAction, RecoveryVerification, RecoveryVerificationError,
        RetryDecision, RetryFailure, RetrySchedule, RetryScheduleError,
    },
};

use super::{AcceptCommandError, ValidatedCommandService};

#[derive(Debug, thiserror::Error)]
pub enum DispatchCommandError {
    #[error(transparent)]
    Acceptance(#[from] AcceptCommandError),
    #[error(transparent)]
    Store(#[from] DispatchStoreError),
    #[error("command was already accepted; reconcile without dispatching again")]
    Duplicate { state: CommandState },
    #[error("dispatch reservation does not match the command")]
    InvalidPermit,
    #[error("dispatch or persistence outcome requires reconciliation; do not retry blindly")]
    ReconciliationRequired,
    #[error(transparent)]
    Verification(#[from] RecoveryVerificationError),
    #[error(transparent)]
    RetrySchedule(#[from] RetryScheduleError),
}

/// Constructed by the explicitly enabled recovery runtime. The HTTP adapter
/// derives actor, incident evidence and signature from trusted server sources;
/// those values are never accepted from the request body.
pub struct RecoveryCommandDispatcher {
    acceptance: ValidatedCommandService,
    store: Arc<dyn RecoveryDispatchStore>,
    executor: Arc<dyn RecoveryExecutor>,
    clock: Arc<dyn Fn() -> u64 + Send + Sync>,
    maximum_response_age_ms: NonZeroU64,
    execution_timeout_ms: NonZeroU64,
    retry_base_delay_ms: NonZeroU64,
    retry_max_delay_ms: NonZeroU64,
}

pub struct RecoveryDispatchSettings {
    pub maximum_response_age_ms: NonZeroU64,
    pub execution_timeout_ms: NonZeroU64,
    pub retry_base_delay_ms: NonZeroU64,
    pub retry_max_delay_ms: NonZeroU64,
}

#[derive(Clone, Copy, Debug, PartialEq)]
pub struct DispatchReceipt {
    pub permit: DispatchPermit,
    pub outcome: DispatchOutcome,
    pub recorded_at_unix_ms: u64,
}

impl RecoveryCommandDispatcher {
    /// Repair only local bookkeeping after a PG verification commit. This is
    /// idempotent and never calls the executor or releases an uncertain action.
    pub async fn reconcile_verified_recovery(
        &self,
        permit: DispatchPermit,
    ) -> Result<bool, DispatchCommandError> {
        if !self.store.has_verified_recovery(permit).await? {
            return Ok(false);
        }
        match self.acceptance.current_state(permit.command_id).await? {
            Some(CommandState::Succeeded) => return Ok(true),
            Some(CommandState::Running | CommandState::Unknown) => {}
            _ => return Err(DispatchCommandError::ReconciliationRequired),
        }
        if self
            .acceptance
            .transition(permit.command_id, CommandState::Succeeded, (self.clock)())
            .await
            .is_err()
            && self.acceptance.current_state(permit.command_id).await?
                != Some(CommandState::Succeeded)
        {
            return Err(DispatchCommandError::ReconciliationRequired);
        }
        Ok(true)
    }

    /// Called with a verifier fed by trusted measured health/business sources.
    /// False means the required sustained evidence is not yet available.
    pub async fn record_verified_recovery(
        &self,
        permit: DispatchPermit,
        verifier: &mut RecoveryVerification,
    ) -> Result<bool, DispatchCommandError> {
        if self.reconcile_verified_recovery(permit).await? {
            return Ok(true);
        }
        let Some(evidence) = verifier.verified_evidence((self.clock)())? else {
            return Ok(false);
        };
        self.store
            .complete_verified_recovery(permit, evidence)
            .await?;
        // The local journal may lag if this write fails; reconcile the same
        // command against the durable verification, never send another restart.
        self.acceptance
            .transition(permit.command_id, CommandState::Succeeded, (self.clock)())
            .await
            .map_err(|_| DispatchCommandError::ReconciliationRequired)?;
        Ok(true)
    }

    pub fn new(
        acceptance: ValidatedCommandService,
        store: Arc<dyn RecoveryDispatchStore>,
        executor: Arc<dyn RecoveryExecutor>,
        clock: Arc<dyn Fn() -> u64 + Send + Sync>,
        settings: RecoveryDispatchSettings,
    ) -> Self {
        Self {
            acceptance,
            store,
            executor,
            clock,
            maximum_response_age_ms: settings.maximum_response_age_ms,
            execution_timeout_ms: settings.execution_timeout_ms,
            retry_base_delay_ms: settings.retry_base_delay_ms,
            retry_max_delay_ms: settings.retry_max_delay_ms,
        }
    }

    pub async fn dispatch(
        &self,
        mut request: RecoveryDispatchRequest,
        local_policy: LocalPolicy,
    ) -> Result<DispatchReceipt, DispatchCommandError> {
        let retry_schedule = RetrySchedule::new(
            request.policy.limits(),
            self.retry_base_delay_ms.get(),
            self.retry_max_delay_ms.get(),
        )?;
        let command = request.command.clone();
        request.now_unix_ms = (self.clock)();
        match self
            .acceptance
            .accept(command.clone(), local_policy, request.now_unix_ms)
            .await?
        {
            AcceptOutcome::Accepted => {}
            AcceptOutcome::Duplicate { state } => {
                return Err(DispatchCommandError::Duplicate { state });
            }
        }
        // Re-read time after durable local acceptance; never trust client time.
        request.now_unix_ms = (self.clock)();
        let command_id = command.command_id;
        let action = command.action;
        let permit = match self.store.reserve(request).await {
            Ok(permit) => permit,
            Err(error) => {
                // A definite rejection must not occupy queue capacity forever.
                // Persistence/duplicate ambiguity still requires reconciliation.
                let state = if matches!(
                    &error,
                    DispatchStoreError::Unavailable | DispatchStoreError::DuplicateCommand
                ) {
                    CommandState::Unknown
                } else {
                    CommandState::Failed
                };
                self.acceptance
                    .transition(command.command_id, state, (self.clock)())
                    .await
                    .map_err(|_| DispatchCommandError::ReconciliationRequired)?;
                return Err(DispatchCommandError::Store(error));
            }
        };
        if permit.command_id != command.command_id || permit.reservation_id.is_nil() {
            self.acceptance
                .transition(command.command_id, CommandState::Unknown, (self.clock)())
                .await
                .map_err(|_| DispatchCommandError::ReconciliationRequired)?;
            return Err(DispatchCommandError::InvalidPermit);
        }
        let now = (self.clock)();
        let outcome = if now >= command.expires_at_unix_ms || now < command.issued_at_unix_ms {
            DispatchOutcome::Rejected(ExecutorError::StaleCommand)
        } else if self
            .acceptance
            .transition(command.command_id, CommandState::Running, now)
            .await
            .is_err()
        {
            // No call to executor occurs without both durable records.
            DispatchOutcome::Rejected(ExecutorError::JournalUnavailable)
        } else {
            let dispatch_time = (self.clock)();
            if dispatch_time >= command.expires_at_unix_ms
                || dispatch_time < command.issued_at_unix_ms
            {
                DispatchOutcome::Rejected(ExecutorError::StaleCommand)
            } else {
                self.execute_with_retries(command, permit, retry_schedule)
                    .await?
            }
        };
        // If audit is unavailable after dispatch, preserve reservation and
        // nonterminal local state. Never report a successful audited action.
        let recorded_at_unix_ms = (self.clock)();
        let outcome = self
            .store
            .record_outcome(permit, outcome, recorded_at_unix_ms)
            .await
            .map_err(|_| DispatchCommandError::ReconciliationRequired)?;
        let state = match outcome {
            DispatchOutcome::Rejected(
                ExecutorError::OutcomeUnknown | ExecutorError::InvalidResponse,
            ) => CommandState::Unknown,
            DispatchOutcome::Rejected(_) => CommandState::Failed,
            DispatchOutcome::Observed(_) if action == RecoveryAction::RestartApprovedContainer => {
                // Restart acknowledgement still requires health/business verification.
                CommandState::Running
            }
            DispatchOutcome::Observed(_) => CommandState::Succeeded,
        };
        if state != CommandState::Running {
            self.acceptance
                .transition(command_id, state, (self.clock)())
                .await
                .map_err(|_| DispatchCommandError::ReconciliationRequired)?;
        }
        Ok(DispatchReceipt {
            permit,
            outcome,
            recorded_at_unix_ms,
        })
    }

    async fn execute_with_retries(
        &self,
        command: crate::features::agents::commands::domain::SignedCommand,
        permit: DispatchPermit,
        retry_schedule: RetrySchedule,
    ) -> Result<DispatchOutcome, DispatchCommandError> {
        let mut retries_performed = 0_u8;
        loop {
            let now = (self.clock)();
            if now >= command.expires_at_unix_ms || now < command.issued_at_unix_ms {
                return Ok(DispatchOutcome::Rejected(ExecutorError::StaleCommand));
            }
            let Some(deadline) = tokio::time::Instant::now()
                .checked_add(Duration::from_millis(self.execution_timeout_ms.get()))
            else {
                return Ok(DispatchOutcome::Rejected(ExecutorError::Rejected));
            };
            match tokio::time::timeout_at(deadline, self.executor.execute(&command)).await {
                Ok(Ok(observation)) => {
                    return Ok(
                        match observation.validate_for(
                            &command,
                            (self.clock)(),
                            self.maximum_response_age_ms.get(),
                        ) {
                            Ok(()) => DispatchOutcome::Observed(observation),
                            Err(error) => DispatchOutcome::Rejected(error),
                        },
                    );
                }
                Err(_) => return Ok(DispatchOutcome::Rejected(ExecutorError::OutcomeUnknown)),
                Ok(Err(error))
                    if error.retry_failure() == RetryFailure::TransientBeforeDispatch =>
                {
                    let Some(jitter_bound_ms) =
                        retry_schedule.jitter_upper_bound_ms(retries_performed)
                    else {
                        return Ok(DispatchOutcome::Rejected(error));
                    };
                    let jitter_ms =
                        (Uuid::new_v4().as_u128() % (u128::from(jitter_bound_ms) + 1)) as u64;
                    let RetryDecision::RetryAfter { delay_ms } = retry_schedule.decide(
                        retries_performed,
                        error.retry_failure(),
                        jitter_ms,
                    )?
                    else {
                        return Ok(DispatchOutcome::Rejected(error));
                    };
                    let next_retry = retries_performed
                        .checked_add(1)
                        .ok_or(DispatchCommandError::ReconciliationRequired)?;
                    self.store
                        .record_retry(permit, next_retry, delay_ms, (self.clock)())
                        .await
                        .map_err(|_| DispatchCommandError::ReconciliationRequired)?;
                    tokio::time::sleep(Duration::from_millis(delay_ms)).await;
                    retries_performed = next_retry;
                }
                Ok(Err(error)) => return Ok(DispatchOutcome::Rejected(error)),
            }
        }
    }
}
