use std::{fmt, time::Duration};

use async_trait::async_trait;
use reqwest::Client;
use serde::{Deserialize, Serialize};
use serde_json::json;

use crate::features::{
    agents::{commands::domain::RecoveryAction, identity::domain::TargetId},
    policies::domain::RecoveryPolicy,
};

const DEFAULT_LLM_MODEL: &str = "llama3.2";
const DEFAULT_LOG_LINES: usize = 50;
const DEFAULT_TIMEOUT_SECS: u64 = 15;

#[derive(Clone, Debug, Eq, PartialEq)]
pub enum LlmDiagnosisError {
    Disabled,
    InvalidConfig,
    RequestFailed(String),
    InvalidResponse(String),
}

impl fmt::Display for LlmDiagnosisError {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        match self {
            Self::Disabled => f.write_str("LLM diagnosis adapter is disabled"),
            Self::InvalidConfig => f.write_str("LLM diagnosis configuration is invalid"),
            Self::RequestFailed(msg) => write!(f, "LLM request failed: {msg}"),
            Self::InvalidResponse(msg) => write!(f, "LLM returned an invalid diagnosis: {msg}"),
        }
    }
}

impl std::error::Error for LlmDiagnosisError {}

#[derive(Clone, Debug, Eq, PartialEq)]
pub struct LlmDiagnosisConfig {
    pub enabled: bool,
    pub base_url: String,
    pub model: String,
    pub api_key: Option<String>,
    pub log_tail_lines: usize,
    pub timeout: Duration,
}

impl LlmDiagnosisConfig {
    pub fn from_env() -> Self {
        let enabled = std::env::var("AIOPS_LLM_ENABLED").ok().is_some_and(|v| {
            matches!(v.trim().to_ascii_lowercase().as_str(), "1" | "true" | "yes")
        });
        let base_url = std::env::var("AIOPS_LLM_BASE_URL")
            .ok()
            .map(|v| v.trim().trim_end_matches('/').to_owned())
            .filter(|v| !v.is_empty())
            .unwrap_or_else(|| "http://127.0.0.1:11434".to_owned());
        let model = std::env::var("AIOPS_LLM_MODEL")
            .ok()
            .map(|v| v.trim().to_owned())
            .filter(|v| !v.is_empty())
            .unwrap_or_else(|| DEFAULT_LLM_MODEL.to_owned());
        let api_key = std::env::var("AIOPS_LLM_API_KEY")
            .ok()
            .map(|v| v.trim().to_owned())
            .filter(|v| !v.is_empty());
        let log_tail_lines = std::env::var("AIOPS_LLM_LOG_LINES")
            .ok()
            .and_then(|v| v.parse::<usize>().ok())
            .map(|n| n.clamp(5, 200))
            .unwrap_or(DEFAULT_LOG_LINES);
        let timeout_secs = std::env::var("AIOPS_LLM_TIMEOUT_SECS")
            .ok()
            .and_then(|v| v.parse::<u64>().ok())
            .map(|n| n.clamp(2, 60))
            .unwrap_or(DEFAULT_TIMEOUT_SECS);
        Self {
            enabled,
            base_url,
            model,
            api_key,
            log_tail_lines,
            timeout: Duration::from_secs(timeout_secs),
        }
    }
}

#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct IncidentMetricsWindow {
    pub service_id: String,
    pub container_name: String,
    pub requests_per_second: Option<f64>,
    pub http5xx_rate: Option<f64>,
    pub http_p95_milliseconds: Option<f64>,
    pub cpu_usage_ratio: Option<f64>,
    pub memory_usage_ratio: Option<f64>,
}

#[async_trait]
pub trait ContainerLogProvider: Send + Sync {
    async fn tail_logs(&self, container_name: &str, max_lines: usize) -> Vec<String>;
}

/// Default log collector: uses `bollard` when the `agent-executor` feature is enabled,
/// and degrades safely to empty logs otherwise.
#[derive(Clone, Debug, Default)]
pub struct BollardContainerLogProvider;

#[async_trait]
impl ContainerLogProvider for BollardContainerLogProvider {
    #[cfg(feature = "agent-executor")]
    async fn tail_logs(&self, container_name: &str, max_lines: usize) -> Vec<String> {
        use bollard::{Docker, query_parameters::LogsOptionsBuilder};
        use futures_util::StreamExt as _;

        let Ok(docker) = Docker::connect_with_local_defaults() else {
            return Vec::new();
        };
        let options = LogsOptionsBuilder::default()
            .stdout(true)
            .stderr(true)
            .tail(&max_lines.to_string())
            .build();
        let mut stream = docker.logs(container_name, Some(options));
        let mut lines = Vec::new();
        while let Some(item) = stream.next().await {
            if let Ok(output) = item {
                let text = output.to_string();
                let trimmed = text.trim();
                if !trimmed.is_empty() {
                    lines.push(trimmed.to_owned());
                }
            }
            if lines.len() >= max_lines {
                break;
            }
        }
        lines
    }

    #[cfg(not(feature = "agent-executor"))]
    async fn tail_logs(&self, _container_name: &str, _max_lines: usize) -> Vec<String> {
        Vec::new()
    }
}

#[derive(Clone, Debug, Eq, PartialEq, Serialize, Deserialize)]
#[serde(tag = "status", rename_all = "camelCase")]
pub enum ProposedActionDecision {
    AllowedPendingApproval {
        action: String,
        requires_human_approval: bool,
    },
    RejectedOutsideAllowlist {
        requested_action: String,
        reason: String,
    },
    NoActionProposed,
}

#[derive(Clone, Debug, Eq, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct LlmDiagnosisProposal {
    pub root_cause_summary: String,
    pub evidence: Vec<String>,
    pub proposed_action: Option<RecoveryAction>,
    pub decision: ProposedActionDecision,
    pub log_lines_analyzed: usize,
    pub model: String,
}

#[derive(Deserialize)]
struct ChatCompletionResponse {
    choices: Vec<ChatChoice>,
}

#[derive(Deserialize)]
struct ChatChoice {
    message: ChatMessage,
}

#[derive(Deserialize)]
struct ChatMessage {
    content: String,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct RawLlmDiagnosis {
    root_cause_summary: String,
    #[serde(default)]
    evidence: Vec<String>,
    #[serde(default)]
    proposed_action: Option<String>,
}

pub fn parse_allowlisted_action(raw: &str) -> Option<RecoveryAction> {
    match raw.trim().to_ascii_lowercase().as_str() {
        "inspect" => Some(RecoveryAction::Inspect),
        "health_check" | "healthcheck" => Some(RecoveryAction::HealthCheck),
        "restart_approved_container" | "restart_container" | "restart" => {
            Some(RecoveryAction::RestartApprovedContainer)
        }
        _ => None,
    }
}

pub fn action_name(action: RecoveryAction) -> &'static str {
    match action {
        RecoveryAction::Inspect => "inspect",
        RecoveryAction::HealthCheck => "health_check",
        RecoveryAction::RestartApprovedContainer => "restart_approved_container",
    }
}

/// Opt-in OpenAI/Ollama-compatible LLM diagnosis adapter.
/// Advisory only: every proposed action is checked against `RecoveryPolicy`'s allowlist
/// and MUST still pass `RecoveryApprovalService`, Ed25519 command signing, mTLS, and V7/V8 audit.
#[derive(Clone)]
pub struct LlmDiagnosisAdapter {
    config: LlmDiagnosisConfig,
    client: Client,
}

impl LlmDiagnosisAdapter {
    pub fn new(config: LlmDiagnosisConfig) -> Result<Self, LlmDiagnosisError> {
        if config.enabled
            && !config.base_url.starts_with("http://")
            && !config.base_url.starts_with("https://")
        {
            return Err(LlmDiagnosisError::InvalidConfig);
        }
        let client = Client::builder()
            .timeout(config.timeout)
            .build()
            .map_err(|_| LlmDiagnosisError::InvalidConfig)?;
        Ok(Self { config, client })
    }

    pub fn from_env() -> Result<Self, LlmDiagnosisError> {
        Self::new(LlmDiagnosisConfig::from_env())
    }

    pub fn is_enabled(&self) -> bool {
        self.config.enabled
    }

    pub async fn diagnose_incident(
        &self,
        target_id: TargetId,
        metrics: &IncidentMetricsWindow,
        policy: &RecoveryPolicy,
        logs_provider: &dyn ContainerLogProvider,
    ) -> Result<LlmDiagnosisProposal, LlmDiagnosisError> {
        if !self.config.enabled {
            return Err(LlmDiagnosisError::Disabled);
        }

        let log_lines = logs_provider
            .tail_logs(&metrics.container_name, self.config.log_tail_lines)
            .await;

        let prompt = build_prompt(metrics, &log_lines);
        let url = format!("{}/v1/chat/completions", self.config.base_url);
        let payload = json!({
            "model": self.config.model,
            "temperature": 0.1,
            "messages": [
                {
                    "role": "system",
                    "content": "You are an SRE diagnosis assistant. Respond ONLY with valid JSON containing keys: rootCauseSummary (string), evidence (array of strings), proposedAction (one of: inspect, health_check, restart_approved_container, or null). Never execute commands."
                },
                {
                    "role": "user",
                    "content": prompt
                }
            ]
        });

        let mut req = self.client.post(&url).json(&payload);
        if let Some(key) = &self.config.api_key {
            req = req.bearer_auth(key);
        }

        let response = req
            .send()
            .await
            .map_err(|err| LlmDiagnosisError::RequestFailed(err.to_string()))?;
        if !response.status().is_success() {
            return Err(LlmDiagnosisError::RequestFailed(format!(
                "HTTP {}",
                response.status().as_u16()
            )));
        }

        let parsed: ChatCompletionResponse = response
            .json()
            .await
            .map_err(|err| LlmDiagnosisError::InvalidResponse(err.to_string()))?;
        let content = parsed
            .choices
            .into_iter()
            .next()
            .map(|c| c.message.content)
            .ok_or_else(|| LlmDiagnosisError::InvalidResponse("empty choices".to_owned()))?;

        let raw: RawLlmDiagnosis = serde_json::from_str(extract_json_block(&content))
            .map_err(|err| LlmDiagnosisError::InvalidResponse(err.to_string()))?;

        let (proposed_action, decision) = match raw.proposed_action.as_deref().map(str::trim) {
            None | Some("") | Some("none") | Some("null") => {
                (None, ProposedActionDecision::NoActionProposed)
            }
            Some(requested) => match parse_allowlisted_action(requested) {
                Some(action) if policy.is_action_allowlisted(target_id, action) => (
                    Some(action),
                    ProposedActionDecision::AllowedPendingApproval {
                        action: action_name(action).to_owned(),
                        requires_human_approval: true,
                    },
                ),
                Some(_) => (
                    None,
                    ProposedActionDecision::RejectedOutsideAllowlist {
                        requested_action: requested.to_owned(),
                        reason: "Action or target is not allowlisted in RecoveryPolicy".to_owned(),
                    },
                ),
                None => (
                    None,
                    ProposedActionDecision::RejectedOutsideAllowlist {
                        requested_action: requested.to_owned(),
                        reason: "Unsupported action outside RecoveryAction allowlist".to_owned(),
                    },
                ),
            },
        };

        Ok(LlmDiagnosisProposal {
            root_cause_summary: raw.root_cause_summary.trim().to_owned(),
            evidence: raw.evidence,
            proposed_action,
            decision,
            log_lines_analyzed: log_lines.len(),
            model: self.config.model.clone(),
        })
    }
}

fn build_prompt(metrics: &IncidentMetricsWindow, logs: &[String]) -> String {
    let logs_block = if logs.is_empty() {
        "(no recent container logs available)".to_owned()
    } else {
        logs.join("\n")
    };
    format!(
        "Service: {}\nContainer: {}\nRPS: {:?}\nHTTP 5xx rate: {:?}\nHTTP p95 ms: {:?}\nCPU ratio: {:?}\nMemory ratio: {:?}\nRecent logs:\n{}",
        metrics.service_id,
        metrics.container_name,
        metrics.requests_per_second,
        metrics.http5xx_rate,
        metrics.http_p95_milliseconds,
        metrics.cpu_usage_ratio,
        metrics.memory_usage_ratio,
        logs_block
    )
}

fn extract_json_block(content: &str) -> &str {
    let trimmed = content.trim();
    if let Some(rest) = trimmed.strip_prefix("```json")
        && let Some(inner) = rest.strip_suffix("```")
    {
        return inner.trim();
    }
    if let Some(rest) = trimmed.strip_prefix("```")
        && let Some(inner) = rest.strip_suffix("```")
    {
        return inner.trim();
    }
    trimmed
}
