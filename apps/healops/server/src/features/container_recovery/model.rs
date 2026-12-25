use serde::{Deserialize, Serialize};
use uuid::Uuid;

pub const SERVICES: [&str; 3] = ["auth", "products", "orders"];
pub const VERIFY_MS: i64 = 240_000;
pub fn now() -> i64 {
    chrono::Utc::now().timestamp_millis()
}

#[derive(Clone, Debug, Deserialize, Serialize, PartialEq)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct Policy {
    pub service: String,
    pub enabled: bool,
    pub failures: u32,
    pub max_attempts: u32,
    pub cooldown_seconds: u32,
    pub version: u32,
}
impl Policy {
    pub fn valid(&self) -> bool {
        SERVICES.contains(&self.service.as_str())
            && (3..=12).contains(&self.failures)
            && (1..=3).contains(&self.max_attempts)
            && (60..=3600).contains(&self.cooldown_seconds)
    }
}

#[derive(Clone, Copy, Debug, Deserialize, Serialize, PartialEq)]
#[serde(rename_all = "SCREAMING_SNAKE_CASE")]
pub enum IncidentState {
    Pending,
    Blocked,
    Recovering,
    Verifying,
    Failed,
    Exhausted,
    Review,
    Resolved,
    Replaced,
}
impl IncidentState {
    pub fn active(self) -> bool {
        !matches!(self, Self::Resolved | Self::Replaced)
    }
}

#[derive(Clone, Copy, Debug, Deserialize, Serialize, PartialEq)]
#[serde(rename_all = "SCREAMING_SNAKE_CASE")]
pub enum AttemptState {
    Reserved,
    Verifying,
    Succeeded,
    Failed,
    Skipped,
    Unknown,
}
impl AttemptState {
    pub fn busy(self) -> bool {
        matches!(self, Self::Reserved | Self::Verifying | Self::Unknown)
    }
}

#[derive(Clone, Debug, Deserialize, Serialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct Attempt {
    pub id: Uuid,
    pub request_id: Uuid,
    pub state: AttemptState,
    pub approved_by: String,
    pub actor_id: Uuid,
    pub started_at: i64,
    pub finished_at: Option<i64>,
    pub result: String,
}

#[derive(Clone, Debug, Deserialize, Serialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct Incident {
    pub id: Uuid,
    pub service: String,
    pub container_id: String,
    pub state: IncidentState,
    pub detected_at: i64,
    pub updated_at: i64,
    pub failed_checks: u32,
    pub reason: String,
    pub attempts: Vec<Attempt>,
}

#[derive(Clone, Debug, Deserialize, Serialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct Document {
    pub policies: Vec<Policy>,
    pub incidents: Vec<Incident>,
}
impl Default for Document {
    fn default() -> Self {
        Self {
            policies: SERVICES
                .iter()
                .map(|service| Policy {
                    service: (*service).into(),
                    enabled: true,
                    failures: 3,
                    max_attempts: 2,
                    cooldown_seconds: 120,
                    version: 1,
                })
                .collect(),
            incidents: vec![],
        }
    }
}

#[derive(Clone, Default, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ServiceView {
    pub service: String,
    pub container: Option<String>,
    pub state: String,
    pub failed_checks: u32,
    pub blocked_by: Vec<String>,
}

#[derive(Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Snapshot {
    pub mode: &'static str,
    pub checked_at: Option<i64>,
    pub observer_available: bool,
    pub storage_available: bool,
    pub verification_seconds: i64,
    pub hourly_limit: u32,
    pub policies: Vec<Policy>,
    pub services: Vec<ServiceView>,
    pub incidents: Vec<Incident>,
}

pub struct Event {
    pub incident: Option<Uuid>,
    pub service: String,
    pub kind: String,
    pub actor: Option<Uuid>,
    pub request: Option<Uuid>,
    pub details: serde_json::Value,
}
impl Event {
    pub fn system(incident: &Incident, kind: &str) -> Self {
        Self {
            incident: Some(incident.id),
            service: incident.service.clone(),
            kind: kind.into(),
            actor: None,
            request: None,
            details: serde_json::to_value(incident).expect("serializable incident"),
        }
    }
}
