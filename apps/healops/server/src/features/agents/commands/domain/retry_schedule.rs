use crate::features::policies::PolicyLimits;

#[derive(Clone, Copy, Debug, Eq, PartialEq)]
pub enum RetryFailure {
    /// The operation was definitely not dispatched and the cause is transient.
    TransientBeforeDispatch,
    PermanentRejection,
    /// The operation may already have happened; reconcile instead of retrying.
    DispatchOutcomeUnknown,
}

#[derive(Clone, Copy, Debug, Eq, PartialEq)]
pub enum RetryStopReason {
    LimitReached,
    PermanentRejection,
    ReconciliationRequired,
}

#[derive(Clone, Copy, Debug, Eq, PartialEq)]
pub enum RetryDecision {
    RetryAfter { delay_ms: u64 },
    Stop(RetryStopReason),
}

#[derive(Clone, Copy, Debug, Eq, PartialEq, thiserror::Error)]
pub enum RetryScheduleError {
    #[error("retry base delay must be positive and not exceed the maximum")]
    InvalidDelays,
    #[error("supplied jitter exceeds the exponential delay bound")]
    InvalidJitter,
}

/// Pure capped exponential backoff with full jitter. The caller supplies a
/// random integer in 0..=jitter_upper_bound_ms; this type performs no I/O or waits.
/// A retry is a new attempt after the original one, so max_retries=3 permits at
/// most three retries. The validated project PolicyLimits supplies that bound.
#[derive(Clone, Copy, Debug, Eq, PartialEq)]
pub struct RetrySchedule {
    max_retries: u8,
    base_delay_ms: u64,
    max_delay_ms: u64,
}

impl RetrySchedule {
    pub fn new(
        limits: PolicyLimits,
        base_delay_ms: u64,
        max_delay_ms: u64,
    ) -> Result<Self, RetryScheduleError> {
        if base_delay_ms == 0 || base_delay_ms > max_delay_ms {
            return Err(RetryScheduleError::InvalidDelays);
        }
        Ok(Self {
            max_retries: limits.max_retries(),
            base_delay_ms,
            max_delay_ms,
        })
    }

    /// None means no further retry is allowed. Saturation caps arithmetic
    /// safely even when a configured delay approaches u64::MAX.
    pub fn jitter_upper_bound_ms(&self, retries_already_performed: u8) -> Option<u64> {
        if retries_already_performed >= self.max_retries {
            return None;
        }
        let multiplier = 2_u64.saturating_pow(u32::from(retries_already_performed));
        Some(
            self.base_delay_ms
                .saturating_mul(multiplier)
                .min(self.max_delay_ms),
        )
    }

    pub fn decide(
        &self,
        retries_already_performed: u8,
        failure: RetryFailure,
        jitter_ms: u64,
    ) -> Result<RetryDecision, RetryScheduleError> {
        match failure {
            RetryFailure::PermanentRejection => {
                return Ok(RetryDecision::Stop(RetryStopReason::PermanentRejection));
            }
            RetryFailure::DispatchOutcomeUnknown => {
                return Ok(RetryDecision::Stop(RetryStopReason::ReconciliationRequired));
            }
            RetryFailure::TransientBeforeDispatch => {}
        }
        let Some(bound) = self.jitter_upper_bound_ms(retries_already_performed) else {
            return Ok(RetryDecision::Stop(RetryStopReason::LimitReached));
        };
        if jitter_ms > bound {
            return Err(RetryScheduleError::InvalidJitter);
        }
        Ok(RetryDecision::RetryAfter {
            delay_ms: jitter_ms,
        })
    }
}
