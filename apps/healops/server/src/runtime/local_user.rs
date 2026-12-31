//! Provisions the explicitly requested local dashboard account; never logs credentials.
use crate::features::auth::{
    application::ports::{
        AioPsUserAdministration, InitialAdministratorRepository, NewAioPsUser, PasswordHasher,
        UserAuthenticator,
    },
    domain::{AioPsRole, AuthError, NewAdministrator},
    infrastructure::{adapters::BcryptPasswordHasher, postgres::PostgresAuthRepository},
};
use deadpool_postgres::Pool;
use std::{
    env,
    fs::{self, OpenOptions},
    io::Write,
    path::PathBuf,
};
use uuid::Uuid;

pub async fn provision(pool: Pool) -> Result<(), Box<dyn std::error::Error>> {
    let path = env::var_os("AIOPS_USERS_FILE")
        .map(PathBuf::from)
        .unwrap_or_else(|| PathBuf::from(env!("CARGO_MANIFEST_DIR")).join("../../../users.md"));
    let mut options = OpenOptions::new();
    options.write(true).create_new(true);
    #[cfg(unix)]
    {
        use std::os::unix::fs::OpenOptionsExt;
        options.mode(0o600);
    }
    match options.open(&path) {
        Ok(mut file) => {
            let password = format!("Hops-{}", Uuid::new_v4().simple());
            writeln!(
                file,
                "# Local HealOps dashboard\n\nusername: healops-local\npassword: {password}\n\nKeep this file local. It is excluded from Git.\n"
            )?;
        }
        Err(error) if error.kind() == std::io::ErrorKind::AlreadyExists => {}
        Err(error) => return Err(error.into()),
    }
    let source = fs::read_to_string(&path)?;
    let field = |name: &str| {
        source
            .lines()
            .find_map(|line| line.strip_prefix(name))
            .map(str::trim)
            .filter(|s| !s.is_empty())
            .map(str::to_owned)
    };
    let username = field("username:").ok_or("users.md must contain username:")?;
    let password = field("password:").ok_or("users.md must contain password:")?;
    if password.len() < 14 || password.len() > 72 || username.len() > 64 {
        return Err("local account credentials do not meet length requirements".into());
    }
    let repository = PostgresAuthRepository::new(pool.clone());
    if repository
        .authenticate(&username, &password)
        .await
        .map_err(|_| "local account lookup failed")?
        .is_some()
    {
        return Ok(());
    }
    let raw = password.clone();
    let hash = tokio::task::spawn_blocking(move || BcryptPasswordHasher.hash(&raw))
        .await?
        .map_err(|_| "local account password hashing failed")?;
    let now = u64::try_from(chrono::Utc::now().timestamp_millis())?;
    let id = Uuid::new_v4();
    let result = repository
        .create_if_not_initialized(
            NewAdministrator {
                id,
                username: username.clone(),
                normalized_username: username.to_lowercase(),
                password_hash: hash.clone(),
                created_at_unix_ms: now,
            },
            Uuid::new_v4(),
        )
        .await;
    match result {
        Ok(()) => {}
        Err(AuthError::BootstrapAlreadyUsed) => {
            let client = pool.get().await?;
            let actor = client.query_opt("SELECT id FROM aiops.aiops_users WHERE role IN ('ADMIN', 'DESARROLLADOR') AND active=TRUE ORDER BY created_at LIMIT 1", &[]).await?
                .ok_or("an active administrator is required to provision the local account")?.get::<_, Uuid>(0);
            repository.create_user(NewAioPsUser { user_id: id, username: username.clone(), normalized_username: username.to_lowercase(), password_hash: hash,
                role: AioPsRole::Admin, actor_id: actor, correlation_id: Uuid::new_v4(), now_unix_ms: now }).await
                .map_err(|_| "local account could not be created; verify users.md matches the existing account")?;
        }
        Err(_) => return Err("local account provisioning failed".into()),
    }
    Ok(())
}
