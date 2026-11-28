use std::{
    collections::HashMap,
    net::SocketAddr,
    num::NonZeroU64,
    time::{Duration, Instant},
};

use sha2::{Digest, Sha256};
use tonic::{
    Request,
    transport::{
        Certificate, Channel, ClientTlsConfig, Endpoint, Identity, Server, ServerTlsConfig,
        server::{TcpConnectInfo, TlsConnectInfo},
    },
};

use crate::features::agents::identity::domain::AgentId;

use super::AgentTransportError;

/// Borrowed local configuration. Deliberately does not implement Debug or
/// serialization: PEM keys and configured endpoint material must not be logged.
pub struct ClientTlsMaterial<'a> {
    pub endpoint: &'a str,
    pub server_name: &'a str,
    pub ca_pem: &'a [u8],
    pub client_certificate_pem: &'a [u8],
    pub client_private_key_pem: &'a [u8],
    pub connect_timeout_ms: NonZeroU64,
    pub request_timeout_ms: NonZeroU64,
}

fn timeout_duration(milliseconds: NonZeroU64) -> Result<Duration, AgentTransportError> {
    let duration = Duration::from_millis(milliseconds.get());
    if Instant::now().checked_add(duration).is_none() {
        return Err(AgentTransportError::InvalidConfiguration);
    }
    Ok(duration)
}

fn checked_endpoint(endpoint: &str, server_name: &str) -> Result<String, AgentTransportError> {
    if endpoint.chars().any(char::is_whitespace) || endpoint.contains('@') {
        return Err(AgentTransportError::InvalidConfiguration);
    }
    let mut url =
        reqwest::Url::parse(endpoint).map_err(|_| AgentTransportError::InvalidConfiguration)?;
    if url.scheme() != "https"
        || !url.username().is_empty()
        || url.password().is_some()
        || url.query().is_some()
        || url.fragment().is_some()
        || url.path() != "/"
    {
        return Err(AgentTransportError::InvalidConfiguration);
    }
    let host = url
        .host_str()
        .ok_or(AgentTransportError::InvalidConfiguration)?;
    let host_without_brackets = host.trim_start_matches('[').trim_end_matches(']');
    if !matches!(host_without_brackets, "localhost" | "127.0.0.1" | "::1")
        || !(server_name == host_without_brackets || server_name == "localhost")
    {
        return Err(AgentTransportError::InvalidConfiguration);
    }
    // The explicitly configured TLS name is retained, but localhost TCP goes
    // to a numeric loopback address without relying on DNS or hosts overrides.
    // An IPv6-only listener must be configured explicitly as https://[::1]:port.
    if host == "localhost" {
        url.set_host(Some("127.0.0.1"))
            .map_err(|_| AgentTransportError::InvalidConfiguration)?;
    }
    Ok(url.into())
}

pub async fn client_channel(config: ClientTlsMaterial<'_>) -> Result<Channel, AgentTransportError> {
    if config.ca_pem.is_empty()
        || config.client_certificate_pem.is_empty()
        || config.client_private_key_pem.is_empty()
    {
        return Err(AgentTransportError::InvalidConfiguration);
    }
    let endpoint = checked_endpoint(config.endpoint, config.server_name)?;
    let connect_timeout = timeout_duration(config.connect_timeout_ms)?;
    let request_timeout = timeout_duration(config.request_timeout_ms)?;
    let tls = ClientTlsConfig::new()
        .domain_name(config.server_name)
        .ca_certificate(Certificate::from_pem(config.ca_pem))
        .identity(Identity::from_pem(
            config.client_certificate_pem,
            config.client_private_key_pem,
        ))
        .timeout(connect_timeout);
    let endpoint = Endpoint::from_shared(endpoint)
        .map_err(|_| AgentTransportError::InvalidConfiguration)?
        .connect_timeout(connect_timeout)
        .timeout(request_timeout)
        .tls_config(tls)
        .map_err(|_| AgentTransportError::InvalidConfiguration)?;
    tokio::time::timeout(connect_timeout, endpoint.connect())
        .await
        .map_err(|_| AgentTransportError::Unavailable)?
        .map_err(|_| AgentTransportError::Unavailable)
}

/// Constructs an mTLS builder only; the caller must validate its bind address
/// and attach a service that authenticates every request before using messages.
pub fn server_builder(
    certificate_pem: &[u8],
    private_key_pem: &[u8],
    client_ca_pem: &[u8],
    timeout_ms: NonZeroU64,
) -> Result<Server, AgentTransportError> {
    if certificate_pem.is_empty() || private_key_pem.is_empty() || client_ca_pem.is_empty() {
        return Err(AgentTransportError::InvalidConfiguration);
    }
    let timeout = timeout_duration(timeout_ms)?;
    let tls = ServerTlsConfig::new()
        .identity(Identity::from_pem(certificate_pem, private_key_pem))
        .client_ca_root(Certificate::from_pem(client_ca_pem))
        .client_auth_optional(false)
        .timeout(timeout);
    Server::builder()
        .timeout(timeout)
        .tls_config(tls)
        .map_err(|_| AgentTransportError::InvalidConfiguration)
}

pub fn validate_loopback_bind(address: SocketAddr) -> Result<(), AgentTransportError> {
    if !address.ip().is_loopback() || address.port() == 0 {
        return Err(AgentTransportError::InvalidConfiguration);
    }
    Ok(())
}

/// The constructor is private; messages cannot self-assert a peer identity.
#[derive(Clone, Copy, Debug, Eq, PartialEq)]
pub struct AuthenticatedAgent {
    agent_id: AgentId,
}

impl AuthenticatedAgent {
    pub const fn agent_id(self) -> AgentId {
        self.agent_id
    }
}

/// Allowlist of SHA-256 hashes of leaf DER certificates already verified by
/// mTLS against the configured client CA. CN/metadata fields are not identities.
pub struct PeerIdentityRegistry {
    allowed_leaf_sha256: HashMap<[u8; 32], AgentId>,
}

impl PeerIdentityRegistry {
    pub fn new(
        allowed_leaf_sha256: HashMap<[u8; 32], AgentId>,
    ) -> Result<Self, AgentTransportError> {
        if allowed_leaf_sha256
            .values()
            .any(|agent_id| agent_id.is_nil())
        {
            return Err(AgentTransportError::InvalidConfiguration);
        }
        Ok(Self {
            allowed_leaf_sha256,
        })
    }

    pub fn authenticate_request<T>(
        &self,
        request: &Request<T>,
    ) -> Result<AuthenticatedAgent, AgentTransportError> {
        let info = request
            .extensions()
            .get::<TlsConnectInfo<TcpConnectInfo>>()
            .ok_or(AgentTransportError::Unauthorized)?;
        let certificates = info.peer_certs().ok_or(AgentTransportError::Unauthorized)?;
        let leaf = certificates
            .first()
            .ok_or(AgentTransportError::Unauthorized)?;
        let fingerprint: [u8; 32] = Sha256::digest(leaf.as_ref()).into();
        let agent_id = self
            .allowed_leaf_sha256
            .get(&fingerprint)
            .copied()
            .filter(|agent_id| !agent_id.is_nil())
            .ok_or(AgentTransportError::Unauthorized)?;
        Ok(AuthenticatedAgent { agent_id })
    }
}
