use std::{future::Future, net::SocketAddr, num::NonZeroU64};

use super::{
    AgentTransportError,
    control_plane::ControlPlaneService,
    mtls::{server_builder, validate_loopback_bind},
    wire::control_plane_server::ControlPlaneServer,
};

const MAX_MESSAGE_BYTES: usize = 64 * 1024;

/// Loaded from protected local configuration by an explicit caller. No default
/// port, generated credentials or implicit listener is provided.
pub struct ServerTlsMaterial<'a> {
    pub certificate_pem: &'a [u8],
    pub private_key_pem: &'a [u8],
    pub client_ca_pem: &'a [u8],
    pub timeout_ms: NonZeroU64,
}

pub async fn serve_control_plane(
    address: SocketAddr,
    tls: ServerTlsMaterial<'_>,
    service: ControlPlaneService,
    shutdown: impl Future<Output = ()> + Send + 'static,
) -> Result<(), AgentTransportError> {
    validate_loopback_bind(address)?;
    let service = ControlPlaneServer::new(service)
        .max_decoding_message_size(MAX_MESSAGE_BYTES)
        .max_encoding_message_size(MAX_MESSAGE_BYTES);
    server_builder(
        tls.certificate_pem,
        tls.private_key_pem,
        tls.client_ca_pem,
        tls.timeout_ms,
    )?
    .concurrency_limit_per_connection(1)
    .max_concurrent_streams(1)
    .add_service(service)
    .serve_with_shutdown(address, shutdown)
    .await
    .map_err(|_| AgentTransportError::Unavailable)
}
