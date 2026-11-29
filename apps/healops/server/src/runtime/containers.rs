//! Deterministic, read-only container monitoring, independent of metrics and SQL availability.
use axum::{Json, Router, extract::State, routing::get};
use chrono::Utc;
use serde::{Deserialize, Serialize};
use std::{env, process::Stdio, sync::Arc, time::Duration};
use tokio::{process::Command, sync::RwLock};

#[derive(Clone, Deserialize, Serialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct Target {
    pub name: String,
    pub label: String,
    pub kind: String,
    /// "docker" for the local engine, or "wsl" for the configured WSL distribution.
    pub engine: String,
    #[serde(default)]
    pub depends_on: Vec<String>,
}

#[derive(Clone, Serialize)]
#[serde(rename_all = "camelCase")]
struct Observation {
    #[serde(flatten)]
    target: Target,
    state: String,
    observed_at: Option<String>,
    changed_at: Option<String>,
    affected_by: Vec<String>,
}

#[derive(Clone, Serialize)]
#[serde(rename_all = "camelCase")]
struct Snapshot {
    mode: &'static str,
    checked_at: Option<String>,
    items: Vec<Observation>,
}

#[derive(Clone)]
struct Monitor {
    snapshot: Arc<RwLock<Snapshot>>,
}

pub(crate) fn load_targets() -> Result<Vec<Target>, Box<dyn std::error::Error>> {
    let targets: Vec<Target> = match env::var("AIOPS_CONTAINER_TARGETS_FILE") {
        Ok(path) => serde_json::from_str(&std::fs::read_to_string(path)?)?,
        Err(_) => vec![
            Target {
                name: "microservices-auth".into(),
                label: "Auth".into(),
                kind: "service".into(),
                engine: "wsl".into(),
                depends_on: vec!["app-personal-distribuidas-microservices-postgres-1".into()],
            },
            Target {
                name: "microservices-products".into(),
                label: "Products".into(),
                kind: "service".into(),
                engine: "wsl".into(),
                depends_on: vec!["app-personal-distribuidas-microservices-postgres-1".into()],
            },
            Target {
                name: "microservices-orders".into(),
                label: "Orders".into(),
                kind: "service".into(),
                engine: "wsl".into(),
                depends_on: vec![
                    "app-personal-distribuidas-microservices-postgres-1".into(),
                    "microservices-products".into(),
                ],
            },
            Target {
                name: "app-personal-distribuidas-microservices-postgres-1".into(),
                label: "PostgreSQL".into(),
                kind: "database".into(),
                engine: "docker".into(),
                depends_on: vec![],
            },
        ],
    };
    if targets.is_empty() || targets.len() > 100 {
        return Err("container inventory must contain 1..100 targets".into());
    }
    let mut names = std::collections::HashSet::new();
    for target in &targets {
        if target.name.is_empty()
            || !names.insert(target.name.clone())
            || !target
                .name
                .bytes()
                .all(|b| b.is_ascii_alphanumeric() || b"_.-".contains(&b))
            || !matches!(target.engine.as_str(), "docker" | "wsl")
            || !matches!(target.kind.as_str(), "service" | "database")
        {
            return Err("invalid container inventory".into());
        }
    }
    if targets
        .iter()
        .any(|t| t.depends_on.iter().any(|name| !names.contains(name)))
    {
        return Err("unknown container dependency".into());
    }
    Ok(targets)
}

pub fn router() -> Result<Router, Box<dyn std::error::Error>> {
    let targets = load_targets()?;
    let monitor = Monitor {
        snapshot: Arc::new(RwLock::new(Snapshot {
            mode: "containers",
            checked_at: None,
            items: targets
                .iter()
                .map(|target| Observation {
                    target: target.clone(),
                    state: "UNKNOWN".into(),
                    observed_at: None,
                    changed_at: None,
                    affected_by: vec![],
                })
                .collect(),
        })),
    };
    let cache = monitor.snapshot.clone();
    tokio::spawn(async move {
        let mut interval = tokio::time::interval(Duration::from_secs(3));
        interval.set_missed_tick_behavior(tokio::time::MissedTickBehavior::Skip);
        loop {
            interval.tick().await;
            let (local, wsl) = tokio::join!(inventory("docker"), async {
                if targets.iter().any(|t| t.engine == "wsl") {
                    inventory("wsl").await
                } else {
                    None
                }
            });
            let now = Utc::now().to_rfc3339();
            let mut snapshot = cache.write().await;
            for item in &mut snapshot.items {
                let inventory = if item.target.engine == "wsl" {
                    &wsl
                } else {
                    &local
                };
                let state = match inventory {
                    None => "UNKNOWN",
                    Some(rows) => match rows.iter().find(|row| row.names == item.target.name) {
                        None => "MISSING",
                        Some(row) if row.state == "running" => "RUNNING",
                        Some(_) => "STOPPED",
                    },
                };
                if item.state != state {
                    item.changed_at = Some(now.clone());
                }
                item.state = state.into();
                item.observed_at = inventory.as_ref().map(|_| now.clone());
            }
            let down: std::collections::HashSet<_> = snapshot
                .items
                .iter()
                .filter(|i| matches!(i.state.as_str(), "STOPPED" | "MISSING"))
                .map(|i| i.target.name.clone())
                .collect();
            for item in &mut snapshot.items {
                item.affected_by = item
                    .target
                    .depends_on
                    .iter()
                    .filter(|name| down.contains(*name))
                    .cloned()
                    .collect();
            }
            snapshot.checked_at = Some(now);
        }
    });
    Ok(Router::new()
        .route("/api/v1/containers", get(read))
        .with_state(monitor))
}

#[derive(Deserialize)]
struct DockerRow {
    #[serde(rename = "Names")]
    names: String,
    #[serde(rename = "State")]
    state: String,
}

async fn inventory(engine: &str) -> Option<Vec<DockerRow>> {
    let mut command = if engine == "wsl" {
        let mut command = Command::new("wsl.exe");
        command.args([
            "-d",
            &env::var("AIOPS_OBSERVER_WSL_DISTRIBUTION").unwrap_or_else(|_| "Ubuntu".into()),
            "--exec",
            "docker",
        ]);
        command
    } else {
        Command::new("docker")
    };
    command
        .args(["container", "ls", "--all", "--format", "{{json .}}"])
        .stdin(Stdio::null())
        .stderr(Stdio::null())
        .kill_on_drop(true);
    let output = tokio::time::timeout(Duration::from_secs(15), command.output())
        .await
        .ok()?
        .ok()?;
    if !output.status.success() || output.stdout.len() > 1024 * 1024 {
        return None;
    }
    std::str::from_utf8(&output.stdout)
        .ok()?
        .lines()
        .filter(|line| !line.trim().is_empty())
        .map(serde_json::from_str)
        .collect::<Result<Vec<_>, _>>()
        .ok()
}

async fn read(State(monitor): State<Monitor>) -> Json<Snapshot> {
    Json(monitor.snapshot.read().await.clone())
}
