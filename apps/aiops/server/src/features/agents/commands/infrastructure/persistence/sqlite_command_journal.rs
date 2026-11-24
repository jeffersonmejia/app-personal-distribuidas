use std::{fs, path::Path, sync::Mutex};

use rusqlite::{Connection, OptionalExtension, TransactionBehavior, params};
use uuid::Uuid;

use crate::features::agents::commands::{
    application::ports::{AcceptOutcome, CommandJournal, JournalError},
    domain::CommandState,
};

pub struct SqliteCommandJournal {
    connection: Mutex<Connection>,
    max_pending_commands: usize,
}

impl From<rusqlite::Error> for JournalError {
    fn from(_: rusqlite::Error) -> Self {
        Self::Persistence
    }
}

impl From<std::io::Error> for JournalError {
    fn from(_: std::io::Error) -> Self {
        Self::Persistence
    }
}

impl SqliteCommandJournal {
    pub fn open(path: &Path, max_pending_commands: usize) -> Result<Self, JournalError> {
        if !(1..=10_000).contains(&max_pending_commands) {
            return Err(JournalError::InvalidCapacity);
        }
        if let Some(parent) = path
            .parent()
            .filter(|parent| !parent.as_os_str().is_empty())
        {
            fs::create_dir_all(parent)?;
        }
        let connection = Connection::open(path)?;
        connection.execute_batch(
            "PRAGMA journal_mode=WAL;
             PRAGMA synchronous=FULL;
             PRAGMA foreign_keys=ON;
             PRAGMA busy_timeout=2000;
             CREATE TABLE IF NOT EXISTS agent_commands (
                 command_id BLOB PRIMARY KEY NOT NULL CHECK (length(command_id) = 16),
                 canonical_command_sha256 BLOB NOT NULL CHECK (length(canonical_command_sha256) = 32),
                 state TEXT NOT NULL CHECK (state IN ('RECEIVED','REJECTED','ACCEPTED','RUNNING','SUCCEEDED','FAILED','UNKNOWN')),
                 expires_at_unix_ms INTEGER NOT NULL CHECK (expires_at_unix_ms >= 0),
                 accepted_at_unix_ms INTEGER NOT NULL CHECK (accepted_at_unix_ms >= 0),
                 changed_at_unix_ms INTEGER NOT NULL CHECK (changed_at_unix_ms >= 0)
             );
             CREATE INDEX IF NOT EXISTS idx_agent_commands_state_time
                 ON agent_commands (state, changed_at_unix_ms);",
        )?;
        Ok(Self {
            connection: Mutex::new(connection),
            max_pending_commands,
        })
    }

    fn read_state(
        connection: &Connection,
        command_id: Uuid,
    ) -> Result<Option<CommandState>, JournalError> {
        let raw_state: Option<String> = connection
            .query_row(
                "SELECT state FROM agent_commands WHERE command_id = ?1",
                [command_id.as_bytes().as_slice()],
                |row| row.get(0),
            )
            .optional()?;
        raw_state
            .map(|state| CommandState::parse(&state).ok_or(JournalError::CorruptState))
            .transpose()
    }
}

impl CommandJournal for SqliteCommandJournal {
    fn accept(
        &self,
        command_id: Uuid,
        canonical_command_sha256: [u8; 32],
        expires_at_unix_ms: u64,
        accepted_at_unix_ms: u64,
    ) -> Result<AcceptOutcome, JournalError> {
        let mut connection = self
            .connection
            .lock()
            .map_err(|_| JournalError::CorruptState)?;
        let transaction = connection.transaction_with_behavior(TransactionBehavior::Immediate)?;
        let pending_count: i64 = transaction.query_row(
            "SELECT count(*) FROM agent_commands WHERE state IN ('ACCEPTED', 'RUNNING', 'UNKNOWN')",
            [],
            |row| row.get(0),
        )?;
        let capacity =
            i64::try_from(self.max_pending_commands).map_err(|_| JournalError::InvalidCapacity)?;
        if pending_count >= capacity {
            let existing_state: Option<String> = transaction
                .query_row(
                    "SELECT state FROM agent_commands WHERE command_id = ?1",
                    [command_id.as_bytes().as_slice()],
                    |row| row.get(0),
                )
                .optional()?;
            if existing_state.is_none() {
                return Err(JournalError::QueueFull);
            }
        }
        let accepted_at =
            i64::try_from(accepted_at_unix_ms).map_err(|_| JournalError::CorruptState)?;
        let expires_at =
            i64::try_from(expires_at_unix_ms).map_err(|_| JournalError::CorruptState)?;
        let inserted = transaction.execute(
            "INSERT INTO agent_commands (command_id, canonical_command_sha256, state, expires_at_unix_ms, accepted_at_unix_ms, changed_at_unix_ms)
             VALUES (?1, ?2, 'ACCEPTED', ?3, ?4, ?4)
             ON CONFLICT(command_id) DO NOTHING",
            params![command_id.as_bytes().as_slice(), canonical_command_sha256.as_slice(), expires_at, accepted_at],
        )?;
        if inserted == 1 {
            transaction.commit()?;
            return Ok(AcceptOutcome::Accepted);
        }

        let (state, stored_digest): (String, Vec<u8>) = transaction.query_row(
            "SELECT state, canonical_command_sha256 FROM agent_commands WHERE command_id = ?1",
            [command_id.as_bytes().as_slice()],
            |row| Ok((row.get(0)?, row.get(1)?)),
        )?;
        if stored_digest.as_slice() != canonical_command_sha256.as_slice() {
            return Err(JournalError::CommandIdConflict);
        }
        let state = CommandState::parse(&state).ok_or(JournalError::CorruptState)?;
        transaction.commit()?;
        Ok(AcceptOutcome::Duplicate { state })
    }

    fn transition(
        &self,
        command_id: Uuid,
        next_state: CommandState,
        changed_at_unix_ms: u64,
    ) -> Result<(), JournalError> {
        let mut connection = self
            .connection
            .lock()
            .map_err(|_| JournalError::CorruptState)?;
        let transaction = connection.transaction_with_behavior(TransactionBehavior::Immediate)?;
        let raw_state: Option<String> = transaction
            .query_row(
                "SELECT state FROM agent_commands WHERE command_id = ?1",
                [command_id.as_bytes().as_slice()],
                |row| row.get(0),
            )
            .optional()?;
        let current = raw_state
            .ok_or(JournalError::UnknownCommand)
            .and_then(|state| CommandState::parse(&state).ok_or(JournalError::CorruptState))?;
        if !current.can_transition_to(next_state) {
            return Err(JournalError::InvalidTransition);
        }
        let changed_at =
            i64::try_from(changed_at_unix_ms).map_err(|_| JournalError::CorruptState)?;
        transaction.execute(
            "UPDATE agent_commands SET state = ?2, changed_at_unix_ms = ?3 WHERE command_id = ?1",
            params![
                command_id.as_bytes().as_slice(),
                next_state.as_str(),
                changed_at
            ],
        )?;
        transaction.commit()?;
        Ok(())
    }

    fn get_state(&self, command_id: Uuid) -> Result<Option<CommandState>, JournalError> {
        let connection = self
            .connection
            .lock()
            .map_err(|_| JournalError::CorruptState)?;
        Self::read_state(&connection, command_id)
    }

    fn mark_interrupted_unknown(&self, changed_at_unix_ms: u64) -> Result<usize, JournalError> {
        let connection = self
            .connection
            .lock()
            .map_err(|_| JournalError::CorruptState)?;
        let changed_at =
            i64::try_from(changed_at_unix_ms).map_err(|_| JournalError::CorruptState)?;
        let changed = connection.execute(
            "UPDATE agent_commands SET state = 'UNKNOWN',
                changed_at_unix_ms = MAX(changed_at_unix_ms, ?1)
             WHERE state IN ('ACCEPTED', 'RUNNING')",
            [changed_at],
        )?;
        Ok(changed)
    }
}

#[cfg(test)]
mod tests {
    use tempfile::tempdir;
    use uuid::Uuid;

    use super::SqliteCommandJournal;
    use crate::features::agents::commands::{
        application::ports::{AcceptOutcome, CommandJournal, JournalError},
        domain::CommandState,
    };

    #[test]
    fn persists_acceptance_and_deduplicates_after_reopen() {
        let directory = tempdir().expect("temp directory");
        let path = directory.path().join("state.sqlite3");
        let command_id = Uuid::from_u128(7);
        {
            let journal = SqliteCommandJournal::open(&path, 2).expect("open journal");
            assert_eq!(
                journal
                    .accept(command_id, [9; 32], 100, 10)
                    .expect("accept command"),
                AcceptOutcome::Accepted,
            );
        }
        let journal = SqliteCommandJournal::open(&path, 2).expect("reopen journal");
        assert_eq!(
            journal
                .accept(command_id, [9; 32], 100, 20)
                .expect("deduplicate replay"),
            AcceptOutcome::Duplicate {
                state: CommandState::Accepted
            },
        );
    }

    #[test]
    fn refuses_a_command_id_reused_for_different_signed_content() {
        let directory = tempdir().expect("temp directory");
        let journal = SqliteCommandJournal::open(&directory.path().join("state.sqlite3"), 2)
            .expect("open journal");
        let command_id = Uuid::from_u128(10);
        journal
            .accept(command_id, [1; 32], 100, 10)
            .expect("accept command");
        assert!(matches!(
            journal.accept(command_id, [2; 32], 100, 10),
            Err(JournalError::CommandIdConflict)
        ));
    }

    #[test]
    fn restart_marks_nonterminal_acceptance_unknown_and_rejects_blind_retry() {
        let directory = tempdir().expect("temp directory");
        let path = directory.path().join("state.sqlite3");
        let command_id = Uuid::from_u128(8);
        {
            let journal = SqliteCommandJournal::open(&path, 2).expect("open journal");
            journal
                .accept(command_id, [8; 32], 100, 10)
                .expect("accept command");
            journal
                .transition(command_id, CommandState::Running, 11)
                .expect("mark running");
        }
        let journal = SqliteCommandJournal::open(&path, 2).expect("reopen journal");
        assert_eq!(
            journal
                .mark_interrupted_unknown(20)
                .expect("mark interrupted"),
            1
        );
        assert_eq!(
            journal.get_state(command_id).expect("read state"),
            Some(CommandState::Unknown)
        );
        assert!(matches!(
            journal.transition(command_id, CommandState::Running, 12),
            Err(JournalError::InvalidTransition)
        ));
    }

    #[test]
    fn refuses_non_monotonic_terminal_state_transitions() {
        let directory = tempdir().expect("temp directory");
        let journal = SqliteCommandJournal::open(&directory.path().join("state.sqlite3"), 2)
            .expect("open journal");
        let command_id = Uuid::from_u128(9);
        journal
            .accept(command_id, [9; 32], 100, 10)
            .expect("accept command");
        journal
            .transition(command_id, CommandState::Running, 11)
            .expect("mark running");
        journal
            .transition(command_id, CommandState::Succeeded, 12)
            .expect("mark succeeded");
        assert!(matches!(
            journal.transition(command_id, CommandState::Running, 13),
            Err(JournalError::InvalidTransition)
        ));
    }

    #[test]
    fn refuses_new_acceptance_when_the_durable_pending_queue_is_full() {
        let directory = tempdir().expect("temp directory");
        let journal = SqliteCommandJournal::open(&directory.path().join("state.sqlite3"), 1)
            .expect("open journal");
        journal
            .accept(Uuid::from_u128(11), [11; 32], 100, 10)
            .expect("accept first command");
        assert!(matches!(
            journal.accept(Uuid::from_u128(12), [12; 32], 100, 11),
            Err(JournalError::QueueFull)
        ));
    }
}
