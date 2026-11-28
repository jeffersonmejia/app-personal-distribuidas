#![forbid(unsafe_code)]

use std::{
    env,
    path::{Path, PathBuf},
    time::{SystemTime, UNIX_EPOCH},
};

use aiops_platform::{
    config::AgentConfig,
    features::agents::commands::{
        application::ports::CommandJournal, infrastructure::persistence::SqliteCommandJournal,
    },
    runtime::wait_for_shutdown,
};
use tracing_subscriber::EnvFilter;

#[tokio::main]
async fn main() -> Result<(), Box<dyn std::error::Error>> {
    tracing_subscriber::fmt()
        .json()
        .with_env_filter(
            EnvFilter::try_from_default_env().unwrap_or_else(|_| EnvFilter::new("info")),
        )
        .init();

    let config_path = env::var_os("AIOPS_AGENT_CONFIG")
        .map(PathBuf::from)
        .ok_or("AIOPS_AGENT_CONFIG must point to a protected agent configuration file")?;
    let config = AgentConfig::load(&config_path)?;
    let journal = SqliteCommandJournal::open(
        Path::new(&config.state_database),
        config.max_pending_commands,
    )?;
    let now_unix_ms = u64::try_from(SystemTime::now().duration_since(UNIX_EPOCH)?.as_millis())?;
    let interrupted = journal.mark_interrupted_unknown(now_unix_ms)?;

    tracing::info!(
        agent_id = %config.agent_id,
        interrupted_commands = interrupted,
        "agent foundation ready; control transport and recovery executor are disabled"
    );
    wait_for_shutdown().await?;
    tracing::info!(agent_id = %config.agent_id, "agent shutdown requested");
    Ok(())
}
