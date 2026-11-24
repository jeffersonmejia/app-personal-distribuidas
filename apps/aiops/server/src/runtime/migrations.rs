use deadpool_postgres::{Object, Pool};
use sha2::{Digest, Sha256};
use thiserror::Error;

const LOCK_CLASS_ID: i32 = 0x4149_4F50;
const LOCK_OBJECT_ID: i32 = 0x5343_484D;

struct Migration {
    version: i32,
    script: &'static str,
    sql: &'static str,
}

const MIGRATIONS: &[Migration] = &[
    Migration {
        version: 1,
        script: "V1__aiops_auth_foundation.sql",
        sql: include_str!("../../migrations/V1__aiops_auth_foundation.sql"),
    },
    Migration {
        version: 2,
        script: "V2__refresh_token_families.sql",
        sql: include_str!("../../migrations/V2__refresh_token_families.sql"),
    },
    Migration {
        version: 3,
        script: "V3__serialize_user_administration.sql",
        sql: include_str!("../../migrations/V3__serialize_user_administration.sql"),
    },
    Migration {
        version: 4,
        script: "V4__incident_observability.sql",
        sql: include_str!("../../migrations/V4__incident_observability.sql"),
    },
];

#[derive(Debug, Error, Eq, PartialEq)]
pub enum MigrationError {
    #[error("database migration storage operation failed")]
    Storage,
    #[error("applied migration {version} does not match the checked-in SQL")]
    ChecksumMismatch { version: i32 },
    #[error("database contains unknown migration version {version}")]
    UnknownAppliedVersion { version: i32 },
    #[error("database migration lock could not be released")]
    LockRelease,
}

/// Applies the checked-in AIOps migrations under one PostgreSQL session lock.
/// Every migration and its ledger record commit atomically; drift fails closed.
pub async fn apply(pool: &Pool) -> Result<(), MigrationError> {
    let mut client = pool.get().await.map_err(|_| MigrationError::Storage)?;
    client
        .query_one(
            "SELECT pg_advisory_lock($1, $2)",
            &[&LOCK_CLASS_ID, &LOCK_OBJECT_ID],
        )
        .await
        .map_err(|_| MigrationError::Storage)?;

    let result = apply_locked(&mut client).await;
    let unlocked = client
        .query_one(
            "SELECT pg_advisory_unlock($1, $2)",
            &[&LOCK_CLASS_ID, &LOCK_OBJECT_ID],
        )
        .await
        .ok()
        .and_then(|row| row.try_get::<_, bool>(0).ok())
        .unwrap_or(false);

    if !unlocked {
        return Err(MigrationError::LockRelease);
    }
    result
}

async fn apply_locked(client: &mut Object) -> Result<(), MigrationError> {
    client
        .batch_execute(
            "CREATE SCHEMA IF NOT EXISTS aiops;
             CREATE TABLE IF NOT EXISTS aiops.schema_migrations (
                 version INTEGER PRIMARY KEY,
                 script TEXT NOT NULL,
                 checksum CHAR(64) NOT NULL,
                 installed_at TIMESTAMPTZ NOT NULL DEFAULT now()
             );",
        )
        .await
        .map_err(|_| MigrationError::Storage)?;

    let rows = client
        .query(
            "SELECT version, script, checksum FROM aiops.schema_migrations ORDER BY version",
            &[],
        )
        .await
        .map_err(|_| MigrationError::Storage)?;

    for row in &rows {
        let version: i32 = row
            .try_get("version")
            .map_err(|_| MigrationError::Storage)?;
        let script: String = row.try_get("script").map_err(|_| MigrationError::Storage)?;
        let checksum: String = row
            .try_get("checksum")
            .map_err(|_| MigrationError::Storage)?;
        let Some(migration) = MIGRATIONS
            .iter()
            .find(|migration| migration.version == version)
        else {
            return Err(MigrationError::UnknownAppliedVersion { version });
        };
        if migration.script != script || migration_checksum(migration.sql) != checksum.trim() {
            return Err(MigrationError::ChecksumMismatch { version });
        }
    }

    for migration in MIGRATIONS {
        if rows
            .iter()
            .any(|row| row.try_get::<_, i32>("version").ok() == Some(migration.version))
        {
            continue;
        }

        let mut transaction = client
            .transaction()
            .await
            .map_err(|_| MigrationError::Storage)?;
        transaction
            .batch_execute(migration.sql)
            .await
            .map_err(|_| MigrationError::Storage)?;
        let checksum = migration_checksum(migration.sql);
        transaction
            .execute(
                "INSERT INTO aiops.schema_migrations (version, script, checksum) VALUES ($1, $2, $3)",
                &[&migration.version, &migration.script, &checksum],
            )
            .await
            .map_err(|_| MigrationError::Storage)?;
        transaction
            .commit()
            .await
            .map_err(|_| MigrationError::Storage)?;
    }

    Ok(())
}

fn migration_checksum(sql: &str) -> String {
    hex::encode(Sha256::digest(sql.as_bytes()))
}
