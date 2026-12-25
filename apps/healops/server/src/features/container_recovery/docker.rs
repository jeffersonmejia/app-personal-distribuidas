use crate::runtime::containers::Target;
use serde::Deserialize;
use std::{collections::BTreeMap, process::Stdio, time::Duration};
use tokio::process::Command;

#[derive(Clone, Deserialize)]
pub struct Probe {
    pub id: String,
    pub name: String,
    pub state: String,
    pub health: Option<Health>,
    pub labels: Option<BTreeMap<String, String>>,
}
#[derive(Clone, Deserialize)]
#[serde(rename_all = "PascalCase")]
pub struct Health {
    pub status: String,
    #[serde(default)]
    pub log: Vec<HealthLog>,
}
#[derive(Clone, Deserialize)]
#[serde(rename_all = "PascalCase")]
pub struct HealthLog {
    pub exit_code: i32,
    pub end: String,
}
impl Probe {
    pub fn healthy(&self) -> bool {
        self.state == "running"
            && self.health.as_ref().is_some_and(|h| {
                h.status == "healthy"
                    && h.log.last().is_some_and(|log| {
                        log.exit_code == 0
                            && chrono::DateTime::parse_from_rfc3339(&log.end).is_ok_and(|time| {
                                (0..=60_000)
                                    .contains(&(super::model::now() - time.timestamp_millis()))
                            })
                    })
            })
    }
    pub fn stable_after(&self, since: i64) -> bool {
        self.healthy()
            && self.health.as_ref().is_some_and(|h| {
                h.log.len() >= 3
                    && h.log.iter().rev().take(3).all(|log| {
                        log.exit_code == 0
                            && chrono::DateTime::parse_from_rfc3339(&log.end)
                                .is_ok_and(|t| t.timestamp_millis() > since)
                    })
            })
    }
    pub fn failed(&self) -> bool {
        matches!(self.state.as_str(), "exited" | "dead")
            || self.state == "running"
                && self
                    .health
                    .as_ref()
                    .is_some_and(|h| h.status == "unhealthy")
    }
    pub fn owned(&self, service: &str) -> bool {
        self.id.len() == 64
            && self.id.bytes().all(|b| b.is_ascii_hexdigit())
            && self.name == format!("/healops-protection-{service}-1")
            && self.labels.as_ref().is_some_and(|labels| {
                labels
                    .get("com.docker.compose.project")
                    .is_some_and(|v| v == "healops-protection")
                    && labels
                        .get("com.docker.compose.service")
                        .is_some_and(|v| v == service)
            })
    }
}

pub async fn inspect(targets: &[Target]) -> Option<BTreeMap<String, Probe>> {
    let names: Vec<_> = targets
        .iter()
        .filter(|t| t.engine == "docker")
        .map(|t| t.name.as_str())
        .collect();
    if names.is_empty() {
        return None;
    }
    let format = r#"{"id":{{json .Id}},"name":{{json .Name}},"state":{{json .State.Status}},"health":{{if .State.Health}}{{json .State.Health}}{{else}}null{{end}},"labels":{{json .Config.Labels}}}"#;
    let mut command = Command::new("docker");
    command
        .args(["container", "inspect", "--format", format])
        .args(names)
        .stdin(Stdio::null())
        .stderr(Stdio::null())
        .kill_on_drop(true);
    let output = tokio::time::timeout(Duration::from_secs(5), command.output())
        .await
        .ok()?
        .ok()?;
    if output.stdout.is_empty() || output.stdout.len() > 1024 * 1024 {
        return None;
    }
    let rows: Vec<Probe> = std::str::from_utf8(&output.stdout)
        .ok()?
        .lines()
        .filter(|line| !line.is_empty())
        .map(serde_json::from_str)
        .collect::<Result<_, _>>()
        .ok()?;
    Some(
        rows.into_iter()
            .map(|probe| (probe.name.trim_start_matches('/').to_owned(), probe))
            .collect(),
    )
}

pub async fn restart(id: &str) -> &'static str {
    let mut command = Command::new("docker");
    command
        .args(["container", "restart", "--time", "15", id])
        .stdin(Stdio::null())
        .stdout(Stdio::null())
        .stderr(Stdio::null())
        .kill_on_drop(true);
    match tokio::time::timeout(Duration::from_secs(30), command.status()).await {
        Ok(Ok(status)) if status.success() => "ACKNOWLEDGED",
        // A failed transport cannot prove whether Docker accepted the operation.
        _ => "OUTCOME_UNKNOWN",
    }
}
