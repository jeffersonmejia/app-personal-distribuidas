use serde::{Deserialize, Serialize};

#[derive(Clone, Copy, Debug, Deserialize, Eq, Hash, Ord, PartialEq, PartialOrd, Serialize)]
#[repr(u8)]
pub enum RecoveryAction {
    Inspect = 1,
    HealthCheck = 2,
    RestartApprovedContainer = 3,
}

impl TryFrom<i32> for RecoveryAction {
    type Error = UnsupportedAction;

    fn try_from(value: i32) -> Result<Self, Self::Error> {
        match value {
            1 => Ok(Self::Inspect),
            2 => Ok(Self::HealthCheck),
            3 => Ok(Self::RestartApprovedContainer),
            _ => Err(UnsupportedAction(value)),
        }
    }
}

#[derive(Clone, Copy, Debug, Eq, PartialEq, thiserror::Error)]
#[error("unsupported recovery action code {0}")]
pub struct UnsupportedAction(pub i32);

#[cfg(test)]
mod tests {
    use super::RecoveryAction;

    #[test]
    fn rejects_actions_outside_the_closed_enum() {
        assert!(RecoveryAction::try_from(0).is_err());
        assert!(RecoveryAction::try_from(4).is_err());
    }
}
