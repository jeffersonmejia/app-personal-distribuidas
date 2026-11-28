//! Optional mTLS transport. No listener or executor is started by importing it.

pub mod codec;
pub mod control_plane;
pub mod mtls;
pub mod server;

pub mod wire {
    tonic::include_proto!("aiops.agent.v1");
}

#[derive(Debug, thiserror::Error)]
pub enum AgentTransportError {
    #[error("agent transport configuration is invalid")]
    InvalidConfiguration,
    #[error("agent transport identity is not authorized")]
    Unauthorized,
    #[error("agent transport message is invalid")]
    InvalidMessage,
    #[error("agent transport is unavailable")]
    Unavailable,
}
