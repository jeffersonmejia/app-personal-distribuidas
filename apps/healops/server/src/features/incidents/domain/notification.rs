use std::{fmt, time::Duration};

use reqwest::Client;
use serde::{Deserialize, Serialize};
use serde_json::json;
use uuid::Uuid;

use super::{IncidentSeverity, IncidentStatus};

#[derive(Clone, Debug, Deserialize, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct IncidentNotification {
    pub id: Uuid,
    pub incident_id: Uuid,
    pub severity: IncidentSeverity,
    pub title: String,
    pub occurred_at: String,
    pub read: bool,
    pub status: IncidentStatus,
}

#[derive(Clone, Debug, Deserialize, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct IncidentNotificationPage {
    pub items: Vec<IncidentNotification>,
    pub page: u32,
    pub size: u32,
    pub total_elements: u64,
    pub total_pages: u32,
    pub unread_count: u64,
}

#[derive(Clone, Debug, Eq, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ApprovalActionLinks {
    pub approve_url: String,
    pub reject_url: String,
}

impl ApprovalActionLinks {
    pub fn for_incident(public_base_url: &str, incident_id: Uuid, target_id: Uuid) -> Self {
        let base = public_base_url.trim_end_matches('/');
        Self {
            approve_url: format!(
                "{base}/api/v1/recovery/approvals?incidentId={incident_id}&targetId={target_id}&decision=approve"
            ),
            reject_url: format!(
                "{base}/api/v1/recovery/approvals?incidentId={incident_id}&targetId={target_id}&decision=reject"
            ),
        }
    }
}

#[derive(Clone, Debug, Eq, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct InteractiveNotificationPayload {
    pub incident_id: Uuid,
    pub target_id: Uuid,
    pub service_id: String,
    pub severity: IncidentSeverity,
    pub title: String,
    pub root_cause_summary: String,
    pub evidence: Vec<String>,
    pub proposed_action: Option<String>,
    pub links: ApprovalActionLinks,
}

#[derive(Clone, Debug, Eq, PartialEq)]
pub enum ChatNotificationChannel {
    Webhook {
        url: String,
        bearer_token: Option<String>,
    },
    Slack {
        webhook_url: String,
    },
    Telegram {
        bot_token: String,
        chat_id: String,
    },
}

#[derive(Clone, Debug, Eq, PartialEq)]
pub enum ChatNotificationError {
    NoChannelConfigured,
    DeliveryFailed(String),
}

impl fmt::Display for ChatNotificationError {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        match self {
            Self::NoChannelConfigured => f.write_str("No interactive chat channel configured"),
            Self::DeliveryFailed(msg) => write!(f, "Chat notification delivery failed: {msg}"),
        }
    }
}

impl std::error::Error for ChatNotificationError {}

/// Interactive human-in-the-loop notifier (Webhook + Slack + Telegram).
/// Sends LLM diagnosis with authenticated approve/reject links targeting `RecoveryApprovalService`.
#[derive(Clone)]
pub struct InteractiveChatNotifier {
    channels: Vec<ChatNotificationChannel>,
    client: Client,
}

impl InteractiveChatNotifier {
    pub fn new(channels: Vec<ChatNotificationChannel>) -> Self {
        let client = Client::builder()
            .timeout(Duration::from_secs(8))
            .build()
            .unwrap_or_else(|_| Client::new());
        Self { channels, client }
    }

    pub fn from_env() -> Self {
        let mut channels = Vec::new();
        if let Ok(url) = std::env::var("AIOPS_CHAT_WEBHOOK_URL")
            && !url.trim().is_empty()
        {
            let token = std::env::var("AIOPS_CHAT_WEBHOOK_BEARER")
                .ok()
                .map(|v| v.trim().to_owned())
                .filter(|v| !v.is_empty());
            channels.push(ChatNotificationChannel::Webhook {
                url: url.trim().to_owned(),
                bearer_token: token,
            });
        }
        if let Ok(url) = std::env::var("AIOPS_SLACK_WEBHOOK_URL")
            && !url.trim().is_empty()
        {
            channels.push(ChatNotificationChannel::Slack {
                webhook_url: url.trim().to_owned(),
            });
        }
        if let (Ok(bot_token), Ok(chat_id)) = (
            std::env::var("AIOPS_TELEGRAM_BOT_TOKEN")
                .or_else(|_| std::env::var("HEALOPS_TELEGRAM_BOT_TOKEN")),
            std::env::var("AIOPS_TELEGRAM_CHAT_ID")
                .or_else(|_| std::env::var("HEALOPS_TELEGRAM_CHAT_ID")),
        ) && !bot_token.trim().is_empty()
            && !chat_id.trim().is_empty()
        {
            channels.push(ChatNotificationChannel::Telegram {
                bot_token: bot_token.trim().to_owned(),
                chat_id: chat_id.trim().to_owned(),
            });
        }
        Self::new(channels)
    }

    pub fn channel_count(&self) -> usize {
        self.channels.len()
    }

    pub async fn send_approval_request(
        &self,
        payload: &InteractiveNotificationPayload,
    ) -> Result<usize, ChatNotificationError> {
        if self.channels.is_empty() {
            return Err(ChatNotificationError::NoChannelConfigured);
        }
        let mut delivered = 0usize;
        for channel in &self.channels {
            match channel {
                ChatNotificationChannel::Webhook { url, bearer_token } => {
                    let mut req = self.client.post(url).json(payload);
                    if let Some(token) = bearer_token {
                        req = req.bearer_auth(token);
                    }
                    let resp = req
                        .send()
                        .await
                        .map_err(|e| ChatNotificationError::DeliveryFailed(e.to_string()))?;
                    if !resp.status().is_success() {
                        return Err(ChatNotificationError::DeliveryFailed(format!(
                            "Webhook HTTP {}",
                            resp.status().as_u16()
                        )));
                    }
                    delivered += 1;
                }
                ChatNotificationChannel::Slack { webhook_url } => {
                    let action_text = payload
                        .proposed_action
                        .as_deref()
                        .unwrap_or("Sin acción propuesta");
                    let body = json!({
                        "text": format!("[{:?}] {} ({})", payload.severity, payload.title, payload.service_id),
                        "blocks": [
                            {
                                "type": "section",
                                "text": {
                                    "type": "mrkdwn",
                                    "text": format!(
                                        "*{}* (`{}`)\n*Causa raíz:* {}\n*Acción propuesta:* `{}`",
                                        payload.title,
                                        payload.service_id,
                                        payload.root_cause_summary,
                                        action_text
                                    )
                                }
                            },
                            {
                                "type": "actions",
                                "elements": [
                                    {
                                        "type": "button",
                                        "text": { "type": "plain_text", "text": "Aprobar acción" },
                                        "style": "primary",
                                        "url": payload.links.approve_url
                                    },
                                    {
                                        "type": "button",
                                        "text": { "type": "plain_text", "text": "Rechazar" },
                                        "style": "danger",
                                        "url": payload.links.reject_url
                                    }
                                ]
                            }
                        ]
                    });
                    let resp = self
                        .client
                        .post(webhook_url)
                        .json(&body)
                        .send()
                        .await
                        .map_err(|e| ChatNotificationError::DeliveryFailed(e.to_string()))?;
                    if !resp.status().is_success() {
                        return Err(ChatNotificationError::DeliveryFailed(format!(
                            "Slack HTTP {}",
                            resp.status().as_u16()
                        )));
                    }
                    delivered += 1;
                }
                ChatNotificationChannel::Telegram { bot_token, chat_id } => {
                    let url = format!("https://api.telegram.org/bot{bot_token}/sendMessage");
                    let action_text = payload
                        .proposed_action
                        .as_deref()
                        .unwrap_or("Sin acción propuesta");
                    let text = format!(
                        "🚨 {} ({})\nCausa raíz: {}\nAcción propuesta: {}",
                        payload.title, payload.service_id, payload.root_cause_summary, action_text
                    );
                    let body = json!({
                        "chat_id": chat_id,
                        "text": text,
                        "reply_markup": {
                            "inline_keyboard": [[
                                { "text": "✅ Aprobar", "url": payload.links.approve_url },
                                { "text": "❌ Rechazar", "url": payload.links.reject_url }
                            ]]
                        }
                    });
                    let resp = self
                        .client
                        .post(&url)
                        .json(&body)
                        .send()
                        .await
                        .map_err(|e| ChatNotificationError::DeliveryFailed(e.to_string()))?;
                    if !resp.status().is_success() {
                        return Err(ChatNotificationError::DeliveryFailed(format!(
                            "Telegram HTTP {}",
                            resp.status().as_u16()
                        )));
                    }
                    delivered += 1;
                }
            }
        }
        Ok(delivered)
    }
}
