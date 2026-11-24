use serde::{Deserialize, Serialize};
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
