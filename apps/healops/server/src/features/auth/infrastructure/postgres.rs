use async_trait::async_trait;
use deadpool_postgres::Pool;
use uuid::Uuid;

use crate::features::auth::{
    application::ports::{
        AioPsUserAdministration, InitialAdministratorRepository, NewAioPsUser,
        RefreshTokenRepository, UserAuthenticator,
    },
    domain::{
        AioPsRole, AuthError, AuthenticatedUser, ManagedAioPsUser, NewAdministrator,
        RefreshRotation,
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
        "OPERADOR" => Ok(AioPsRole::Operador),
        _ => Err(AuthError::Storage),
    }
}

fn role_to_db(role: AioPsRole) -> &'static str {
    match role {
        AioPsRole::Admin => "ADMIN",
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
        let row = client.query_opt("SELECT id,username,role,password_hash FROM aiops.aiops_users WHERE normalized_username=$1 AND active=TRUE", &[&username.to_lowercase()]).await.map_err(|_| AuthError::Storage)?;
        let Some(row) = row else {
            return Ok(None);
        };
        let password_hash: String = row.get(3);
        if !super::adapters::verify_password(raw_password, &password_hash).unwrap_or(false) {
            return Ok(None);
        }
        Ok(Some(AuthenticatedUser {
            id: row.get(0),
            username: row.get(1),
            role: role_from_db(row.get::<_, &str>(2))?,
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
                "SELECT id,username,role,active FROM aiops.aiops_users WHERE id=$1 FOR UPDATE",
                &[&user_id],
            )
            .await
            .map_err(|_| AuthError::Storage)?;
        let Some(token) = tx.query_opt("SELECT id,family_id,issued_at,(expires_at > to_timestamp($2)),(consumed_at IS NOT NULL),(revoked_at IS NOT NULL) FROM aiops.refresh_tokens WHERE token_hash=$1 FOR UPDATE", &[&current_token_hash,&millis(issued_at_unix_ms)?]).await.map_err(|_| AuthError::Storage)? else { tx.commit().await.map_err(|_| AuthError::Storage)?; return Ok(RefreshRotation::Invalid); };
        let token_id: Uuid = token.get(0);
        let family_id: Uuid = token.get(1);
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
        tx.execute("INSERT INTO aiops.refresh_tokens (id,family_id,token_hash,user_id,issued_at,expires_at) VALUES ($1,$2,$3,$4,to_timestamp($5),to_timestamp($6))", &[&Uuid::new_v4(),&family_id,&replacement_token_hash,&user_id,&issued,&millis(replacement_expires_at_unix_ms)?]).await.map_err(|_| AuthError::Storage)?;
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
        let authenticated = AuthenticatedUser {
            id: user_id,
            username: user.get(1),
            role: role_from_db(user.get::<_, &str>(2))?,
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
        tx.commit().await.map_err(|_| AuthError::Storage)?;
        Ok(ManagedAioPsUser {
            id: user_id,
            username,
            role,
            active: true,
            created_at_unix_ms: now_unix_ms,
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
        let row = tx.query_opt("SELECT id,username,role,active, (extract(epoch FROM created_at)*1000)::bigint FROM aiops.aiops_users WHERE id=$1 FOR UPDATE", &[&user_id]).await.map_err(|_| AuthError::Storage)?.ok_or(AuthError::UserNotFound)?;
        let role = role_from_db(row.get(2))?;
        if row.get::<_, bool>(3) && role == AioPsRole::Admin {
            let count: i64 = tx
                .query_one(
                    "SELECT count(*) FROM aiops.aiops_users WHERE active=TRUE AND role='ADMIN'",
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
        tx.commit().await.map_err(|_| AuthError::Storage)?;
        Ok(ManagedAioPsUser {
            id: user_id,
            username: row.get(1),
            role,
            active: false,
            created_at_unix_ms: row.get::<_, i64>(4).max(0) as u64,
        })
    }
}
