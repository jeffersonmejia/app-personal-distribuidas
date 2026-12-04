use std::io;

pub(crate) mod containers;
pub mod development_diagnosis;
mod hybrid_diagnosis;
mod local_user;
pub mod migrations;
mod network;
#[cfg(feature = "agent-grpc")]
mod recovery_runtime;
mod retention;
pub mod server;

/// Waits for an orderly shutdown signal while no recovery executor is enabled.
pub async fn wait_for_shutdown() -> io::Result<()> {
    tokio::signal::ctrl_c().await
}
