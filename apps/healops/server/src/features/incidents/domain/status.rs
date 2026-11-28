use serde::{Deserialize, Serialize};
use uuid::Uuid;

#[derive(Clone, Copy, Debug, Deserialize, Eq, PartialEq, Serialize)]
pub enum IncidentStatus {
    #[serde(rename = "DETECTADO")]
    Detectado,
    #[serde(rename = "EN_DIAGNOSTICO")]
    EnDiagnostico,
    #[serde(rename = "PENDIENTE_APROBACION")]
    PendienteAprobacion,
    #[serde(rename = "EN_RECUPERACION")]
    EnRecuperacion,
    #[serde(rename = "RESUELTO")]
    Resuelto,
    #[serde(rename = "FALLIDO")]
    Fallido,
}

impl IncidentStatus {
    pub const fn is_terminal(self) -> bool {
        matches!(self, Self::Resuelto | Self::Fallido)
    }
}

#[derive(Clone, Copy, Debug, Deserialize, Eq, PartialEq, Serialize)]
pub enum IncidentSeverity {
    #[serde(rename = "INFO")]
    Info,
    #[serde(rename = "WARNING")]
    Warning,
    #[serde(rename = "CRITICAL")]
    Critical,
}

#[derive(Clone, Debug, Deserialize, Eq, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct IncidentStatusEvent {
    #[serde(rename = "type")]
    pub event_type: String,
    pub schema_version: u32,
    pub incident_id: Uuid,
    pub correlation_id: Uuid,
    pub occurred_at: String,
    pub payload: IncidentStatusPayload,
}

#[derive(Clone, Copy, Debug, Deserialize, Eq, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct IncidentStatusPayload {
    pub status: IncidentStatus,
}

impl IncidentStatusEvent {
    pub fn new(
        incident_id: Uuid,
        correlation_id: Uuid,
        status: IncidentStatus,
        occurred_at: impl Into<String>,
    ) -> Self {
        Self {
            event_type: "incident.status.v1".into(),
            schema_version: 1,
            incident_id,
            correlation_id,
            occurred_at: occurred_at.into(),
            payload: IncidentStatusPayload { status },
        }
    }
}
