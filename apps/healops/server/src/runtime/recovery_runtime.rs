//! Explicitly configured AIOps recovery wiring. The feature is opt-in and the
//! listener is additionally disabled unless `AIOPS_RECOVERY_ENABLED=true`.

mod recovery_http;

use std::{
    collections::{BTreeMap, BTreeSet, HashMap},
    env, fs,
    net::SocketAddr,
    num::{NonZeroU64, NonZeroUsize},
    path::PathBuf,
    sync::Arc,
    time::{SystemTime, UNIX_EPOCH},
};

use ed25519_dalek::VerifyingKey;
use serde::Deserialize;
use uuid::Uuid;

use crate::features::{
    agents::{
        commands::{
            application::{
                ports::{CommandJournal, RecoveryExecutor},
                services::{
                    RecoveryApprovalService, RecoveryCommandDispatcher, RecoveryDispatchSettings,
                    ValidatedCommandService,
                },
            },
            domain::{CommandVerifier, LocalPolicy, RecoveryAction},
            infrastructure::persistence::{
                PostgresRecoveryApprovalStore, PostgresRecoveryDispatchStore, SqliteCommandJournal,
            },
        },
        identity::domain::{AgentId, TargetId},
        transport::{
            control_plane::{ConnectedAgentExecutor, ControlPlaneService, SessionRegistry},
            mtls::PeerIdentityRegistry,
            server::{ServerTlsMaterial, serve_control_plane},
        },
    },
    policies::domain::{PolicyLimits, RecoveryPolicy},
};

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct RecoveryConfig {
    bind_address: SocketAddr,
    server_certificate_file: PathBuf,
    server_private_key_file: PathBuf,
    client_ca_file: PathBuf,
    journal_database: PathBuf,
    verifier_agent_id: AgentId,
    policy_version: u64,
    policy_digest_sha256: String,
    #[serde(default)]
    policy_enabled: bool,
    #[serde(default)]
    allowlist: Vec<AllowlistEntry>,
    #[serde(default)]
    human_approval_actions: BTreeSet<RecoveryAction>,
    #[serde(default = "default_max_restarts")]
    max_restarts_per_incident: u8,
    #[serde(default = "default_max_retries")]
    max_retries: u8,
    #[serde(default = "default_cooldown_seconds")]
    cooldown_seconds: u64,
    #[serde(default = "default_max_command_ttl_ms")]
    max_command_ttl_ms: u64,
    #[serde(default = "default_clock_skew_ms")]
    max_clock_skew_ms: u64,
    #[serde(default = "default_max_pending")]
    max_pending_commands: usize,
    #[serde(default = "default_max_agents")]
    max_connected_agents: usize,
    #[serde(default = "default_transport_timeout_ms")]
    transport_timeout_ms: u64,
    #[serde(default = "default_response_age_ms")]
    max_response_age_ms: u64,
    #[serde(default = "default_execution_timeout_ms")]
    execution_timeout_ms: u64,
    retry_base_delay_ms: u64,
    retry_max_delay_ms: u64,
    verification_healthy_period_ms: u64,
    verification_deadline_ms: u64,
    verification_max_sample_gap_ms: u64,
    command_signing_key_file: PathBuf,
    command_signing_key_id: String,
    trusted_command_keys: Vec<TrustedCommandKey>,
    trusted_agents: Vec<TrustedAgentCertificate>,
    #[serde(default)]
    require_eligible_model: bool,
}

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct AllowlistEntry {
    target_id: TargetId,
    #[serde(default)]
    service_id: Option<String>,
    actions: BTreeSet<RecoveryAction>,
}

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct TrustedCommandKey {
    key_id: String,
    public_key_hex: String,
}

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct TrustedAgentCertificate {
    leaf_sha256_hex: String,
    agent_id: AgentId,
}

struct OwnedTlsMaterial {
    certificate: Vec<u8>,
    private_key: Vec<u8>,
    client_ca: Vec<u8>,
    timeout_ms: NonZeroU64,
}

pub(crate) struct RecoveryRuntime {
    address: SocketAddr,
    tls: OwnedTlsMaterial,
    control_plane: ControlPlaneService,
    // Keep the fully wired use cases and persistence adapters alive for the
    // runtime. Dispatch remains available only to trusted server-side callers.
    dispatcher: Arc<RecoveryCommandDispatcher>,
    approval_service: Arc<RecoveryApprovalService>,
    local_policy: LocalPolicy,
    policy: RecoveryPolicy,
    signing_key: Arc<ed25519_dalek::SigningKey>,
    signing_key_id: String,
    agent_id: AgentId,
    maximum_command_ttl_ms: u64,
    target_service_ids: BTreeMap<TargetId, String>,
    verification_healthy_period_ms: u64,
    verification_deadline_ms: u64,
    verification_max_sample_gap_ms: u64,
    retry_base_delay_ms: u64,
    retry_max_delay_ms: u64,
}

impl RecoveryRuntime {
    pub(crate) fn http_router(
        &self,
        incidents: Arc<dyn crate::features::incidents::application::ports::IncidentReader>,
        telemetry: Arc<
            crate::features::observability::infrastructure::collector::PrometheusHttpAdapter,
        >,
    ) -> axum::Router {
        recovery_http::router(recovery_http::RecoveryHttpState {
            incidents,
            dispatcher: Arc::clone(&self.dispatcher),
            approval_service: Arc::clone(&self.approval_service),
            local_policy: self.local_policy.clone(),
            policy: self.policy.clone(),
            signing_key: Arc::clone(&self.signing_key),
            signing_key_id: self.signing_key_id.clone(),
            agent_id: self.agent_id,
            maximum_command_ttl_ms: self.maximum_command_ttl_ms,
            target_service_ids: self.target_service_ids.clone(),
            telemetry,
            verification_healthy_period_ms: self.verification_healthy_period_ms,
            verification_deadline_ms: self.verification_deadline_ms,
            verification_max_sample_gap_ms: self.verification_max_sample_gap_ms,
        })
    }

    /// Runs the mTLS control plane. TLS credentials stay owned by this runtime
    /// and are borrowed only while the server future is alive.
    pub(crate) async fn serve(
        self,
        shutdown: impl std::future::Future<Output = ()> + Send + 'static,
    ) -> Result<(), Box<dyn std::error::Error + Send + Sync>> {
        serve_control_plane(
            self.address,
            ServerTlsMaterial {
                certificate_pem: &self.tls.certificate,
                private_key_pem: &self.tls.private_key,
                client_ca_pem: &self.tls.client_ca,
                timeout_ms: self.tls.timeout_ms,
            },
            self.control_plane,
            shutdown,
        )
        .await?;
        Ok(())
    }
}

pub(crate) async fn configured(
    pool: deadpool_postgres::Pool,
) -> Result<Option<RecoveryRuntime>, Box<dyn std::error::Error + Send + Sync>> {
    match env::var("AIOPS_RECOVERY_ENABLED") {
        Ok(value) if value.eq_ignore_ascii_case("true") => {}
        Ok(value) if value.eq_ignore_ascii_case("false") => return Ok(None),
        Err(env::VarError::NotPresent) => return Ok(None),
        _ => return Err("AIOPS_RECOVERY_ENABLED must be true or false".into()),
    }

    let path = env::var_os("AIOPS_RECOVERY_CONFIG_FILE")
        .map(PathBuf::from)
        .ok_or("AIOPS_RECOVERY_CONFIG_FILE is required when recovery is enabled")?;
    let source = fs::read_to_string(path)?;
    let config: RecoveryConfig = toml::from_str(&source)?;
    validate_config(&config)?;

    let mut trusted_keys = BTreeMap::new();
    for entry in &config.trusted_command_keys {
        if !valid_key_id(&entry.key_id) {
            return Err("recovery command key ID is invalid".into());
        }
        let bytes = decode_fixed::<32>(&entry.public_key_hex)?;
        let key = VerifyingKey::from_bytes(&bytes)?;
        if trusted_keys.insert(entry.key_id.clone(), key).is_some() {
            return Err("duplicate recovery command key ID".into());
        }
    }
    if trusted_keys.is_empty() {
        return Err("at least one trusted recovery command key is required".into());
    }

    let mut agent_fingerprints = HashMap::new();
    for entry in &config.trusted_agents {
        if entry.agent_id.is_nil()
            || entry.agent_id != config.verifier_agent_id
            || agent_fingerprints
                .insert(decode_fixed::<32>(&entry.leaf_sha256_hex)?, entry.agent_id)
                .is_some()
        {
            return Err("trusted agent certificate mapping is invalid or duplicated".into());
        }
    }
    if agent_fingerprints.is_empty() {
        return Err("at least one trusted agent certificate is required".into());
    }
    let mut local_allowlist = BTreeMap::<TargetId, BTreeSet<RecoveryAction>>::new();
    let mut policy_allowlist = BTreeMap::<TargetId, BTreeSet<RecoveryAction>>::new();
    let mut target_service_ids = BTreeMap::<TargetId, String>::new();
    for entry in &config.allowlist {
        if entry.target_id.is_nil() || entry.actions.is_empty() {
            return Err("recovery allowlist entry is empty or has a nil target".into());
        }
        if entry
            .service_id
            .as_ref()
            .is_some_and(|service_id| service_id.is_empty() || service_id.len() > 128)
        {
            return Err("recovery allowlist service_id is invalid".into());
        }
        if let Some(service_id) = &entry.service_id {
            target_service_ids.insert(entry.target_id, service_id.clone());
        }
        if local_allowlist
            .insert(entry.target_id, entry.actions.clone())
            .is_some()
        {
            return Err("duplicate recovery allowlist target".into());
        }
        policy_allowlist.insert(entry.target_id, entry.actions.clone());
    }

    let policy_digest = decode_fixed::<32>(&config.policy_digest_sha256)?;
    let local_policy =
        LocalPolicy::from_allowlist(config.policy_version, policy_digest, local_allowlist);
    let limits = PolicyLimits::new(
        config.max_restarts_per_incident,
        config.max_retries,
        config.cooldown_seconds,
    )?;
    let mut human_approval_actions = config.human_approval_actions.clone();
    human_approval_actions.insert(RecoveryAction::RestartApprovedContainer);
    let policy = RecoveryPolicy::configured(
        config.policy_version,
        config.policy_enabled,
        policy_allowlist,
        human_approval_actions,
        limits,
    );

    if !valid_key_id(&config.command_signing_key_id) {
        return Err("recovery signing key ID is invalid".into());
    }
    let signing_key_bytes =
        decode_fixed::<32>(fs::read_to_string(&config.command_signing_key_file)?.trim())?;
    let signing_key = Arc::new(ed25519_dalek::SigningKey::from_bytes(&signing_key_bytes));
    if trusted_keys.get(&config.command_signing_key_id) != Some(&signing_key.verifying_key()) {
        return Err("recovery signer public key must match its trusted verification key".into());
    }

    let journal = Arc::new(SqliteCommandJournal::open(
        &config.journal_database,
        config.max_pending_commands,
    )?);
    let interrupted = journal.mark_interrupted_unknown(unix_time_ms())?;
    tracing::info!(
        interrupted_commands = interrupted,
        "recovery journal initialized"
    );

    let verifier = CommandVerifier::new(
        config.verifier_agent_id,
        trusted_keys,
        config.max_command_ttl_ms,
        config.max_clock_skew_ms,
    );
    let acceptance = ValidatedCommandService::new(verifier, journal);
    let registry = Arc::new(SessionRegistry::new(
        NonZeroUsize::new(config.max_connected_agents)
            .ok_or("max_connected_agents must be positive")?,
        NonZeroUsize::new(config.max_pending_commands)
            .ok_or("max_pending_commands must be positive")?,
    ));
    let clock = Arc::new(unix_time_ms);
    let executor = Arc::new(ConnectedAgentExecutor::new(
        registry.clone(),
        clock.clone(),
        NonZeroU64::new(config.transport_timeout_ms)
            .ok_or("transport_timeout_ms must be positive")?,
    ));
    let identities = Arc::new(PeerIdentityRegistry::new(agent_fingerprints)?);
    let control_plane = ControlPlaneService::new(
        registry,
        identities,
        clock.clone(),
        NonZeroU64::new(config.transport_timeout_ms)
            .ok_or("transport_timeout_ms must be positive")?,
        NonZeroU64::new(config.max_response_age_ms)
            .ok_or("max_response_age_ms must be positive")?,
    );

    let dispatch_store = Arc::new(PostgresRecoveryDispatchStore::new(pool.clone()));
    let approval_store = Arc::new(PostgresRecoveryApprovalStore::new(
        pool,
        NonZeroU64::new(config.max_command_ttl_ms).ok_or("max_command_ttl_ms must be positive")?,
    ));
    let executor_port: Arc<dyn RecoveryExecutor> = executor;
    let dispatcher = RecoveryCommandDispatcher::new(
        acceptance,
        dispatch_store,
        executor_port,
        clock,
        RecoveryDispatchSettings {
            maximum_response_age_ms: NonZeroU64::new(config.max_response_age_ms)
                .ok_or("max_response_age_ms must be positive")?,
            execution_timeout_ms: NonZeroU64::new(config.execution_timeout_ms)
                .ok_or("execution_timeout_ms must be positive")?,
            retry_base_delay_ms: NonZeroU64::new(config.retry_base_delay_ms)
                .ok_or("retry_base_delay_ms must be positive")?,
            retry_max_delay_ms: NonZeroU64::new(config.retry_max_delay_ms)
                .ok_or("retry_max_delay_ms must be positive")?,
        },
    );
    let approval_service = Arc::new(RecoveryApprovalService::new(approval_store));

    Ok(Some(RecoveryRuntime {
        address: config.bind_address,
        tls: OwnedTlsMaterial {
            certificate: fs::read(config.server_certificate_file)?,
            private_key: fs::read(config.server_private_key_file)?,
            client_ca: fs::read(config.client_ca_file)?,
            timeout_ms: NonZeroU64::new(config.transport_timeout_ms)
                .ok_or("transport_timeout_ms must be positive")?,
        },
        control_plane,
        dispatcher: Arc::new(dispatcher),
        approval_service,
        local_policy,
        policy,
        signing_key,
        signing_key_id: config.command_signing_key_id,
        agent_id: config.verifier_agent_id,
        maximum_command_ttl_ms: config.max_command_ttl_ms,
        target_service_ids,
        verification_healthy_period_ms: config.verification_healthy_period_ms,
        verification_deadline_ms: config.verification_deadline_ms,
        verification_max_sample_gap_ms: config.verification_max_sample_gap_ms,
        retry_base_delay_ms: config.retry_base_delay_ms,
        retry_max_delay_ms: config.retry_max_delay_ms,
    }))
}

fn validate_config(
    config: &RecoveryConfig,
) -> Result<(), Box<dyn std::error::Error + Send + Sync>> {
    if config.require_eligible_model {
        return Err(
            "require_eligible_model is unsupported after replacing ML inference with deterministic rules"
                .into(),
        );
    }
    if config.bind_address.port() == 0
        || !config.bind_address.ip().is_loopback()
        || config.verifier_agent_id.is_nil()
        || config.policy_version == 0
        || config.max_pending_commands == 0
        || config.max_pending_commands > 10_000
        || config.max_connected_agents == 0
        || config.max_connected_agents > 1_000
        || config.verification_healthy_period_ms == 0
        || config.verification_deadline_ms <= config.verification_healthy_period_ms
        || config.verification_deadline_ms > 30_000
        || config.verification_max_sample_gap_ms == 0
        || config.verification_max_sample_gap_ms > config.verification_healthy_period_ms
        || config.retry_base_delay_ms == 0
        || config.retry_max_delay_ms < config.retry_base_delay_ms
        || config.retry_max_delay_ms > 30_000
        || config.max_command_ttl_ms == 0
        || config.max_command_ttl_ms > 3_600_000
        || config.max_clock_skew_ms == 0
        || config.max_clock_skew_ms > 300_000
        || config.transport_timeout_ms == 0
        || config.max_response_age_ms == 0
        || config.execution_timeout_ms == 0
        || config.journal_database.as_os_str().is_empty()
    {
        return Err("recovery runtime configuration is outside allowed bounds".into());
    }
    Ok(())
}

fn valid_key_id(value: &str) -> bool {
    !value.is_empty()
        && value.len() <= 64
        && value
            .bytes()
            .all(|byte| byte.is_ascii_alphanumeric() || matches!(byte, b'-' | b'_'))
}

fn decode_fixed<const N: usize>(
    value: &str,
) -> Result<[u8; N], Box<dyn std::error::Error + Send + Sync>> {
    let bytes = hex::decode(value)?;
    bytes
        .try_into()
        .map_err(|_| "recovery configuration hex value has an invalid length".into())
}

fn unix_time_ms() -> u64 {
    SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map_or(0, |elapsed| {
            u64::try_from(elapsed.as_millis()).unwrap_or(u64::MAX)
        })
}

const fn default_max_restarts() -> u8 {
    2
}
const fn default_max_retries() -> u8 {
    3
}
const fn default_cooldown_seconds() -> u64 {
    60
}
const fn default_max_command_ttl_ms() -> u64 {
    60_000
}
const fn default_clock_skew_ms() -> u64 {
    30_000
}
const fn default_max_pending() -> usize {
    256
}
const fn default_max_agents() -> usize {
    64
}
const fn default_transport_timeout_ms() -> u64 {
    5_000
}
const fn default_response_age_ms() -> u64 {
    5_000
}
const fn default_execution_timeout_ms() -> u64 {
    30_000
}
