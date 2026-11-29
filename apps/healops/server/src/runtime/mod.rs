use std::io;

pub mod development_diagnosis;
mod containers;
mod network;
mod local_user;
mod hybrid_diagnosis;
pub mod migrations;
#[cfg(feature = "agent-grpc")]
mod recovery_runtime;
mod retention;
pub mod server;

/// Waits for an orderly shutdown signal while no recovery executor is enabled.
pub async fn wait_for_shutdown() -> io::Result<()> {
    tokio::signal::ctrl_c().await
}
