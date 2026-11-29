use std::{process::Stdio, sync::Arc, time::Duration};

use chrono::Utc;
use tokio::{process::Command, sync::Mutex, time::timeout};

use super::domain::{Application, ContainerObservation, ContainerState, ContainerStatus};

#[async_trait::async_trait]
impl super::application::ContainerStateSource for WslDockerReader {
    async fn inspect_all(&self) -> Vec<ContainerObservation> {
        WslDockerReader::inspect_all(self).await
    }
}

const COMMAND_TIMEOUT: Duration = Duration::from_secs(3);
const MAX_OUTPUT_BYTES: usize = 16 * 1024;

#[derive(Clone, Debug)]
pub struct WslDockerReader {
    distribution: Arc<str>,
    container_suffix: Arc<str>,
    rootless_verified: Arc<Mutex<bool>>,
}

impl WslDockerReader {
    pub fn new(distribution: &str, container_suffix: &str) -> Result<Self, ReaderError> {
        if !valid_distribution_name(distribution) {
            return Err(ReaderError::InvalidDistribution);
        }
        if !valid_container_suffix(container_suffix) {
            return Err(ReaderError::InvalidContainerSuffix);
        }
        Ok(Self {
            distribution: Arc::from(distribution),
            container_suffix: Arc::from(container_suffix),
            rootless_verified: Arc::new(Mutex::new(false)),
        })
    }

    /// Checks Docker's rootless security option before any container inspection.
    /// The check is cached after success and retried after failures.
    pub async fn verify_rootless(&self) -> Result<(), ReaderError> {
        let mut verified = self.rootless_verified.lock().await;
        if *verified {
            return Ok(());
        }
        let output = run_wsl_docker(
            &self.distribution,
            &["info", "--format", "{{json .SecurityOptions}}"],
        )
        .await?;
        let options: Vec<String> =
            serde_json::from_slice(&output).map_err(|_| ReaderError::MalformedOutput)?;
        if !options.iter().any(|option| option == "name=rootless") {
            return Err(ReaderError::RootlessRequired);
        }
        *verified = true;
        Ok(())
    }

    pub async fn inspect(&self, application: Application) -> ContainerObservation {
        if self.verify_rootless().await.is_err() {
            return ContainerObservation::unknown(application);
        }

        let container_name = format!(
            "{}{suffix}",
            application.name(),
            suffix = self.container_suffix
        );
        let output = run_wsl_docker(
            &self.distribution,
            &["inspect", "--format", "{{json .State}}", &container_name],
        )
        .await;
        let Ok(output) = output else {
            return ContainerObservation::unknown(application);
        };
        let Ok(state) = parse_container_state(&output) else {
            return ContainerObservation::unknown(application);
        };

        ContainerObservation::Known {
            application,
            state,
            observed_at: Utc::now(),
        }
    }

    /// Reads the fixed inventory in one WSL process so command startup overhead
    /// does not create gaps in the one-second observation cadence.
    pub async fn inspect_all(&self) -> Vec<ContainerObservation> {
        if self.verify_rootless().await.is_err() {
            return Application::ALL
                .into_iter()
                .map(ContainerObservation::unknown)
                .collect();
        }

        let names: Vec<_> = Application::ALL
            .into_iter()
            .map(|application| {
                format!(
                    "{}{suffix}",
                    application.name(),
                    suffix = self.container_suffix
                )
            })
            .collect();
        let mut docker_args = vec![
            "inspect".to_owned(),
            "--format".to_owned(),
            "{{json .State}}".to_owned(),
        ];
        docker_args.extend(names);
        let docker_args: Vec<_> = docker_args.iter().map(String::as_str).collect();
        let Ok(output) = run_wsl_docker(&self.distribution, &docker_args).await else {
            return Application::ALL
                .into_iter()
                .map(ContainerObservation::unknown)
                .collect();
        };

        let mut observations = Vec::with_capacity(Application::ALL.len());
        for (application, line) in Application::ALL
            .into_iter()
            .zip(output.split(|byte| *byte == b'\n'))
        {
            let observation = parse_container_state(line)
                .map(|state| ContainerObservation::Known {
                    application,
                    state,
                    observed_at: Utc::now(),
                })
                .unwrap_or_else(|_| ContainerObservation::unknown(application));
            observations.push(observation);
        }
        while observations.len() < Application::ALL.len() {
            observations.push(ContainerObservation::unknown(
                Application::ALL[observations.len()],
            ));
        }
        observations
    }
}

#[derive(Clone, Copy, Debug, Eq, PartialEq, thiserror::Error)]
pub enum ReaderError {
    #[error("WSL command timed out after 3 seconds")]
    Timeout,
    #[error("WSL or Docker command failed")]
    CommandFailed,
    #[error("WSL or Docker output exceeded the 16 KiB limit")]
    OutputTooLarge,
    #[error("WSL or Docker returned malformed JSON/state")]
    MalformedOutput,
    #[error("Docker Engine is not confirmed to be rootless")]
    RootlessRequired,
    #[error("invalid WSL distribution name")]
    InvalidDistribution,
    #[error("invalid microservices container suffix")]
    InvalidContainerSuffix,
}

async fn run_wsl_docker(distribution: &str, docker_args: &[&str]) -> Result<Vec<u8>, ReaderError> {
    let mut command = Command::new("wsl.exe");
    command
        .arg("-d")
        .arg(distribution)
        .arg("--")
        .arg("docker")
        .args(docker_args)
        .stdin(Stdio::null())
        .stderr(Stdio::null())
        .kill_on_drop(true);

    let output = timeout(COMMAND_TIMEOUT, command.output())
        .await
        .map_err(|_| ReaderError::Timeout)?
        .map_err(|_| ReaderError::CommandFailed)?;
    if !output.status.success() {
        return Err(ReaderError::CommandFailed);
    }
    if output.stdout.len() > MAX_OUTPUT_BYTES {
        return Err(ReaderError::OutputTooLarge);
    }
    Ok(output.stdout)
}

fn parse_container_state(output: &[u8]) -> Result<ContainerState, ReaderError> {
    let state: serde_json::Value =
        serde_json::from_slice(output).map_err(|_| ReaderError::MalformedOutput)?;
    let running = state
        .get("Running")
        .and_then(serde_json::Value::as_bool)
        .ok_or(ReaderError::MalformedOutput)?;
    let status = state
        .get("Status")
        .and_then(serde_json::Value::as_str)
        .and_then(ContainerStatus::parse)
        .ok_or(ReaderError::MalformedOutput)?;
    let state = ContainerState { running, status };
    if !state.is_consistent() {
        return Err(ReaderError::MalformedOutput);
    }
    Ok(state)
}

fn valid_distribution_name(name: &str) -> bool {
    !name.is_empty()
        && name.len() <= 64
        && name
            .bytes()
            .all(|byte| byte.is_ascii_alphanumeric() || matches!(byte, b'.' | b'_' | b'-'))
}

fn valid_container_suffix(suffix: &str) -> bool {
    suffix.is_empty()
        || ((2..=25).contains(&suffix.len())
            && suffix.starts_with('-')
            && suffix[1..]
                .bytes()
                .all(|byte| byte.is_ascii_lowercase() || byte.is_ascii_digit() || byte == b'-'))
}

#[cfg(test)]
mod tests {
    use super::{
        ReaderError, parse_container_state, valid_container_suffix, valid_distribution_name,
    };
    use crate::features::agents::telemetry::{Application, ContainerStatus, WslDockerReader};

    #[test]
    fn distribution_names_are_restricted_to_a_simple_identifier() {
        assert!(valid_distribution_name("Ubuntu-24.04"));
        assert!(!valid_distribution_name(""));
        assert!(!valid_distribution_name("Ubuntu; docker ps"));
        assert!(!valid_distribution_name("../Ubuntu"));
        assert!(WslDockerReader::new("Ubuntu-24.04", "-s003signals").is_ok());
        assert!(WslDockerReader::new("Ubuntu;docker", "-s003signals").is_err());
        assert!(valid_container_suffix("-s003signals"));
        assert!(WslDockerReader::new("Ubuntu", "").is_ok());
        assert!(!valid_container_suffix(&format!("-{}", "a".repeat(25))));
        assert!(!valid_container_suffix("s003signals"));
        assert!(!valid_container_suffix("-signals;docker"));
    }

    #[test]
    fn container_name_allowlist_is_exact_and_complete() {
        assert_eq!(
            Application::from_container_name("microservices-products"),
            Some(Application::Products)
        );
        assert_eq!(
            Application::from_container_name("microservices-products-extra"),
            None
        );
        assert_eq!(Application::from_container_name("aiops-server"), None);
    }

    #[test]
    fn parses_only_running_and_status_from_docker_state_json() {
        let state = parse_container_state(
            br#"{"Running":true,"Status":"running","Env":["SECRET=hidden"]}"#,
        )
        .expect("valid .State JSON");
        assert!(state.running);
        assert_eq!(state.status, ContainerStatus::Running);

        let stopped = parse_container_state(br#"{"Running":false,"Status":"exited"}"#)
            .expect("valid stopped state");
        assert!(!stopped.running);
        assert_eq!(stopped.status, ContainerStatus::Exited);
    }

    #[test]
    fn malformed_or_unknown_status_is_unknown_instead_of_up_or_down() {
        assert_eq!(
            parse_container_state(br#"{"Running":true}"#),
            Err(ReaderError::MalformedOutput)
        );
        assert_eq!(
            parse_container_state(br#"{"Running":"true","Status":"running"}"#),
            Err(ReaderError::MalformedOutput)
        );
        assert_eq!(
            parse_container_state(br#"{"Running":false,"Status":"mystery"}"#),
            Err(ReaderError::MalformedOutput)
        );
    }
}
