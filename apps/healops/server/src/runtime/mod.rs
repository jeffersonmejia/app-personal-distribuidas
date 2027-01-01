use std::io;

mod audit;
mod avatar_files;
pub mod containers;
mod feedback;
pub mod fire_tests;
mod hybrid_diagnosis;
mod logs;
pub mod migrations;
mod nats_bus;
#[cfg(feature = "agent-grpc")]
mod recovery_runtime;
mod retention;
pub mod server;
mod telegram;
pub mod training;

/// Waits for an orderly shutdown signal while no recovery executor is enabled.
pub async fn wait_for_shutdown() -> io::Result<()> {
    tokio::signal::ctrl_c().await
}
