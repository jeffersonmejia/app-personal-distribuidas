use std::{
    fs,
    path::{Path, PathBuf},
};

use serde::Deserialize;
use thiserror::Error;

use crate::features::agents::identity::domain::{AgentId, TargetId};

#[derive(Debug, Error)]
pub enum ConfigError {
    #[error("could not read agent configuration")]
    Read(#[from] std::io::Error),
    #[error("agent configuration is invalid TOML")]
    Parse(#[from] toml::de::Error),
    #[error("agent_id must be a non-nil UUID")]
    InvalidAgentId,
    #[error("state_database must not be empty")]
    EmptyDatabasePath,
    #[error("max_pending_commands must be between 1 and 10000")]
    InvalidPendingLimit,
    #[error("max_concurrent_commands must be between 1 and 64")]
    InvalidConcurrency,
    #[error("max_command_ttl_seconds must be between 1 and 3600")]
    InvalidCommandTtl,
    #[error("max_clock_skew_seconds must be between 0 and 300")]
    InvalidClockSkew,
    #[error("recovery executor configuration is invalid")]
    InvalidRecoveryConfiguration,
}

#[derive(Debug, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct AgentConfig {
    pub agent_id: AgentId,
    pub state_database: String,
    #[serde(default = "default_pending_limit")]
    pub max_pending_commands: usize,
    #[serde(default = "default_concurrency")]
    pub max_concurrent_commands: usize,
    #[serde(default = "default_command_ttl")]
    pub max_command_ttl_seconds: u64,
    #[serde(default = "default_clock_skew")]
    pub max_clock_skew_seconds: u64,
    #[serde(default)]
    pub recovery: Option<AgentRecoveryConfig>,
}

#[derive(Debug, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct AgentRecoveryConfig {
    pub control_plane_endpoint: String,
    pub server_name: String,
    pub ca_certificate_file: PathBuf,
    pub client_certificate_file: PathBuf,
    pub client_private_key_file: PathBuf,
    pub docker_socket_file: PathBuf,
    pub policy_version: u64,
    pub policy_digest_sha256: String,
    pub trusted_command_keys: Vec<AgentTrustedCommandKey>,
    pub targets: Vec<AgentTargetConfig>,
}

#[derive(Debug, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct AgentTrustedCommandKey {
    pub key_id: String,
    pub public_key_hex: String,
}

#[derive(Debug, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct AgentTargetConfig {
    pub target_id: TargetId,
    /// Full immutable 64-character Docker container ID, never a caller name.
    pub container_id: String,
    /// Closed RecoveryAction numeric values from agent.proto (1..=3).
    pub allowed_actions: Vec<i32>,
}

const fn default_pending_limit() -> usize {
    256
}

const fn default_concurrency() -> usize {
    1
}

const fn default_command_ttl() -> u64 {
    60
}

const fn default_clock_skew() -> u64 {
    30
}

impl AgentConfig {
    pub fn load(path: &Path) -> Result<Self, ConfigError> {
        let source = fs::read_to_string(path)?;
        let config: Self = toml::from_str(&source)?;
        config.validate()?;
        Ok(config)
    }

    pub fn validate(&self) -> Result<(), ConfigError> {
        if self.agent_id.is_nil() {
            return Err(ConfigError::InvalidAgentId);
        }
        if self.state_database.trim().is_empty() {
            return Err(ConfigError::EmptyDatabasePath);
        }
        if !(1..=10_000).contains(&self.max_pending_commands) {
            return Err(ConfigError::InvalidPendingLimit);
        }
        if !(1..=64).contains(&self.max_concurrent_commands) {
            return Err(ConfigError::InvalidConcurrency);
        }
        if !(1..=3_600).contains(&self.max_command_ttl_seconds) {
            return Err(ConfigError::InvalidCommandTtl);
        }
        if self.max_clock_skew_seconds > 300 {
            return Err(ConfigError::InvalidClockSkew);
        }
        if let Some(recovery) = &self.recovery {
            recovery.validate()?;
        }
        Ok(())
    }
}

impl AgentRecoveryConfig {
    fn validate(&self) -> Result<(), ConfigError> {
        use std::collections::BTreeSet;

        if !self.control_plane_endpoint.starts_with("https://")
            || self.server_name.trim().is_empty()
            || self.server_name.len() > 253
            || self.ca_certificate_file.as_os_str().is_empty()
            || self.client_certificate_file.as_os_str().is_empty()
            || self.client_private_key_file.as_os_str().is_empty()
            || !self.docker_socket_file.is_absolute()
            || self.policy_version == 0
            || self.policy_digest_sha256.len() != 64
            || !self
                .policy_digest_sha256
                .bytes()
                .all(|byte| byte.is_ascii_digit() || (b'a'..=b'f').contains(&byte))
            || self.trusted_command_keys.is_empty()
            || self.targets.is_empty()
        {
            return Err(ConfigError::InvalidRecoveryConfiguration);
        }

        let mut key_ids = BTreeSet::new();
        for key in &self.trusted_command_keys {
            if key.key_id.is_empty()
                || key.key_id.len() > 64
                || !key
                    .key_id
                    .bytes()
                    .all(|byte| byte.is_ascii_alphanumeric() || matches!(byte, b'-' | b'_'))
                || key.public_key_hex.len() != 64
                || !key
                    .public_key_hex
                    .bytes()
                    .all(|byte| byte.is_ascii_hexdigit())
                || !key_ids.insert(&key.key_id)
            {
                return Err(ConfigError::InvalidRecoveryConfiguration);
            }
        }

        let mut target_ids = BTreeSet::new();
        let mut container_ids = BTreeSet::new();
        for target in &self.targets {
            if target.target_id.is_nil()
                || target.container_id.len() != 64
                || !target
                    .container_id
                    .bytes()
                    .all(|byte| byte.is_ascii_digit() || (b'a'..=b'f').contains(&byte))
                || target.allowed_actions.is_empty()
                || target
                    .allowed_actions
                    .iter()
                    .any(|action| !(1..=3).contains(action))
                || target.allowed_actions.iter().collect::<BTreeSet<_>>().len()
                    != target.allowed_actions.len()
                || !target_ids.insert(target.target_id)
                || !container_ids.insert(&target.container_id)
            {
                return Err(ConfigError::InvalidRecoveryConfiguration);
            }
        }
        Ok(())
    }
}

#[cfg(test)]
mod tests {
    use super::{AgentConfig, ConfigError};
    use crate::features::agents::identity::domain::AgentId;

    fn valid_config() -> AgentConfig {
        AgentConfig {
            agent_id: AgentId::from_uuid(uuid::Uuid::from_u128(1)),
            state_database: "./state/agent.sqlite3".to_owned(),
            max_pending_commands: 256,
            max_concurrent_commands: 1,
            max_command_ttl_seconds: 60,
            max_clock_skew_seconds: 30,
            recovery: None,
        }
    }

    #[test]
    fn rejects_unbounded_or_zero_command_concurrency() {
        let mut config = valid_config();
        config.max_concurrent_commands = 0;
        assert!(matches!(
            config.validate(),
            Err(ConfigError::InvalidConcurrency)
        ));

        config.max_concurrent_commands = 65;
        assert!(matches!(
            config.validate(),
            Err(ConfigError::InvalidConcurrency)
        ));
    }

    #[test]
    fn rejects_nil_identity_and_empty_database_path() {
        let mut config = valid_config();
        config.agent_id = AgentId::from_uuid(uuid::Uuid::nil());
        assert!(matches!(
            config.validate(),
            Err(ConfigError::InvalidAgentId)
        ));

        config.agent_id = AgentId::from_uuid(uuid::Uuid::from_u128(1));
        config.state_database.clear();
        assert!(matches!(
            config.validate(),
            Err(ConfigError::EmptyDatabasePath)
        ));
    }
}
