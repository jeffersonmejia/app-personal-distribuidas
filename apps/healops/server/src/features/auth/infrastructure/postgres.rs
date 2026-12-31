use std::collections::HashMap;

use async_trait::async_trait;
use deadpool_postgres::{Pool, Transaction};
use uuid::Uuid;

use crate::features::auth::{
    application::ports::{
        ActiveSessionRecord, AioPsUserAdministration, InitialAdministratorRepository, NewAioPsUser,
        RefreshTokenRepository, UserAuthenticator,
    },
    domain::{
        AioPsRole, AuthError, AuthenticatedUser, ManagedAioPsUser, NewAdministrator,
        RefreshRotation, RoleModulePermissions,
    },
};

#[derive(Clone)]
pub struct PostgresAuthRepository {
    pool: Pool,
}

impl PostgresAuthRepository {
    pub fn new(pool: Pool) -> Self {
        Self { pool }
    }

    pub async fn purge_expired_audit_events(&self) -> Result<u64, AuthError> {
        self.client()
            .await?
            .execute(
                "DELETE FROM aiops.audit_events
                 WHERE occurred_at < statement_timestamp() - interval '8760 hours'",
                &[],
            )
            .await
            .map_err(|_| AuthError::Storage)
    }

    async fn client(&self) -> Result<deadpool_postgres::Object, AuthError> {
        self.pool.get().await.map_err(|_| AuthError::Storage)
    }
}

fn role_from_db(value: &str) -> Result<AioPsRole, AuthError> {
    match value {
        "ADMIN" => Ok(AioPsRole::Admin),
        "DESARROLLADOR" => Ok(AioPsRole::Desarrollador),
        "OPERADOR" => Ok(AioPsRole::Operador),
        _ => Err(AuthError::Storage),
    }
}

fn role_to_db(role: AioPsRole) -> &'static str {
    match role {
        AioPsRole::Admin => "ADMIN",
        AioPsRole::Desarrollador => "DESARROLLADOR",
        AioPsRole::Operador => "OPERADOR",
    }
}

fn millis(value: u64) -> Result<f64, AuthError> {
    if value > i64::MAX as u64 {
        return Err(AuthError::Storage);
    }
    Ok(value as f64 / 1000.0)
}

fn audit_sql() -> &'static str {
    "INSERT INTO aiops.audit_events (id,event_type,actor_type,actor_id,subject_id,correlation_id,occurred_at) VALUES ($1,$2,$3,$4,$5,$6,to_timestamp($7))"
}

async fn role_permissions_in_tx(
    tx: &Transaction<'_>,
    role: AioPsRole,
) -> Result<Vec<String>, AuthError> {
    let row = tx
        .query_opt(
            "SELECT module_permissions FROM aiops.role_module_permissions WHERE role = $1",
            &[&role_to_db(role)],
        )
        .await
        .map_err(|_| AuthError::Storage)?;
    Ok(row
        .map(|r| r.get::<_, Vec<String>>(0))
        .unwrap_or_else(|| role.default_module_permissions()))
}

#[async_trait]
impl InitialAdministratorRepository for PostgresAuthRepository {
    async fn create_if_not_initialized(
        &self,
        administrator: NewAdministrator,
        correlation_id: Uuid,
    ) -> Result<(), AuthError> {
        let mut client = self.client().await?;
        let tx = client.transaction().await.map_err(|_| AuthError::Storage)?;
        let guard = tx
            .query_opt(
                "SELECT consumed FROM aiops.auth_bootstrap_guard WHERE id=1 FOR UPDATE",
                &[],
            )
            .await
            .map_err(|_| AuthError::Storage)?;
        if guard.is_none() || guard.as_ref().is_some_and(|row| row.get::<_, bool>(0)) {
            return Err(AuthError::BootstrapAlreadyUsed);
        }
        tx.execute("INSERT INTO aiops.aiops_users (id,username,normalized_username,password_hash,role,active,created_at) VALUES ($1,$2,$3,$4,'ADMIN',TRUE,to_timestamp($5))", &[&administrator.id,&administrator.username,&administrator.normalized_username,&administrator.password_hash,&millis(administrator.created_at_unix_ms)?]).await.map_err(|_| AuthError::Storage)?;
        tx.execute(
            audit_sql(),
            &[
                &Uuid::new_v4(),
                &"AIOPS_ADMIN_BOOTSTRAPPED",
                &"SYSTEM_BOOTSTRAP",
                &Option::<Uuid>::None,
                &administrator.id,
                &correlation_id,
                &millis(administrator.created_at_unix_ms)?,
            ],
        )
        .await
        .map_err(|_| AuthError::Storage)?;
        tx.execute(
            "UPDATE aiops.auth_bootstrap_guard SET consumed=TRUE WHERE id=1",
            &[],
        )
        .await
        .map_err(|_| AuthError::Storage)?;
        tx.commit().await.map_err(|_| AuthError::Storage)
    }
}

#[async_trait]
impl UserAuthenticator for PostgresAuthRepository {
    async fn authenticate(
        &self,
        username: &str,
        raw_password: &str,
    ) -> Result<Option<AuthenticatedUser>, AuthError> {
        let client = self.client().await?;
        let row = client
            .query_opt(
                "SELECT u.id, u.username, u.role, u.password_hash, rmp.module_permissions
                 FROM aiops.aiops_users u
                 LEFT JOIN aiops.role_module_permissions rmp ON rmp.role = u.role
                 WHERE u.normalized_username = $1 AND u.active = TRUE",
                &[&username.to_lowercase()],
            )
            .await
            .map_err(|_| AuthError::Storage)?;
        let Some(row) = row else {
            return Ok(None);
        };
        let password_hash: String = row.get(3);
        if !super::adapters::verify_password(raw_password, &password_hash).unwrap_or(false) {
            return Ok(None);
        }
        let role = role_from_db(row.get::<_, &str>(2))?;
        let module_permissions = row
            .get::<_, Option<Vec<String>>>(4)
            .unwrap_or_else(|| role.default_module_permissions());
        Ok(Some(AuthenticatedUser {
            id: row.get(0),
            username: row.get(1),
            role,
            module_permissions: Some(module_permissions),
        }))
    }
}

#[async_trait]
impl RefreshTokenRepository for PostgresAuthRepository {
    async fn create_family(
        &self,
        user_id: Uuid,
        token_hash: &str,
        issued_at_unix_ms: u64,
        expires_at_unix_ms: u64,
        correlation_id: Uuid,
    ) -> Result<(), AuthError> {
        let mut client = self.client().await?;
        let tx = client.transaction().await.map_err(|_| AuthError::Storage)?;
        let user = tx
            .query_opt(
                "SELECT id FROM aiops.aiops_users WHERE id=$1 AND active=TRUE FOR UPDATE",
                &[&user_id],
            )
            .await
            .map_err(|_| AuthError::Storage)?;
        if user.is_none() {
            return Err(AuthError::InvalidCredentials);
        }
        let issued = millis(issued_at_unix_ms)?;
        tx.execute("INSERT INTO aiops.refresh_tokens (id,family_id,token_hash,user_id,issued_at,expires_at) VALUES ($1,$2,$3,$4,to_timestamp($5),to_timestamp($6))", &[&Uuid::new_v4(),&Uuid::new_v4(),&token_hash,&user_id,&issued,&millis(expires_at_unix_ms)?]).await.map_err(|_| AuthError::Storage)?;
        tx.execute(
            audit_sql(),
            &[
                &Uuid::new_v4(),
                &"AIOPS_LOGIN_SUCCEEDED",
                &"USER",
                &Some(user_id),
                &user_id,
                &correlation_id,
                &issued,
            ],
        )
        .await
        .map_err(|_| AuthError::Storage)?;
        tx.commit().await.map_err(|_| AuthError::Storage)
    }

    async fn rotate(
        &self,
        current_token_hash: &str,
        replacement_token_hash: &str,
        issued_at_unix_ms: u64,
        replacement_expires_at_unix_ms: u64,
        correlation_id: Uuid,
    ) -> Result<RefreshRotation, AuthError> {
        let mut client = self.client().await?;
        let tx = client.transaction().await.map_err(|_| AuthError::Storage)?;
        let hint = tx
            .query_opt(
                "SELECT user_id FROM aiops.refresh_tokens WHERE token_hash=$1",
                &[&current_token_hash],
            )
            .await
            .map_err(|_| AuthError::Storage)?;
        let Some(hint) = hint else {
            tx.commit().await.map_err(|_| AuthError::Storage)?;
            return Ok(RefreshRotation::Invalid);
        };
        let user_id: Uuid = hint.get(0);
        let user = tx
            .query_opt(
                "SELECT u.id, u.username, u.role, u.active, rmp.module_permissions
                 FROM aiops.aiops_users u
                 LEFT JOIN aiops.role_module_permissions rmp ON rmp.role = u.role
                 WHERE u.id = $1
                 FOR UPDATE OF u",
                &[&user_id],
            )
            .await
            .map_err(|_| AuthError::Storage)?;
        let Some(token) = tx.query_opt("SELECT id,family_id,issued_at,(expires_at > to_timestamp($2)),(consumed_at IS NOT NULL),(revoked_at IS NOT NULL),user_agent,client_ip FROM aiops.refresh_tokens WHERE token_hash=$1 FOR UPDATE", &[&current_token_hash,&millis(issued_at_unix_ms)?]).await.map_err(|_| AuthError::Storage)? else { tx.commit().await.map_err(|_| AuthError::Storage)?; return Ok(RefreshRotation::Invalid); };
        let token_id: Uuid = token.get(0);
        let family_id: Uuid = token.get(1);
        let prev_user_agent: Option<String> = token.get(6);
        let prev_client_ip: Option<String> = token.get(7);
        let issued = millis(issued_at_unix_ms)?;
        if token.get::<_, bool>(4) {
            tx.execute("UPDATE aiops.refresh_tokens SET revoked_at=to_timestamp($2) WHERE family_id=$1 AND revoked_at IS NULL", &[&family_id,&issued]).await.map_err(|_| AuthError::Storage)?;
            tx.execute(
                audit_sql(),
                &[
                    &Uuid::new_v4(),
                    &"AIOPS_REFRESH_REUSE_DETECTED",
                    &"USER",
                    &Some(user_id),
                    &user_id,
                    &correlation_id,
                    &issued,
                ],
            )
            .await
            .map_err(|_| AuthError::Storage)?;
            tx.commit().await.map_err(|_| AuthError::Storage)?;
            return Ok(RefreshRotation::Reused);
        }
        let expires_later: bool = token.get(3);
        let revoked: bool = token.get(5);
        if revoked || !expires_later || user.as_ref().is_none_or(|row| !row.get::<_, bool>(3)) {
            tx.execute("UPDATE aiops.refresh_tokens SET revoked_at=to_timestamp($2) WHERE family_id=$1 AND revoked_at IS NULL", &[&family_id,&issued]).await.map_err(|_| AuthError::Storage)?;
            tx.commit().await.map_err(|_| AuthError::Storage)?;
            return Ok(RefreshRotation::Invalid);
        }
        tx.execute(
            "UPDATE aiops.refresh_tokens SET consumed_at=to_timestamp($2) WHERE id=$1",
            &[&token_id, &issued],
        )
        .await
        .map_err(|_| AuthError::Storage)?;
        tx.execute("INSERT INTO aiops.refresh_tokens (id,family_id,token_hash,user_id,issued_at,expires_at,user_agent,client_ip) VALUES ($1,$2,$3,$4,to_timestamp($5),to_timestamp($6),$7,$8)", &[&Uuid::new_v4(),&family_id,&replacement_token_hash,&user_id,&issued,&millis(replacement_expires_at_unix_ms)?,&prev_user_agent,&prev_client_ip]).await.map_err(|_| AuthError::Storage)?;
        tx.execute(
            audit_sql(),
            &[
                &Uuid::new_v4(),
                &"AIOPS_REFRESH_ROTATED",
                &"USER",
                &Some(user_id),
                &user_id,
                &correlation_id,
                &issued,
            ],
        )
        .await
        .map_err(|_| AuthError::Storage)?;
        let user = user.expect("validated active user");
        let role = role_from_db(user.get::<_, &str>(2))?;
        let module_permissions = user
            .get::<_, Option<Vec<String>>>(4)
            .unwrap_or_else(|| role.default_module_permissions());
        let authenticated = AuthenticatedUser {
            id: user_id,
            username: user.get(1),
            role,
            module_permissions: Some(module_permissions),
        };
        tx.commit().await.map_err(|_| AuthError::Storage)?;
        Ok(RefreshRotation::Rotated(authenticated))
    }

    async fn revoke_family(
        &self,
        token_hash: &str,
        revoked_at_unix_ms: u64,
        correlation_id: Uuid,
    ) -> Result<(), AuthError> {
        let mut client = self.client().await?;
        let tx = client.transaction().await.map_err(|_| AuthError::Storage)?;
        let row = tx
            .query_opt(
                "SELECT family_id,user_id FROM aiops.refresh_tokens WHERE token_hash=$1 FOR UPDATE",
                &[&token_hash],
            )
            .await
            .map_err(|_| AuthError::Storage)?;
        if let Some(row) = row {
            let family_id: Uuid = row.get(0);
            let user_id: Uuid = row.get(1);
            let revoked = millis(revoked_at_unix_ms)?;
            tx.execute("UPDATE aiops.refresh_tokens SET revoked_at=to_timestamp($2) WHERE family_id=$1 AND revoked_at IS NULL", &[&family_id,&revoked]).await.map_err(|_| AuthError::Storage)?;
            tx.execute(
                audit_sql(),
                &[
                    &Uuid::new_v4(),
                    &"AIOPS_REFRESH_FAMILY_REVOKED",
                    &"USER",
                    &Some(user_id),
                    &user_id,
                    &correlation_id,
                    &revoked,
                ],
            )
            .await
            .map_err(|_| AuthError::Storage)?;
        }
        tx.commit().await.map_err(|_| AuthError::Storage)
    }

    async fn record_session_metadata(
        &self,
        token_hash: &str,
        user_agent: Option<&str>,
        client_ip: Option<&str>,
    ) -> Result<(), AuthError> {
        let client = self.client().await?;
        client
            .execute(
                "UPDATE aiops.refresh_tokens SET user_agent=$2, client_ip=$3 WHERE token_hash=$1",
                &[&token_hash, &user_agent, &client_ip],
            )
            .await
            .map_err(|_| AuthError::Storage)?;
        Ok(())
    }

    async fn list_active_sessions(
        &self,
        user_id: Uuid,
        current_token_hash: Option<&str>,
    ) -> Result<Vec<ActiveSessionRecord>, AuthError> {
        let client = self.client().await?;
        let rows = client
            .query(
                "SELECT active.family_id,
                        to_char(MIN(all_t.issued_at) AT TIME ZONE 'UTC', 'YYYY-MM-DD\"T\"HH24:MI:SS\"Z\"') AS started_at,
                        to_char(MAX(active.issued_at) AT TIME ZONE 'UTC', 'YYYY-MM-DD\"T\"HH24:MI:SS\"Z\"') AS last_active_at,
                        to_char(MAX(active.expires_at) AT TIME ZONE 'UTC', 'YYYY-MM-DD\"T\"HH24:MI:SS\"Z\"') AS expires_at,
                        MAX(active.user_agent) AS user_agent,
                        MAX(active.client_ip) AS client_ip,
                        BOOL_OR(active.token_hash = $2) AS is_current
                 FROM aiops.refresh_tokens active
                 JOIN aiops.refresh_tokens all_t ON all_t.family_id = active.family_id
                 WHERE active.user_id = $1
                   AND active.revoked_at IS NULL
                   AND active.consumed_at IS NULL
                   AND active.expires_at > statement_timestamp()
                 GROUP BY active.family_id
                 ORDER BY BOOL_OR(active.token_hash = $2) DESC, MAX(active.issued_at) DESC",
                &[&user_id, &current_token_hash.unwrap_or("")],
            )
            .await
            .map_err(|_| AuthError::Storage)?;

        Ok(rows
            .into_iter()
            .map(|row| ActiveSessionRecord {
                family_id: row.get(0),
                started_at: row.get(1),
                last_active_at: row.get(2),
                expires_at: row.get(3),
                user_agent: row.get(4),
                client_ip: row.get(5),
                is_current: row.get(6),
            })
            .collect())
    }

    async fn revoke_session_family(
        &self,
        user_id: Uuid,
        family_id: Uuid,
        revoked_at_unix_ms: u64,
    ) -> Result<bool, AuthError> {
        let client = self.client().await?;
        let revoked = millis(revoked_at_unix_ms)?;
        let updated = client
            .execute(
                "UPDATE aiops.refresh_tokens
                 SET revoked_at = to_timestamp($3)
                 WHERE user_id = $1 AND family_id = $2 AND revoked_at IS NULL",
                &[&user_id, &family_id, &revoked],
            )
            .await
            .map_err(|_| AuthError::Storage)?;
        Ok(updated > 0)
    }
}

#[async_trait]
impl AioPsUserAdministration for PostgresAuthRepository {
    async fn is_user_active(&self, user_id: Uuid) -> Result<bool, AuthError> {
        let client = self.client().await?;
        let row = client
            .query_opt(
                "SELECT active FROM aiops.aiops_users WHERE id=$1",
                &[&user_id],
            )
            .await
            .map_err(|_| AuthError::Storage)?;
        Ok(row.is_some_and(|row| row.get(0)))
    }

    async fn list_users(&self) -> Result<Vec<ManagedAioPsUser>, AuthError> {
        let client = self.client().await?;
        let rows = client
            .query(
                "SELECT u.id,
                        u.username,
                        NULLIF(TRIM(CONCAT(COALESCE(u.first_names, ''), ' ', COALESCE(u.last_names, ''))), '') AS display_name,
                        u.role,
                        u.active,
                        (extract(epoch FROM u.created_at)*1000)::bigint AS created_at_ms,
                        rmp.module_permissions
                 FROM aiops.aiops_users u
                 LEFT JOIN aiops.role_module_permissions rmp ON rmp.role = u.role
                 ORDER BY u.active DESC,
                          CASE u.role
                            WHEN 'DESARROLLADOR' THEN 0
                            WHEN 'ADMIN' THEN 1
                            ELSE 2
                          END,
                          u.created_at ASC",
                &[],
            )
            .await
            .map_err(|_| AuthError::Storage)?;
        let mut users = Vec::with_capacity(rows.len());
        for row in rows {
            let role = role_from_db(row.get(3))?;
            let module_permissions = row
                .get::<_, Option<Vec<String>>>(6)
                .unwrap_or_else(|| role.default_module_permissions());
            users.push(ManagedAioPsUser {
                id: row.get(0),
                username: row.get(1),
                display_name: row.get(2),
                role,
                active: row.get(4),
                created_at_unix_ms: row.get::<_, i64>(5).max(0) as u64,
                module_permissions: Some(module_permissions),
            });
        }
        Ok(users)
    }

    async fn create_user(&self, user: NewAioPsUser) -> Result<ManagedAioPsUser, AuthError> {
        let NewAioPsUser {
            user_id,
            username,
            normalized_username,
            password_hash,
            role,
            actor_id,
            correlation_id,
            now_unix_ms,
        } = user;
        let mut client = self.client().await?;
        let tx = client.transaction().await.map_err(|_| AuthError::Storage)?;
        tx.query_opt(
            "SELECT id FROM aiops.user_admin_mutation_guard WHERE id=1 FOR UPDATE",
            &[],
        )
        .await
        .map_err(|_| AuthError::Storage)?
        .ok_or(AuthError::Storage)?;
        let now = millis(now_unix_ms)?;
        let result = tx.execute("INSERT INTO aiops.aiops_users (id,username,normalized_username,password_hash,role,active,created_at) VALUES ($1,$2,$3,$4,$5,TRUE,to_timestamp($6))", &[&user_id,&username,&normalized_username,&password_hash,&role_to_db(role),&now]).await;
        if let Err(error) = result {
            return Err(if error.code().is_some_and(|code| code.code() == "23505") {
                AuthError::UserAlreadyExists
            } else {
                AuthError::Storage
            });
        }
        tx.execute(
            audit_sql(),
            &[
                &Uuid::new_v4(),
                &"AIOPS_USER_CREATED",
                &"USER",
                &Some(actor_id),
                &user_id,
                &correlation_id,
                &now,
            ],
        )
        .await
        .map_err(|_| AuthError::Storage)?;
        let role_permissions = role_permissions_in_tx(&tx, role).await?;
        tx.commit().await.map_err(|_| AuthError::Storage)?;
        Ok(ManagedAioPsUser {
            id: user_id,
            username,
            display_name: None,
            role,
            active: true,
            created_at_unix_ms: now_unix_ms,
            module_permissions: Some(role_permissions),
        })
    }

    async fn deactivate_user(
        &self,
        user_id: Uuid,
        actor_id: Uuid,
        correlation_id: Uuid,
        now_unix_ms: u64,
    ) -> Result<ManagedAioPsUser, AuthError> {
        let mut client = self.client().await?;
        let tx = client.transaction().await.map_err(|_| AuthError::Storage)?;
        tx.query_opt(
            "SELECT id FROM aiops.user_admin_mutation_guard WHERE id=1 FOR UPDATE",
            &[],
        )
        .await
        .map_err(|_| AuthError::Storage)?
        .ok_or(AuthError::Storage)?;
        let row = tx
            .query_opt(
                "SELECT id,
                        username,
                        NULLIF(TRIM(CONCAT(COALESCE(first_names, ''), ' ', COALESCE(last_names, ''))), '') AS display_name,
                        role,
                        active,
                        (extract(epoch FROM created_at)*1000)::bigint,
                        module_permissions
                 FROM aiops.aiops_users
                 WHERE id=$1
                 FOR UPDATE",
                &[&user_id],
            )
            .await
            .map_err(|_| AuthError::Storage)?
            .ok_or(AuthError::UserNotFound)?;
        let role = role_from_db(row.get(3))?;
        let is_active: bool = row.get(4);
        if is_active && role.is_developer() {
            let dev_count: i64 = tx
                .query_one(
                    "SELECT count(*) FROM aiops.aiops_users WHERE active=TRUE AND role='DESARROLLADOR'",
                    &[],
                )
                .await
                .map_err(|_| AuthError::Storage)?
                .get(0);
            if dev_count <= 1 {
                return Err(AuthError::LastActiveDeveloper);
            }
        }
        if is_active && role.is_admin_or_dev() {
            let count: i64 = tx
                .query_one(
                    "SELECT count(*) FROM aiops.aiops_users WHERE active=TRUE AND role IN ('ADMIN', 'DESARROLLADOR')",
                    &[],
                )
                .await
                .map_err(|_| AuthError::Storage)?
                .get(0);
            if count <= 1 {
                return Err(AuthError::LastActiveAdministrator);
            }
        }
        let now = millis(now_unix_ms)?;
        tx.execute(
            "UPDATE aiops.aiops_users SET active=FALSE WHERE id=$1",
            &[&user_id],
        )
        .await
        .map_err(|_| AuthError::Storage)?;
        tx.execute("UPDATE aiops.refresh_tokens SET revoked_at=to_timestamp($2) WHERE user_id=$1 AND revoked_at IS NULL", &[&user_id,&now]).await.map_err(|_| AuthError::Storage)?;
        tx.execute(
            audit_sql(),
            &[
                &Uuid::new_v4(),
                &"AIOPS_USER_DEACTIVATED",
                &"USER",
                &Some(actor_id),
                &user_id,
                &correlation_id,
                &now,
            ],
        )
        .await
        .map_err(|_| AuthError::Storage)?;
        let role_permissions = role_permissions_in_tx(&tx, role).await?;
        tx.commit().await.map_err(|_| AuthError::Storage)?;
        Ok(ManagedAioPsUser {
            id: user_id,
            username: row.get(1),
            display_name: row.get(2),
            role,
            active: false,
            created_at_unix_ms: row.get::<_, i64>(5).max(0) as u64,
            module_permissions: Some(role_permissions),
        })
    }

    async fn update_user_role(
        &self,
        user_id: Uuid,
        new_role: AioPsRole,
        actor_id: Uuid,
        correlation_id: Uuid,
        now_unix_ms: u64,
    ) -> Result<ManagedAioPsUser, AuthError> {
        let mut client = self.client().await?;
        let tx = client.transaction().await.map_err(|_| AuthError::Storage)?;
        tx.query_opt(
            "SELECT id FROM aiops.user_admin_mutation_guard WHERE id=1 FOR UPDATE",
            &[],
        )
        .await
        .map_err(|_| AuthError::Storage)?
        .ok_or(AuthError::Storage)?;
        let row = tx
            .query_opt(
                "SELECT id,
                        username,
                        NULLIF(TRIM(CONCAT(COALESCE(first_names, ''), ' ', COALESCE(last_names, ''))), '') AS display_name,
                        role,
                        active,
                        (extract(epoch FROM created_at)*1000)::bigint,
                        module_permissions
                 FROM aiops.aiops_users
                 WHERE id=$1
                 FOR UPDATE",
                &[&user_id],
            )
            .await
            .map_err(|_| AuthError::Storage)?
            .ok_or(AuthError::UserNotFound)?;
        let current_role = role_from_db(row.get(3))?;
        let is_active: bool = row.get(4);
        if is_active && current_role.is_developer() && !new_role.is_developer() {
            let dev_count: i64 = tx
                .query_one(
                    "SELECT count(*) FROM aiops.aiops_users WHERE active=TRUE AND role='DESARROLLADOR'",
                    &[],
                )
                .await
                .map_err(|_| AuthError::Storage)?
                .get(0);
            if dev_count <= 1 {
                return Err(AuthError::LastActiveDeveloper);
            }
        }
        if is_active && current_role.is_admin_or_dev() && !new_role.is_admin_or_dev() {
            let admin_count: i64 = tx
                .query_one(
                    "SELECT count(*) FROM aiops.aiops_users WHERE active=TRUE AND role IN ('ADMIN', 'DESARROLLADOR')",
                    &[],
                )
                .await
                .map_err(|_| AuthError::Storage)?
                .get(0);
            if admin_count <= 1 {
                return Err(AuthError::LastActiveAdministrator);
            }
        }
        let now = millis(now_unix_ms)?;
        tx.execute(
            "UPDATE aiops.aiops_users SET role=$2 WHERE id=$1",
            &[&user_id, &role_to_db(new_role)],
        )
        .await
        .map_err(|_| AuthError::Storage)?;
        tx.execute(
            audit_sql(),
            &[
                &Uuid::new_v4(),
                &"AIOPS_USER_ROLE_UPDATED",
                &"USER",
                &Some(actor_id),
                &user_id,
                &correlation_id,
                &now,
            ],
        )
        .await
        .map_err(|_| AuthError::Storage)?;
        let role_permissions = role_permissions_in_tx(&tx, new_role).await?;
        tx.commit().await.map_err(|_| AuthError::Storage)?;
        Ok(ManagedAioPsUser {
            id: user_id,
            username: row.get(1),
            display_name: row.get(2),
            role: new_role,
            active: is_active,
            created_at_unix_ms: row.get::<_, i64>(5).max(0) as u64,
            module_permissions: Some(role_permissions),
        })
    }

    async fn set_user_active(
        &self,
        user_id: Uuid,
        active: bool,
        actor_id: Uuid,
        correlation_id: Uuid,
        now_unix_ms: u64,
    ) -> Result<ManagedAioPsUser, AuthError> {
        if !active && user_id == actor_id {
            return Err(AuthError::CannotDeactivateSelf);
        }
        let mut client = self.client().await?;
        let tx = client.transaction().await.map_err(|_| AuthError::Storage)?;
        tx.query_opt(
            "SELECT id FROM aiops.user_admin_mutation_guard WHERE id=1 FOR UPDATE",
            &[],
        )
        .await
        .map_err(|_| AuthError::Storage)?
        .ok_or(AuthError::Storage)?;
        let row = tx
            .query_opt(
                "SELECT id,
                        username,
                        NULLIF(TRIM(CONCAT(COALESCE(first_names, ''), ' ', COALESCE(last_names, ''))), '') AS display_name,
                        role,
                        active,
                        (extract(epoch FROM created_at)*1000)::bigint,
                        module_permissions
                 FROM aiops.aiops_users
                 WHERE id=$1
                 FOR UPDATE",
                &[&user_id],
            )
            .await
            .map_err(|_| AuthError::Storage)?
            .ok_or(AuthError::UserNotFound)?;
        let role = role_from_db(row.get(3))?;
        let current_active: bool = row.get(4);
        if !active && current_active {
            if role.is_developer() {
                let dev_count: i64 = tx
                    .query_one(
                        "SELECT count(*) FROM aiops.aiops_users WHERE active=TRUE AND role='DESARROLLADOR'",
                        &[],
                    )
                    .await
                    .map_err(|_| AuthError::Storage)?
                    .get(0);
                if dev_count <= 1 {
                    return Err(AuthError::LastActiveDeveloper);
                }
            }
            if role.is_admin_or_dev() {
                let count: i64 = tx
                    .query_one(
                        "SELECT count(*) FROM aiops.aiops_users WHERE active=TRUE AND role IN ('ADMIN', 'DESARROLLADOR')",
                        &[],
                    )
                    .await
                    .map_err(|_| AuthError::Storage)?
                    .get(0);
                if count <= 1 {
                    return Err(AuthError::LastActiveAdministrator);
                }
            }
        }
        let now = millis(now_unix_ms)?;
        tx.execute(
            "UPDATE aiops.aiops_users SET active=$2 WHERE id=$1",
            &[&user_id, &active],
        )
        .await
        .map_err(|_| AuthError::Storage)?;
        if !active {
            tx.execute(
                "UPDATE aiops.refresh_tokens SET revoked_at=to_timestamp($2) WHERE user_id=$1 AND revoked_at IS NULL",
                &[&user_id, &now],
            )
            .await
            .map_err(|_| AuthError::Storage)?;
        }
        let event_type = if active {
            "AIOPS_USER_ACTIVATED"
        } else {
            "AIOPS_USER_DEACTIVATED"
        };
        tx.execute(
            audit_sql(),
            &[
                &Uuid::new_v4(),
                &event_type,
                &"USER",
                &Some(actor_id),
                &user_id,
                &correlation_id,
                &now,
            ],
        )
        .await
        .map_err(|_| AuthError::Storage)?;
        let role_permissions = role_permissions_in_tx(&tx, role).await?;
        tx.commit().await.map_err(|_| AuthError::Storage)?;
        Ok(ManagedAioPsUser {
            id: user_id,
            username: row.get(1),
            display_name: row.get(2),
            role,
            active,
            created_at_unix_ms: row.get::<_, i64>(5).max(0) as u64,
            module_permissions: Some(role_permissions),
        })
    }

    async fn get_user_module_permissions(
        &self,
        user_id: Uuid,
    ) -> Result<Option<Vec<String>>, AuthError> {
        let client = self.client().await?;
        let row = client
            .query_opt(
                "SELECT u.role, rmp.module_permissions
                 FROM aiops.aiops_users u
                 LEFT JOIN aiops.role_module_permissions rmp ON rmp.role = u.role
                 WHERE u.id = $1",
                &[&user_id],
            )
            .await
            .map_err(|_| AuthError::Storage)?;
        let Some(row) = row else {
            return Ok(None);
        };
        let role = role_from_db(row.get::<_, &str>(0))?;
        let perms = row
            .get::<_, Option<Vec<String>>>(1)
            .unwrap_or_else(|| role.default_module_permissions());
        Ok(Some(perms))
    }

    async fn update_user_permissions(
        &self,
        user_id: Uuid,
        module_permissions: Option<Vec<String>>,
        actor_id: Uuid,
        actor_username: &str,
        actor_role: AioPsRole,
        correlation_id: Uuid,
        now_unix_ms: u64,
    ) -> Result<ManagedAioPsUser, AuthError> {
        let mut client = self.client().await?;
        let tx = client.transaction().await.map_err(|_| AuthError::Storage)?;
        tx.query_opt(
            "SELECT id FROM aiops.user_admin_mutation_guard WHERE id=1 FOR UPDATE",
            &[],
        )
        .await
        .map_err(|_| AuthError::Storage)?
        .ok_or(AuthError::Storage)?;
        let row = tx
            .query_opt(
                "SELECT id,
                        username,
                        NULLIF(TRIM(CONCAT(COALESCE(first_names, ''), ' ', COALESCE(last_names, ''))), '') AS display_name,
                        role,
                        active,
                        (extract(epoch FROM created_at)*1000)::bigint
                 FROM aiops.aiops_users
                 WHERE id=$1
                 FOR UPDATE",
                &[&user_id],
            )
            .await
            .map_err(|_| AuthError::Storage)?
            .ok_or(AuthError::UserNotFound)?;
        let username: String = row.get(1);
        let display_name: Option<String> = row.get(2);
        let role = role_from_db(row.get(3))?;
        let is_active: bool = row.get(4);
        let created_at_unix_ms = row.get::<_, i64>(5).max(0) as u64;
        let now = millis(now_unix_ms)?;

        tx.execute(
            "UPDATE aiops.aiops_users SET module_permissions=$2 WHERE id=$1",
            &[&user_id, &module_permissions],
        )
        .await
        .map_err(|_| AuthError::Storage)?;

        tx.execute(
            audit_sql(),
            &[
                &Uuid::new_v4(),
                &"AIOPS_USER_PERMISSIONS_UPDATED",
                &"USER",
                &Some(actor_id),
                &user_id,
                &correlation_id,
                &now,
            ],
        )
        .await
        .map_err(|_| AuthError::Storage)?;

        let resource = format!("user:{username}");
        let details = match &module_permissions {
            Some(modules) => format!(
                "Permisos personalizados ({}/9): {}",
                modules.len(),
                if modules.is_empty() {
                    "ninguno".to_owned()
                } else {
                    modules.join(", ")
                }
            ),
            None => "Permisos restablecidos a los predeterminados del rol".to_owned(),
        };
        tx.execute(
            "INSERT INTO aiops.audit_logs (
                id, actor_id, actor_username, actor_role, action, resource, details
            ) VALUES ($1, $2, $3, $4, $5, $6, $7)",
            &[
                &Uuid::new_v4(),
                &Some(actor_id),
                &actor_username,
                &role_to_db(actor_role),
                &"permissions_updated",
                &resource,
                &Some(details),
            ],
        )
        .await
        .map_err(|_| AuthError::Storage)?;

        tx.commit().await.map_err(|_| AuthError::Storage)?;
        Ok(ManagedAioPsUser {
            id: user_id,
            username,
            display_name,
            role,
            active: is_active,
            created_at_unix_ms,
            module_permissions,
        })
    }

    async fn list_role_permissions(&self) -> Result<Vec<RoleModulePermissions>, AuthError> {
        let client = self.client().await?;
        let perm_rows = client
            .query(
                "SELECT role,
                        module_permissions,
                        (extract(epoch FROM updated_at)*1000)::bigint AS updated_at_ms
                 FROM aiops.role_module_permissions",
                &[],
            )
            .await
            .map_err(|_| AuthError::Storage)?;

        let mut perms_by_role: HashMap<String, (Vec<String>, u64)> = HashMap::new();
        for row in perm_rows {
            let role_key: String = row.get(0);
            let modules: Vec<String> = row.get(1);
            let updated_at_ms = row.get::<_, i64>(2).max(0) as u64;
            perms_by_role.insert(role_key, (modules, updated_at_ms));
        }

        let count_rows = client
            .query(
                "SELECT role, count(*)::bigint FROM aiops.aiops_users GROUP BY role",
                &[],
            )
            .await
            .map_err(|_| AuthError::Storage)?;
        let mut counts_by_role: HashMap<String, u64> = HashMap::new();
        for row in count_rows {
            let role_key: String = row.get(0);
            let count = row.get::<_, i64>(1).max(0) as u64;
            counts_by_role.insert(role_key, count);
        }

        let ordered_roles = [
            AioPsRole::Desarrollador,
            AioPsRole::Admin,
            AioPsRole::Operador,
        ];
        let mut result = Vec::with_capacity(ordered_roles.len());
        for role in ordered_roles {
            let key = role_to_db(role);
            let defaults = role.default_module_permissions();
            let (module_permissions, updated_at_unix_ms) = match perms_by_role.remove(key) {
                Some((modules, updated_at)) => (modules, Some(updated_at)),
                None => (defaults.clone(), None),
            };
            let is_customized = module_permissions != defaults;
            let user_count = counts_by_role.get(key).copied().unwrap_or(0);
            result.push(RoleModulePermissions {
                role,
                module_permissions,
                user_count,
                is_customized,
                updated_at_unix_ms,
            });
        }
        Ok(result)
    }

    async fn update_role_permissions(
        &self,
        role: AioPsRole,
        module_permissions: Vec<String>,
        is_reset: bool,
        actor_id: Uuid,
        actor_username: &str,
        actor_role: AioPsRole,
        correlation_id: Uuid,
        now_unix_ms: u64,
    ) -> Result<RoleModulePermissions, AuthError> {
        let mut client = self.client().await?;
        let tx = client.transaction().await.map_err(|_| AuthError::Storage)?;
        tx.query_opt(
            "SELECT id FROM aiops.user_admin_mutation_guard WHERE id=1 FOR UPDATE",
            &[],
        )
        .await
        .map_err(|_| AuthError::Storage)?
        .ok_or(AuthError::Storage)?;

        let role_key = role_to_db(role);
        let now = millis(now_unix_ms)?;

        tx.execute(
            "INSERT INTO aiops.role_module_permissions (role, module_permissions, updated_at)
             VALUES ($1, $2, to_timestamp($3))
             ON CONFLICT (role) DO UPDATE
             SET module_permissions = EXCLUDED.module_permissions,
                 updated_at = EXCLUDED.updated_at",
            &[&role_key, &module_permissions, &now],
        )
        .await
        .map_err(|_| AuthError::Storage)?;

        tx.execute(
            audit_sql(),
            &[
                &Uuid::new_v4(),
                &"AIOPS_ROLE_PERMISSIONS_UPDATED",
                &"USER",
                &Some(actor_id),
                &actor_id,
                &correlation_id,
                &now,
            ],
        )
        .await
        .map_err(|_| AuthError::Storage)?;

        let resource = format!("role:{role_key}");
        let details = if is_reset {
            format!(
                "Permisos del rol {role_key} restablecidos a predeterminados ({}/9): {}",
                module_permissions.len(),
                module_permissions.join(", ")
            )
        } else {
            format!(
                "Permisos del rol {role_key} actualizados ({}/9): {}",
                module_permissions.len(),
                if module_permissions.is_empty() {
                    "ninguno".to_owned()
                } else {
                    module_permissions.join(", ")
                }
            )
        };
        tx.execute(
            "INSERT INTO aiops.audit_logs (
                id, actor_id, actor_username, actor_role, action, resource, details
            ) VALUES ($1, $2, $3, $4, $5, $6, $7)",
            &[
                &Uuid::new_v4(),
                &Some(actor_id),
                &actor_username,
                &role_to_db(actor_role),
                &"role_permissions_updated",
                &resource,
                &Some(details),
            ],
        )
        .await
        .map_err(|_| AuthError::Storage)?;

        let user_count: i64 = tx
            .query_one(
                "SELECT count(*)::bigint FROM aiops.aiops_users WHERE role = $1",
                &[&role_key],
            )
            .await
            .map_err(|_| AuthError::Storage)?
            .get(0);

        tx.commit().await.map_err(|_| AuthError::Storage)?;

        let is_customized = module_permissions != role.default_module_permissions();
        Ok(RoleModulePermissions {
            role,
            module_permissions,
            user_count: user_count.max(0) as u64,
            is_customized,
            updated_at_unix_ms: Some(now_unix_ms),
        })
    }
}
