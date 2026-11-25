use std::io;

pub mod migrations;
mod retention;
pub mod server;

/// Waits for an orderly shutdown signal while no recovery executor is enabled.
pub async fn wait_for_shutdown() -> io::Result<()> {
    tokio::signal::ctrl_c().await
}
