use deadpool_postgres::{Pool, Transaction};
use sha2::{Digest, Sha256};
use thiserror::Error;

const LOCK_CLASS_ID: i32 = 0x4149_4F50;
const LOCK_OBJECT_ID: i32 = 0x5343_484D;
const LAST_JAVA_VERSION: i32 = 4;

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
    Migration {
        version: 5,
        script: "V5__recurrent_incident_cycles.sql",
        sql: include_str!("../../migrations/V5__recurrent_incident_cycles.sql"),
    },
    Migration {
        version: 6,
        script: "V6__hybrid_diagnosis_evidence.sql",
        sql: include_str!("../../migrations/V6__hybrid_diagnosis_evidence.sql"),
    },
    Migration {
        version: 7,
        script: "V7__recovery_dispatch_audit.sql",
        sql: include_str!("../../migrations/V7__recovery_dispatch_audit.sql"),
    },
    Migration {
        version: 8,
        script: "V8__audit_recovery_denials.sql",
        sql: include_str!("../../migrations/V8__audit_recovery_denials.sql"),
    },
    Migration {
        version: 9,
        script: "V9__supervised_applications_and_secrets.sql",
        sql: include_str!("../../migrations/V9__supervised_applications_and_secrets.sql"),
    },
    Migration {
        version: 10,
        script: "V10__application_accent_color.sql",
        sql: include_str!("../../migrations/V10__application_accent_color.sql"),
    },
    Migration {
        version: 11,
        script: "V11__session_device_metadata.sql",
        sql: include_str!("../../migrations/V11__session_device_metadata.sql"),
    },
    Migration {
        version: 12,
        script: "V12__application_refresh_interval_range.sql",
        sql: include_str!("../../migrations/V12__application_refresh_interval_range.sql"),
    },
    Migration {
        version: 13,
        script: "V13__custom_rules.sql",
        sql: include_str!("../../migrations/V13__custom_rules.sql"),
    },
    Migration {
        version: 14,
        script: "V14__service_recovery_log.sql",
        sql: include_str!("../../migrations/V14__service_recovery_log.sql"),
    },
    Migration {
        version: 15,
        script: "V15__user_profile_fields.sql",
        sql: include_str!("../../migrations/V15__user_profile_fields.sql"),
    },
    Migration {
        version: 16,
        script: "V16__app_feedback.sql",
        sql: include_str!("../../migrations/V16__app_feedback.sql"),
    },
    Migration {
        version: 17,
        script: "V17__app_feedback_category.sql",
        sql: include_str!("../../migrations/V17__app_feedback_category.sql"),
    },
    Migration {
        version: 18,
        script: "V18__application_warmup_history.sql",
        sql: include_str!("../../migrations/V18__application_warmup_history.sql"),
    },
    Migration {
        version: 19,
        script: "V19__developer_role_and_audit_log.sql",
        sql: include_str!("../../migrations/V19__developer_role_and_audit_log.sql"),
    },
    Migration {
        version: 20,
        script: "V20__metric_history_rollups.sql",
        sql: include_str!("../../migrations/V20__metric_history_rollups.sql"),
    },
    Migration {
        version: 21,
        script: "V21__user_module_permissions.sql",
        sql: include_str!("../../migrations/V21__user_module_permissions.sql"),
    },
    Migration {
        version: 22,
        script: "V22__role_module_permissions.sql",
        sql: include_str!("../../migrations/V22__role_module_permissions.sql"),
    },
    Migration {
        version: 23,
        script: "V23__operator_default_without_settings.sql",
        sql: include_str!("../../migrations/V23__operator_default_without_settings.sql"),
    },
    Migration {
        version: 24,
        script: "V24__ml_training_samples_run_id.sql",
        sql: include_str!("../../migrations/V24__ml_training_samples_run_id.sql"),
    },
    Migration {
        version: 25,
        script: "V25__multi_tenant_oauth_billing.sql",
        sql: include_str!("../../migrations/V25__multi_tenant_oauth_billing.sql"),
    },
    Migration {
        version: 26,
        script: "V26__security_encrypted_secrets.sql",
        sql: include_str!("../../migrations/V26__security_encrypted_secrets.sql"),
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
    #[error("database migration history is missing a version before {version}")]
    NonSequentialHistory { version: i32 },
    #[error("Flyway history does not match the supported Java AIOps migrations")]
    IncompatibleFlywayHistory,
    #[error("database schema does not match the AIOps runtime contract")]
    SchemaMismatch,
}

/// Applies all pending migrations and their ledger records in one transaction.
/// The transaction lock is released even if startup is cancelled or fails.
pub async fn apply(pool: &Pool) -> Result<(), MigrationError> {
    let mut client = pool.get().await.map_err(|_| MigrationError::Storage)?;
    let transaction = client
        .transaction()
        .await
        .map_err(|_| MigrationError::Storage)?;
    transaction
        .query_one(
            "SELECT pg_advisory_xact_lock($1, $2)",
            &[&LOCK_CLASS_ID, &LOCK_OBJECT_ID],
        )
        .await
        .map_err(|_| MigrationError::Storage)?;
    apply_locked(&transaction).await?;
    transaction
        .commit()
        .await
        .map_err(|_| MigrationError::Storage)
}

async fn apply_locked(ledger: &Transaction<'_>) -> Result<(), MigrationError> {
    ledger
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

    let rows = ledger
        .query(
            "SELECT version, script, checksum FROM aiops.schema_migrations ORDER BY version",
            &[],
        )
        .await
        .map_err(|_| MigrationError::Storage)?;

    let mut applied_versions = Vec::with_capacity(MIGRATIONS.len());
    for row in rows {
        let version: i32 = row
            .try_get("version")
            .map_err(|_| MigrationError::Storage)?;
        let script: String = row.try_get("script").map_err(|_| MigrationError::Storage)?;
        let checksum: String = row
            .try_get("checksum")
            .map_err(|_| MigrationError::Storage)?;
        let Some(migration) = MIGRATIONS.iter().find(|item| item.version == version) else {
            return Err(MigrationError::UnknownAppliedVersion { version });
        };
        if MIGRATIONS
            .get(applied_versions.len())
            .map(|item| item.version)
            != Some(version)
        {
            return Err(MigrationError::NonSequentialHistory { version });
        }
        if migration.script != script || migration_checksum(migration.sql) != checksum.trim() {
            return Err(MigrationError::ChecksumMismatch { version });
        }
        applied_versions.push(version);
    }
    if applied_versions.is_empty() {
        applied_versions = import_flyway_history(ledger).await?;
    }

    for migration in MIGRATIONS {
        if applied_versions.contains(&migration.version) {
            continue;
        }

        ledger
            .batch_execute(migration.sql)
            .await
            .map_err(|_| MigrationError::Storage)?;
        record_migration(ledger, migration).await?;
    }

    validate_schema(ledger).await?;

    Ok(())
}

async fn validate_schema(tx: &Transaction<'_>) -> Result<(), MigrationError> {
    use deadpool_postgres::tokio_postgres::types::Type;

    let checks: &[(&str, &[Type])] = &[
        (
            "SELECT id,username,normalized_username,password_hash,role,active,created_at FROM aiops.aiops_users LIMIT 0",
            &[
                Type::UUID,
                Type::VARCHAR,
                Type::VARCHAR,
                Type::VARCHAR,
                Type::VARCHAR,
                Type::BOOL,
                Type::TIMESTAMPTZ,
            ],
        ),
        (
            "SELECT id,consumed FROM aiops.auth_bootstrap_guard LIMIT 0",
            &[Type::INT2, Type::BOOL],
        ),
        (
            "SELECT id,approver_id,target_id,incident_id,action,issued_at_ms,expires_at_ms,revoked_at_ms,consumed_command_id FROM aiops.recovery_approvals LIMIT 0",
            &[
                Type::UUID,
                Type::UUID,
                Type::UUID,
                Type::UUID,
                Type::INT2,
                Type::INT8,
                Type::INT8,
                Type::INT8,
                Type::UUID,
            ],
        ),
        (
            "SELECT command_id,reservation_id,target_id,incident_id,correlation_id,actor_id,approval_id,action,policy_version,command_sha256,issued_at_ms,expires_at_ms,reserved_at_ms,changed_at_ms,state,acknowledged_at_ms,verification_evidence FROM aiops.recovery_dispatches LIMIT 0",
            &[
                Type::UUID,
                Type::UUID,
                Type::UUID,
                Type::UUID,
                Type::UUID,
                Type::UUID,
                Type::UUID,
                Type::INT2,
                Type::INT8,
                Type::BYTEA,
                Type::INT8,
                Type::INT8,
                Type::INT8,
                Type::INT8,
                Type::VARCHAR,
                Type::INT8,
                Type::JSONB,
            ],
        ),
        (
            "SELECT id,command_id,actor_id,actor_role,incident_id,target_id,correlation_id,event_type,occurred_at_ms,details,approval_id FROM aiops.recovery_audit_events LIMIT 0",
            &[
                Type::UUID,
                Type::UUID,
                Type::UUID,
                Type::VARCHAR,
                Type::UUID,
                Type::UUID,
                Type::UUID,
                Type::VARCHAR,
                Type::INT8,
                Type::JSONB,
                Type::UUID,
            ],
        ),
        (
            "SELECT id,event_type,actor_type,actor_id,subject_id,correlation_id,occurred_at FROM aiops.audit_events LIMIT 0",
            &[
                Type::UUID,
                Type::VARCHAR,
                Type::VARCHAR,
                Type::UUID,
                Type::UUID,
                Type::UUID,
                Type::TIMESTAMPTZ,
            ],
        ),
        (
            "SELECT id,family_id,token_hash,user_id,issued_at,expires_at,consumed_at,revoked_at FROM aiops.refresh_tokens LIMIT 0",
            &[
                Type::UUID,
                Type::UUID,
                Type::VARCHAR,
                Type::UUID,
                Type::TIMESTAMPTZ,
                Type::TIMESTAMPTZ,
                Type::TIMESTAMPTZ,
                Type::TIMESTAMPTZ,
            ],
        ),
        (
            "SELECT id FROM aiops.user_admin_mutation_guard LIMIT 0",
            &[Type::INT2],
        ),
        (
            "SELECT id,fingerprint,correlation_id,service_id,severity,status,title,probable_cause,confidence,evidence_summary,first_observed_at,last_observed_at,resolved_at FROM aiops.ops_incidents LIMIT 0",
            &[
                Type::UUID,
                Type::VARCHAR,
                Type::UUID,
                Type::VARCHAR,
                Type::VARCHAR,
                Type::VARCHAR,
                Type::VARCHAR,
                Type::VARCHAR,
                Type::FLOAT8,
                Type::VARCHAR,
                Type::TIMESTAMPTZ,
                Type::TIMESTAMPTZ,
                Type::TIMESTAMPTZ,
            ],
        ),
        (
            "SELECT id,incident_id,correlation_id,event_type,summary,occurred_at FROM aiops.ops_incident_events LIMIT 0",
            &[
                Type::UUID,
                Type::UUID,
                Type::UUID,
                Type::VARCHAR,
                Type::VARCHAR,
                Type::TIMESTAMPTZ,
            ],
        ),
        (
            "SELECT event_id,user_id,read_at FROM aiops.ops_notification_reads LIMIT 0",
            &[Type::UUID, Type::UUID, Type::TIMESTAMPTZ],
        ),
        (
            "SELECT id,incident_id,window_start,window_end,model_sha256,evidence,event_id,created_at FROM aiops.ops_diagnosis_evidence LIMIT 0",
            &[
                Type::UUID,
                Type::UUID,
                Type::TIMESTAMPTZ,
                Type::TIMESTAMPTZ,
                Type::TEXT,
                Type::JSONB,
                Type::UUID,
                Type::TIMESTAMPTZ,
            ],
        ),
        (
            "SELECT id,slug,name,description,environment,enabled,prometheus_base_url,scrape_interval_seconds,http5xx_rate_threshold,latency_p95_ms_threshold,cpu_usage_threshold,memory_usage_threshold,stale_after_seconds,created_at,updated_at FROM aiops.supervised_applications LIMIT 0",
            &[
                Type::UUID,
                Type::VARCHAR,
                Type::VARCHAR,
                Type::VARCHAR,
                Type::VARCHAR,
                Type::BOOL,
                Type::VARCHAR,
                Type::INT4,
                Type::FLOAT8,
                Type::FLOAT8,
                Type::FLOAT8,
                Type::FLOAT8,
                Type::INT4,
                Type::TIMESTAMPTZ,
                Type::TIMESTAMPTZ,
            ],
        ),
        (
            "SELECT id,application_id,service_key,display_name,kind,base_url,health_path,metrics_path,depends_on,created_at,updated_at FROM aiops.supervised_application_services LIMIT 0",
            &[
                Type::UUID,
                Type::UUID,
                Type::VARCHAR,
                Type::VARCHAR,
                Type::VARCHAR,
                Type::VARCHAR,
                Type::VARCHAR,
                Type::VARCHAR,
                Type::JSONB,
                Type::TIMESTAMPTZ,
                Type::TIMESTAMPTZ,
            ],
        ),
        (
            "SELECT id,application_id,secret_key,description,ciphertext,nonce,masked_preview,key_version,created_at,updated_at FROM aiops.supervised_application_secrets LIMIT 0",
            &[
                Type::UUID,
                Type::UUID,
                Type::VARCHAR,
                Type::VARCHAR,
                Type::BYTEA,
                Type::BYTEA,
                Type::VARCHAR,
                Type::INT4,
                Type::TIMESTAMPTZ,
                Type::TIMESTAMPTZ,
            ],
        ),
    ];
    for (query, expected) in checks {
        let statement = tx
            .prepare(query)
            .await
            .map_err(|_| MigrationError::SchemaMismatch)?;
        if statement
            .columns()
            .iter()
            .map(|column| column.type_())
            .ne(expected.iter())
        {
            return Err(MigrationError::SchemaMismatch);
        }
    }
    let valid_index: bool = tx
        .query_one(
            "SELECT EXISTS (
            SELECT 1 FROM pg_index i
            JOIN pg_attribute a ON a.attrelid = i.indrelid AND a.attnum = i.indkey[0]
            WHERE i.indexrelid = to_regclass('aiops.ux_ops_incidents_active_fingerprint')
              AND i.indrelid = to_regclass('aiops.ops_incidents')
              AND i.indisunique AND i.indisvalid AND i.indisready
              AND i.indnkeyatts = 1 AND a.attname = 'fingerprint'
              AND i.indpred IS NOT NULL
        )",
            &[],
        )
        .await
        .map_err(|_| MigrationError::SchemaMismatch)?
        .get(0);
    if !valid_index {
        return Err(MigrationError::SchemaMismatch);
    }
    Ok(())
}

async fn import_flyway_history(tx: &Transaction<'_>) -> Result<Vec<i32>, MigrationError> {
    let exists: bool = tx
        .query_one(
            "SELECT to_regclass('aiops.flyway_schema_history') IS NOT NULL",
            &[],
        )
        .await
        .map_err(|_| MigrationError::Storage)?
        .try_get(0)
        .map_err(|_| MigrationError::Storage)?;
    if !exists {
        return Ok(Vec::new());
    }

    // Cutover assumes the Java server is stopped. This prevents concurrent edits
    // to the legacy ledger during the import transaction itself.
    tx.batch_execute("LOCK TABLE aiops.flyway_schema_history IN SHARE MODE")
        .await
        .map_err(|_| MigrationError::Storage)?;
    let rows = tx
        .query(
            "SELECT installed_rank, version, type, script, checksum, success
             FROM aiops.flyway_schema_history ORDER BY installed_rank LIMIT $1",
            &[&(i64::from(LAST_JAVA_VERSION) + 2)],
        )
        .await
        .map_err(|_| MigrationError::Storage)?;

    let mut applied = Vec::new();
    for row in rows {
        let rank: i32 = row
            .try_get("installed_rank")
            .map_err(|_| MigrationError::Storage)?;
        let version: Option<String> = row
            .try_get("version")
            .map_err(|_| MigrationError::Storage)?;
        let kind: &str = row.try_get("type").map_err(|_| MigrationError::Storage)?;
        let success: bool = row
            .try_get("success")
            .map_err(|_| MigrationError::Storage)?;
        if rank == 0 && version.is_none() && kind == "SCHEMA" && success {
            continue;
        }

        let script: &str = row.try_get("script").map_err(|_| MigrationError::Storage)?;
        let checksum: Option<i32> = row
            .try_get("checksum")
            .map_err(|_| MigrationError::Storage)?;
        let migration = MIGRATIONS
            .get(applied.len())
            .filter(|migration| migration.version <= LAST_JAVA_VERSION)
            .ok_or(MigrationError::IncompatibleFlywayHistory)?;
        if kind != "SQL"
            || !success
            || version.as_deref() != Some(migration.version.to_string().as_str())
            || script != migration.script
            || checksum != Some(flyway_checksum(migration.sql))
        {
            return Err(MigrationError::IncompatibleFlywayHistory);
        }
        record_migration(tx, migration).await?;
        applied.push(migration.version);
    }
    Ok(applied)
}

async fn record_migration(
    tx: &Transaction<'_>,
    migration: &Migration,
) -> Result<(), MigrationError> {
    let checksum = migration_checksum(migration.sql);
    tx.execute(
        "INSERT INTO aiops.schema_migrations (version, script, checksum) VALUES ($1, $2, $3)",
        &[&migration.version, &migration.script, &checksum],
    )
    .await
    .map_err(|_| MigrationError::Storage)?;
    Ok(())
}

fn flyway_checksum(sql: &str) -> i32 {
    // Flyway hashes UTF-8 line contents with CRC-32, omitting BOM and line endings.
    let mut crc = u32::MAX;
    for byte in sql
        .trim_start_matches('\u{feff}')
        .bytes()
        .filter(|byte| !matches!(byte, b'\r' | b'\n'))
    {
        crc ^= u32::from(byte);
        for _ in 0..8 {
            let mask = 0_u32.wrapping_sub(crc & 1);
            crc = (crc >> 1) ^ (0xEDB8_8320 & mask);
        }
    }
    !crc as i32
}

fn migration_checksum(sql: &str) -> String {
    hex::encode(Sha256::digest(sql.as_bytes()))
}
