use serde::{Deserialize, Serialize};

#[derive(Clone, Copy, Debug, Deserialize, Eq, PartialEq, Serialize)]
#[serde(rename_all = "SCREAMING_SNAKE_CASE")]
pub enum CommandState {
    Received,
    Rejected,
    Accepted,
    Running,
    Succeeded,
    Failed,
    Unknown,
}

impl CommandState {
    pub const fn as_str(self) -> &'static str {
        match self {
            Self::Received => "RECEIVED",
            Self::Rejected => "REJECTED",
            Self::Accepted => "ACCEPTED",
            Self::Running => "RUNNING",
            Self::Succeeded => "SUCCEEDED",
            Self::Failed => "FAILED",
            Self::Unknown => "UNKNOWN",
        }
    }

    pub fn parse(value: &str) -> Option<Self> {
        match value {
            "RECEIVED" => Some(Self::Received),
            "REJECTED" => Some(Self::Rejected),
            "ACCEPTED" => Some(Self::Accepted),
            "RUNNING" => Some(Self::Running),
            "SUCCEEDED" => Some(Self::Succeeded),
            "FAILED" => Some(Self::Failed),
            "UNKNOWN" => Some(Self::Unknown),
            _ => None,
        }
    }

    pub const fn can_transition_to(self, next: Self) -> bool {
        matches!(
            (self, next),
            (Self::Received, Self::Rejected | Self::Accepted)
                | (Self::Accepted, Self::Running | Self::Failed | Self::Unknown)
                | (
                    Self::Running,
                    Self::Succeeded | Self::Failed | Self::Unknown
                )
                | (Self::Unknown, Self::Succeeded | Self::Failed)
        )
    }
}

#[cfg(test)]
mod tests {
    use super::CommandState;

    #[test]
    fn command_state_transitions_do_not_allow_replay_or_success_from_received() {
        assert!(CommandState::Received.can_transition_to(CommandState::Accepted));
        assert!(CommandState::Running.can_transition_to(CommandState::Unknown));
        assert!(CommandState::Unknown.can_transition_to(CommandState::Succeeded));
        assert!(!CommandState::Succeeded.can_transition_to(CommandState::Running));
        assert!(!CommandState::Received.can_transition_to(CommandState::Succeeded));
        assert!(!CommandState::Unknown.can_transition_to(CommandState::Running));
    }
}
