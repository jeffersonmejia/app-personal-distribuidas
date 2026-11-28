use thiserror::Error;
use uuid::Uuid;

use crate::features::agents::commands::domain::CommandState;

#[derive(Clone, Copy, Debug, Eq, PartialEq)]
pub enum AcceptOutcome {
    Accepted,
    Duplicate { state: CommandState },
}

#[derive(Debug, Error)]
pub enum JournalError {
    #[error("local command journal persistence failed")]
    Persistence,
    #[error("command identifier is not present in the local journal")]
    UnknownCommand,
    #[error("command identifier was reused with different signed content")]
    CommandIdConflict,
    #[error("durable command queue reached its configured capacity")]
    QueueFull,
    #[error("durable command queue capacity is invalid")]
    InvalidCapacity,
    #[error("command state transition is not allowed")]
    InvalidTransition,
    #[error("local command journal contains an unknown state")]
    CorruptState,
}

pub trait CommandJournal: Send + Sync {
    fn accept(
        &self,
        command_id: Uuid,
        canonical_command_sha256: [u8; 32],
        expires_at_unix_ms: u64,
        accepted_at_unix_ms: u64,
    ) -> Result<AcceptOutcome, JournalError>;

    fn transition(
        &self,
        command_id: Uuid,
        next_state: CommandState,
        changed_at_unix_ms: u64,
    ) -> Result<(), JournalError>;

    fn get_state(&self, command_id: Uuid) -> Result<Option<CommandState>, JournalError>;

    fn mark_interrupted_unknown(&self, changed_at_unix_ms: u64) -> Result<usize, JournalError>;
}
