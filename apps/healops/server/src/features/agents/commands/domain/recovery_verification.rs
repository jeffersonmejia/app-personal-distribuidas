use crate::features::agents::identity::domain::TargetId;

/// Constructible only by the verifier after checking both sustained signals.
/// Serialization preserves evidence metadata; deserialization is not allowed.
#[derive(Clone, Debug, serde::Serialize)]
pub struct VerifiedRecovery {
    target_id: TargetId,
    started_at_unix_ms: u64,
    healthy_since_unix_ms: u64,
    recovered_at_unix_ms: u64,
    validated_at_unix_ms: u64,
    deadline_unix_ms: u64,
    healthy_period_ms: u64,
    maximum_sample_gap_ms: u64,
}

impl VerifiedRecovery {
    pub const fn target_id(&self) -> TargetId {
        self.target_id
    }
    pub const fn started_at_unix_ms(&self) -> u64 {
        self.started_at_unix_ms
    }
    pub const fn recovered_at_unix_ms(&self) -> u64 {
        self.recovered_at_unix_ms
    }

    pub fn is_fresh_at(&self, now_unix_ms: u64) -> bool {
        now_unix_ms >= self.validated_at_unix_ms
            && now_unix_ms < self.deadline_unix_ms
            && now_unix_ms.saturating_sub(self.recovered_at_unix_ms) <= self.maximum_sample_gap_ms
    }
}

/// Both signals must be measured after the action. A restart acknowledgement
/// or an open circuit breaker is not evidence of restored business operation.
#[derive(Clone, Copy, Debug, Eq, PartialEq)]
pub struct RecoveryObservation {
    pub target_id: TargetId,
    pub observed_at_unix_ms: u64,
    pub healthcheck_passed: Option<bool>,
    pub business_probe_passed: Option<bool>,
}

#[derive(Clone, Copy, Debug, Eq, PartialEq)]
pub enum RecoveryVerificationState {
    WaitingForSignals,
    Observing,
    Verified { recovered_at_unix_ms: u64 },
    TimedOut,
}

#[derive(Clone, Copy, Debug, Eq, PartialEq, thiserror::Error)]
pub enum RecoveryVerificationError {
    #[error("recovery verification configuration is invalid")]
    InvalidConfiguration,
    #[error("recovery observation belongs to another target")]
    TargetMismatch,
    #[error("recovery observation timestamp is invalid or out of order")]
    InvalidObservationTime,
}

/// Per-action verifier; the caller persists its result and owns the service lock.
/// Durations are explicit policy inputs, not hardcoded acceptance thresholds.
#[derive(Clone, Debug)]
pub struct RecoveryVerification {
    target_id: TargetId,
    started_at_unix_ms: u64,
    deadline_unix_ms: u64,
    healthy_period_ms: u64,
    maximum_sample_gap_ms: u64,
    last_observation_unix_ms: Option<u64>,
    healthy_since_unix_ms: Option<u64>,
    last_checked_unix_ms: u64,
}

impl RecoveryVerification {
    pub fn verified_evidence(
        &mut self,
        now_unix_ms: u64,
    ) -> Result<Option<VerifiedRecovery>, RecoveryVerificationError> {
        if let RecoveryVerificationState::Verified {
            recovered_at_unix_ms,
        } = self.check_at(now_unix_ms)?
        {
            let healthy_since_unix_ms = self
                .healthy_since_unix_ms
                .ok_or(RecoveryVerificationError::InvalidObservationTime)?;
            Ok(Some(VerifiedRecovery {
                target_id: self.target_id,
                started_at_unix_ms: self.started_at_unix_ms,
                healthy_since_unix_ms,
                recovered_at_unix_ms,
                validated_at_unix_ms: now_unix_ms,
                deadline_unix_ms: self.deadline_unix_ms,
                healthy_period_ms: self.healthy_period_ms,
                maximum_sample_gap_ms: self.maximum_sample_gap_ms,
            }))
        } else {
            Ok(None)
        }
    }

    /// Expire evidence even when no further observations arrive. This must be
    /// polled by orchestration; lack of samples can never preserve recovery.
    pub fn check_at(
        &mut self,
        now_unix_ms: u64,
    ) -> Result<RecoveryVerificationState, RecoveryVerificationError> {
        if now_unix_ms < self.last_checked_unix_ms {
            return Err(RecoveryVerificationError::InvalidObservationTime);
        }
        self.last_checked_unix_ms = now_unix_ms;
        if now_unix_ms >= self.deadline_unix_ms {
            self.healthy_since_unix_ms = None;
            return Ok(RecoveryVerificationState::TimedOut);
        }
        let Some(last) = self.last_observation_unix_ms else {
            return Ok(RecoveryVerificationState::WaitingForSignals);
        };
        if now_unix_ms - last > self.maximum_sample_gap_ms {
            self.healthy_since_unix_ms = None;
            return Ok(RecoveryVerificationState::WaitingForSignals);
        }
        match self.healthy_since_unix_ms {
            Some(since) if last - since >= self.healthy_period_ms => {
                Ok(RecoveryVerificationState::Verified {
                    recovered_at_unix_ms: last,
                })
            }
            Some(_) => Ok(RecoveryVerificationState::Observing),
            None => Ok(RecoveryVerificationState::WaitingForSignals),
        }
    }

    pub fn new(
        target_id: TargetId,
        started_at_unix_ms: u64,
        deadline_unix_ms: u64,
        healthy_period_ms: u64,
        maximum_sample_gap_ms: u64,
    ) -> Result<Self, RecoveryVerificationError> {
        if target_id.is_nil()
            || deadline_unix_ms <= started_at_unix_ms
            || healthy_period_ms == 0
            || healthy_period_ms >= deadline_unix_ms - started_at_unix_ms
            || maximum_sample_gap_ms == 0
        {
            return Err(RecoveryVerificationError::InvalidConfiguration);
        }
        Ok(Self {
            target_id,
            started_at_unix_ms,
            deadline_unix_ms,
            healthy_period_ms,
            maximum_sample_gap_ms,
            last_observation_unix_ms: None,
            healthy_since_unix_ms: None,
            last_checked_unix_ms: started_at_unix_ms,
        })
    }

    pub fn observe(
        &mut self,
        observation: RecoveryObservation,
        now_unix_ms: u64,
    ) -> Result<RecoveryVerificationState, RecoveryVerificationError> {
        if observation.target_id != self.target_id {
            return Err(RecoveryVerificationError::TargetMismatch);
        }
        let timestamp = observation.observed_at_unix_ms;
        if now_unix_ms < self.last_checked_unix_ms
            || timestamp <= self.started_at_unix_ms
            || timestamp > now_unix_ms
            || self
                .last_observation_unix_ms
                .is_some_and(|last| timestamp <= last)
        {
            return Err(RecoveryVerificationError::InvalidObservationTime);
        }
        self.last_checked_unix_ms = now_unix_ms;
        if now_unix_ms >= self.deadline_unix_ms {
            self.healthy_since_unix_ms = None;
            return Ok(RecoveryVerificationState::TimedOut);
        }
        let gap = self
            .last_observation_unix_ms
            .is_some_and(|last| timestamp - last > self.maximum_sample_gap_ms);
        self.last_observation_unix_ms = Some(timestamp);
        let fresh = now_unix_ms - timestamp <= self.maximum_sample_gap_ms;
        if gap || !fresh {
            self.healthy_since_unix_ms = None;
        }
        if !fresh
            || observation.healthcheck_passed != Some(true)
            || observation.business_probe_passed != Some(true)
        {
            self.healthy_since_unix_ms = None;
            return Ok(RecoveryVerificationState::WaitingForSignals);
        }
        let since = *self.healthy_since_unix_ms.get_or_insert(timestamp);
        if timestamp - since >= self.healthy_period_ms {
            Ok(RecoveryVerificationState::Verified {
                recovered_at_unix_ms: timestamp,
            })
        } else {
            Ok(RecoveryVerificationState::Observing)
        }
    }
}
