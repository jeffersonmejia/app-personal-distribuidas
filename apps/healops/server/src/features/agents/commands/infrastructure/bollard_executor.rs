//! Typed Docker Engine access for the isolated WSL agent.
//!
//! This adapter accepts only signed, locally allowlisted commands and exact
//! container IDs from its protected configuration. It never accepts shell
//! text, container names, image references, or remote Docker endpoints.

use std::os::unix::fs::FileTypeExt;
use std::{collections::BTreeMap, fs, path::Path, sync::Arc, time::Duration};

use crate::features::agents::{
    commands::{
        application::ports::{
            ExecutorError, ExecutorObservation, ExecutorOutcome, RecoveryExecutor, TargetHealth,
        },
        domain::{CommandVerifier, LocalPolicy, RecoveryAction, SignedCommand},
    },
    identity::domain::TargetId,
    telemetry::{ContainerState, ContainerStatus},
};
use bollard::{API_DEFAULT_VERSION, Docker, query_parameters::RestartContainerOptionsBuilder};

const DOCKER_REQUEST_TIMEOUT_SECONDS: u64 = 15;

pub struct BollardRecoveryExecutor {
    docker: Docker,
    verifier: CommandVerifier,
    local_policy: LocalPolicy,
    container_ids: BTreeMap<TargetId, String>,
    clock: Arc<dyn Fn() -> u64 + Send + Sync>,
}

impl BollardRecoveryExecutor {
    /// Connects only to a local Unix socket and refuses daemons that do not
    /// explicitly report Docker rootless mode.
    pub async fn connect_rootless(
        socket_path: &Path,
        verifier: CommandVerifier,
        local_policy: LocalPolicy,
        container_ids: BTreeMap<TargetId, String>,
        clock: Arc<dyn Fn() -> u64 + Send + Sync>,
    ) -> Result<Self, ExecutorConfigurationError> {
        if !socket_path.is_absolute()
            || container_ids.is_empty()
            || container_ids.iter().any(|(target, id)| {
                target.is_nil()
                    || id.len() != 64
                    || !id
                        .bytes()
                        .all(|byte| byte.is_ascii_digit() || (b'a'..=b'f').contains(&byte))
                    || !local_policy.allows_target(*target)
            })
        {
            return Err(ExecutorConfigurationError::Invalid);
        }
        if !fs::symlink_metadata(socket_path)
            .map(|metadata| metadata.file_type().is_socket())
            .unwrap_or(false)
        {
            return Err(ExecutorConfigurationError::Invalid);
        }
        let socket = socket_path
            .to_str()
            .ok_or(ExecutorConfigurationError::Invalid)?;
        let docker =
            Docker::connect_with_unix(socket, DOCKER_REQUEST_TIMEOUT_SECONDS, API_DEFAULT_VERSION)
                .map_err(|_| ExecutorConfigurationError::Unavailable)?;
        let info = docker
            .info()
            .await
            .map_err(|_| ExecutorConfigurationError::Unavailable)?;
        let rootless = info.security_options.as_ref().is_some_and(|options| {
            options
                .iter()
                .any(|option| option.eq_ignore_ascii_case("name=rootless"))
        });
        if !rootless {
            return Err(ExecutorConfigurationError::RootlessRequired);
        }
        Ok(Self {
            docker,
            verifier,
            local_policy,
            container_ids,
            clock,
        })
    }

    fn container_id(&self, target: TargetId) -> Result<&str, ExecutorError> {
        self.container_ids
            .get(&target)
            .map(String::as_str)
            .ok_or(ExecutorError::NotAllowed)
    }

    async fn inspect(
        &self,
        container_id: &str,
    ) -> Result<bollard::models::ContainerInspectResponse, ExecutorError> {
        tokio::time::timeout(
            Duration::from_secs(DOCKER_REQUEST_TIMEOUT_SECONDS),
            self.docker.inspect_container(container_id, None),
        )
        .await
        .map_err(|_| ExecutorError::Unavailable)?
        .map_err(|_| ExecutorError::Unavailable)
    }
}

#[derive(Clone, Copy, Debug, Eq, PartialEq, thiserror::Error)]
pub enum ExecutorConfigurationError {
    #[error("rootless Docker executor configuration is invalid")]
    Invalid,
    #[error("local Docker Engine is unavailable")]
    Unavailable,
    #[error("Docker Engine did not confirm rootless mode")]
    RootlessRequired,
}

#[async_trait::async_trait]
impl RecoveryExecutor for BollardRecoveryExecutor {
    async fn execute(&self, command: &SignedCommand) -> Result<ExecutorObservation, ExecutorError> {
        let now = (self.clock)();
        self.verifier
            .verify(command, &self.local_policy, now)
            .map_err(|error| match error {
                crate::features::agents::commands::domain::CommandValidationError::WrongAgent
                | crate::features::agents::commands::domain::CommandValidationError::UntrustedKey
                | crate::features::agents::commands::domain::CommandValidationError::InvalidSignature => {
                    ExecutorError::Authentication
                }
                crate::features::agents::commands::domain::CommandValidationError::TargetNotAllowed
                | crate::features::agents::commands::domain::CommandValidationError::ActionNotAllowed => {
                    ExecutorError::NotAllowed
                }
                crate::features::agents::commands::domain::CommandValidationError::Expired
                | crate::features::agents::commands::domain::CommandValidationError::IssuedTooFarInFuture
                | crate::features::agents::commands::domain::CommandValidationError::PolicyMismatch => {
                    ExecutorError::StaleCommand
                }
                _ => ExecutorError::Rejected,
            })?;
        let container_id = self.container_id(command.target_id)?;
        let outcome = match command.action {
            RecoveryAction::Inspect => {
                let response = self.inspect(container_id).await?;
                let status = response
                    .state
                    .as_ref()
                    .and_then(|state| state.status.as_ref())
                    .and_then(|status| ContainerStatus::parse(status.as_ref()))
                    .ok_or(ExecutorError::InvalidResponse)?;
                ExecutorOutcome::Inspected(ContainerState {
                    running: status == ContainerStatus::Running,
                    status,
                })
            }
            RecoveryAction::HealthCheck => {
                let response = self.inspect(container_id).await?;
                let state = response.state.ok_or(ExecutorError::InvalidResponse)?;
                let container_status = state
                    .status
                    .as_ref()
                    .and_then(|status| ContainerStatus::parse(status.as_ref()));
                let health = if container_status != Some(ContainerStatus::Running) {
                    TargetHealth::Unhealthy
                } else {
                    match state.health.and_then(|health| health.status) {
                        Some(status) if status.as_ref().eq_ignore_ascii_case("healthy") => {
                            TargetHealth::Healthy
                        }
                        Some(status) if status.as_ref().eq_ignore_ascii_case("unhealthy") => {
                            TargetHealth::Unhealthy
                        }
                        _ => TargetHealth::Unknown,
                    }
                };
                ExecutorOutcome::HealthChecked(health)
            }
            RecoveryAction::RestartApprovedContainer => {
                // A transport error after this request may hide a successful restart.
                // The caller must reconcile; it must never blindly send it again.
                let options = RestartContainerOptionsBuilder::default().t(10).build();
                match tokio::time::timeout(
                    Duration::from_secs(DOCKER_REQUEST_TIMEOUT_SECONDS),
                    self.docker.restart_container(container_id, Some(options)),
                )
                .await
                {
                    Ok(Ok(())) => ExecutorOutcome::RestartAcknowledged,
                    Ok(Err(_)) | Err(_) => return Err(ExecutorError::OutcomeUnknown),
                }
            }
        };
        Ok(ExecutorObservation {
            command_id: command.command_id,
            target_id: command.target_id,
            observed_at_unix_ms: (self.clock)(),
            outcome,
        })
    }
}
