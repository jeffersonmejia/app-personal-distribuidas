use std::sync::Arc;

use sha2::{Digest, Sha256};
use thiserror::Error;

use crate::features::agents::commands::{
    application::ports::{AcceptOutcome, CommandJournal, JournalError},
    domain::{CommandState, CommandValidationError, CommandVerifier, LocalPolicy, SignedCommand},
};

#[derive(Debug, Error)]
pub enum AcceptCommandError {
    #[error(transparent)]
    Validation(#[from] CommandValidationError),
    #[error(transparent)]
    Journal(#[from] JournalError),
    #[error("local persistence worker failed")]
    PersistenceWorker,
}

pub struct ValidatedCommandService {
    verifier: CommandVerifier,
    journal: Arc<dyn CommandJournal>,
}

impl ValidatedCommandService {
    pub(crate) async fn current_state(
        &self,
        command_id: uuid::Uuid,
    ) -> Result<Option<CommandState>, AcceptCommandError> {
        let journal = Arc::clone(&self.journal);
        tokio::task::spawn_blocking(move || journal.get_state(command_id))
            .await
            .map_err(|_| AcceptCommandError::PersistenceWorker)?
            .map_err(AcceptCommandError::from)
    }

    pub(crate) async fn transition(
        &self,
        command_id: uuid::Uuid,
        state: CommandState,
        changed_at_unix_ms: u64,
    ) -> Result<(), AcceptCommandError> {
        let journal = Arc::clone(&self.journal);
        tokio::task::spawn_blocking(move || {
            journal.transition(command_id, state, changed_at_unix_ms)
        })
        .await
        .map_err(|_| AcceptCommandError::PersistenceWorker)?
        .map_err(AcceptCommandError::from)
    }

    pub fn new(verifier: CommandVerifier, journal: Arc<dyn CommandJournal>) -> Self {
        Self { verifier, journal }
    }

    /// Verifies all local policy and signature checks, then durably stores ACCEPTED.
    /// This use case deliberately has no executor port and cannot actuate a target.
    pub async fn accept(
        &self,
        command: SignedCommand,
        policy: LocalPolicy,
        now_unix_ms: u64,
    ) -> Result<AcceptOutcome, AcceptCommandError> {
        self.verifier.verify(&command, &policy, now_unix_ms)?;
        let canonical = command.canonical_signing_bytes()?;
        let digest: [u8; 32] = Sha256::digest(&canonical).into();
        let journal = Arc::clone(&self.journal);
        let command_id = command.command_id;
        let expires_at_unix_ms = command.expires_at_unix_ms;
        let accepted_at_unix_ms = now_unix_ms;
        tokio::task::spawn_blocking(move || {
            journal.accept(command_id, digest, expires_at_unix_ms, accepted_at_unix_ms)
        })
        .await
        .map_err(|_| AcceptCommandError::PersistenceWorker)?
        .map_err(AcceptCommandError::from)
    }
}
