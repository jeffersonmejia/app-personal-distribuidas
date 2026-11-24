use async_trait::async_trait;
use deadpool_postgres::{Pool, tokio_postgres::Row};
use parking_lot::Mutex;
use std::{
    collections::HashMap,
    sync::Arc,
    time::{SystemTime, UNIX_EPOCH},
};
use uuid::Uuid;

use crate::features::incidents::{
    application::ports::{
        EventTicketGrantStore, IncidentObservationStore, IncidentReadError, IncidentReader,
        IncidentStoreError, NotificationReader, TicketStoreError,
    },
    domain::{
        IncidentDetail, IncidentEventKind, IncidentNotification, IncidentNotificationPage,
        IncidentObservation, IncidentPage, IncidentSeverity, IncidentStatus, IncidentStatusEvent,
        IncidentSummary, IncidentTimelineEntry, ObservationState,
    },
};

fn status(value: &str) -> Option<IncidentStatus> {
    Some(match value {
        "DETECTADO" => IncidentStatus::Detectado,
        "EN_DIAGNOSTICO" => IncidentStatus::EnDiagnostico,
        "PENDIENTE_APROBACION" => IncidentStatus::PendienteAprobacion,
        "EN_RECUPERACION" => IncidentStatus::EnRecuperacion,
        "RESUELTO" => IncidentStatus::Resuelto,
        "FALLIDO" => IncidentStatus::Fallido,
        _ => return None,
    })
}

fn status_str(value: IncidentStatus) -> &'static str {
    match value {
        IncidentStatus::Detectado => "DETECTADO",
        IncidentStatus::EnDiagnostico => "EN_DIAGNOSTICO",
        IncidentStatus::PendienteAprobacion => "PENDIENTE_APROBACION",
        IncidentStatus::EnRecuperacion => "EN_RECUPERACION",
        IncidentStatus::Resuelto => "RESUELTO",
        IncidentStatus::Fallido => "FALLIDO",
    }
}

fn severity(value: &str) -> Option<IncidentSeverity> {
    Some(match value {
        "INFO" => IncidentSeverity::Info,
        "WARNING" => IncidentSeverity::Warning,
        "CRITICAL" => IncidentSeverity::Critical,
        _ => return None,
    })
}

fn severity_str(value: IncidentSeverity) -> &'static str {
    match value {
        IncidentSeverity::Info => "INFO",
        IncidentSeverity::Warning => "WARNING",
        IncidentSeverity::Critical => "CRITICAL",
    }
}

fn time(row: &Row, key: &str) -> Result<String, ()> {
    row.try_get(key).map_err(|_| ())
}

fn to_summary(row: &Row) -> Result<IncidentSummary, ()> {
    Ok(IncidentSummary {
        id: row.try_get("id").map_err(|_| ())?,
        correlation_id: row.try_get("correlation_id").map_err(|_| ())?,
        service_id: row.try_get("service_id").map_err(|_| ())?,
        severity: severity(&row.try_get::<_, String>("severity").map_err(|_| ())?).ok_or(())?,
        status: status(&row.try_get::<_, String>("status").map_err(|_| ())?).ok_or(())?,
        title: row.try_get("title").map_err(|_| ())?,
        first_observed_at: time(row, "first_observed_at")?,
        last_observed_at: time(row, "last_observed_at")?,
    })
}

#[derive(Clone)]
pub struct PostgresIncidentObservationStore {
    pool: Pool,
}
impl PostgresIncidentObservationStore {
    pub fn new(pool: Pool) -> Self {
        Self { pool }
    }
}

#[async_trait]
impl IncidentObservationStore for PostgresIncidentObservationStore {
    async fn observe(
        &self,
        observation: &IncidentObservation,
    ) -> Result<Option<IncidentStatusEvent>, IncidentStoreError> {
        if !matches!(
            observation.state,
            ObservationState::Down | ObservationState::Degraded
        ) {
            return Ok(None);
        }
        let mut client = self.pool.get().await.map_err(|_| IncidentStoreError)?;
        let tx = client.transaction().await.map_err(|_| IncidentStoreError)?;
        let fingerprint = format!("service-health:{}", observation.service_id);
        let row = tx.query_opt("SELECT id,correlation_id,severity,status FROM aiops.ops_incidents WHERE fingerprint=$1 AND status NOT IN ('RESUELTO','FALLIDO') FOR UPDATE", &[&fingerprint]).await.map_err(|_| IncidentStoreError)?;
        let sev = if observation.state == ObservationState::Down {
            IncidentSeverity::Critical
        } else {
            IncidentSeverity::Warning
        };
        let sev_db = severity_str(sev);
        let number = |v: Option<f64>| v.map_or_else(|| "UNKNOWN".to_owned(), |n| n.to_string());
        let evidence = format!(
            "Observed state={:?}, RPS={}, HTTP p95 ms={}, HTTP 5xx ratio={}",
            observation.state,
            number(observation.requests_per_second),
            number(observation.http_p95_milliseconds),
            number(observation.http5xx_rate)
        );
        let (id, correlation_id, event_type, event_summary, event_status) = if let Some(row) = row {
            let id: Uuid = row.get("id");
            let correlation_id: Uuid = row.get("correlation_id");
            let old: String = row.get("severity");
            let current_status =
                status(&row.get::<_, String>("status")).ok_or(IncidentStoreError)?;
            tx.execute("UPDATE aiops.ops_incidents SET severity=$2,evidence_summary=$3,last_observed_at=$4::timestamptz WHERE id=$1", &[&id,&sev_db,&evidence,&observation.observed_at]).await.map_err(|_| IncidentStoreError)?;
            if old == sev_db {
                tx.commit().await.map_err(|_| IncidentStoreError)?;
                return Ok(None);
            }
            (
                id,
                correlation_id,
                "STATE_CHANGE",
                format!("Severidad actualizada a {sev_db}: {evidence}"),
                current_status,
            )
        } else {
            let id = Uuid::new_v4();
            let correlation_id = Uuid::new_v4();
            let title = if observation.state == ObservationState::Down {
                format!("{} no responde", observation.service_name)
            } else {
                format!("{} presenta degradación", observation.service_name)
            };
            // Legacy fingerprint is globally UNIQUE; a new row after terminal resolution will conflict.
            tx.execute("INSERT INTO aiops.ops_incidents (id,fingerprint,correlation_id,service_id,severity,status,title,evidence_summary,first_observed_at,last_observed_at) VALUES ($1,$2,$3,$4,$5,'DETECTADO',$6,$7,$8::timestamptz,$8::timestamptz)", &[&id,&fingerprint,&correlation_id,&observation.service_id,&sev_db,&title,&evidence,&observation.observed_at]).await.map_err(|_| IncidentStoreError)?;
            (
                id,
                correlation_id,
                "OBSERVATION",
                evidence,
                IncidentStatus::Detectado,
            )
        };
        let event_id = Uuid::new_v4();
        let event = tx.query_one("INSERT INTO aiops.ops_incident_events (id,incident_id,correlation_id,event_type,summary,occurred_at) VALUES ($1,$2,$3,$4,$5,$6::timestamptz) RETURNING to_char(occurred_at AT TIME ZONE 'UTC','YYYY-MM-DD\"T\"HH24:MI:SS.US\"Z\"') AS at", &[&event_id,&id,&correlation_id,&event_type,&event_summary,&observation.observed_at]).await.map_err(|_| IncidentStoreError)?;
        let at: String = event.try_get("at").map_err(|_| IncidentStoreError)?;
        tx.commit().await.map_err(|_| IncidentStoreError)?;
        Ok(Some(IncidentStatusEvent::new(
            id,
            correlation_id,
            event_status,
            at,
        )))
    }

    async fn resolve(
        &self,
        service_id: &str,
        observed_at: &str,
    ) -> Result<Option<IncidentStatusEvent>, IncidentStoreError> {
        let mut client = self.pool.get().await.map_err(|_| IncidentStoreError)?;
        let tx = client.transaction().await.map_err(|_| IncidentStoreError)?;
        let fingerprint = format!("service-health:{service_id}");
        let Some(row) = tx.query_opt("SELECT id,correlation_id FROM aiops.ops_incidents WHERE fingerprint=$1 AND status NOT IN ('RESUELTO','FALLIDO') FOR UPDATE", &[&fingerprint]).await.map_err(|_| IncidentStoreError)? else { tx.commit().await.map_err(|_| IncidentStoreError)?; return Ok(None); };
        let id: Uuid = row.get("id");
        let correlation: Uuid = row.get("correlation_id");
        let summary = "Servicio observado UP; incidente marcado RESUELTO.";
        tx.execute("UPDATE aiops.ops_incidents SET status='RESUELTO',last_observed_at=$2::timestamptz,resolved_at=$2::timestamptz WHERE id=$1", &[&id,&observed_at]).await.map_err(|_| IncidentStoreError)?;
        let event_id = Uuid::new_v4();
        let event = tx.query_one("INSERT INTO aiops.ops_incident_events (id,incident_id,correlation_id,event_type,summary,occurred_at) VALUES ($1,$2,$3,'STATE_CHANGE',$4,$5::timestamptz) RETURNING to_char(occurred_at AT TIME ZONE 'UTC','YYYY-MM-DD\"T\"HH24:MI:SS.US\"Z\"') AS at", &[&event_id,&id,&correlation,&summary,&observed_at]).await.map_err(|_| IncidentStoreError)?;
        let at: String = event.try_get("at").map_err(|_| IncidentStoreError)?;
        tx.commit().await.map_err(|_| IncidentStoreError)?;
        Ok(Some(IncidentStatusEvent::new(
            id,
            correlation,
            IncidentStatus::Resuelto,
            at,
        )))
    }
}

#[derive(Clone)]
pub struct PostgresIncidentReader {
    pool: Pool,
}
impl PostgresIncidentReader {
    pub fn new(pool: Pool) -> Self {
        Self { pool }
    }
}

#[async_trait]
impl IncidentReader for PostgresIncidentReader {
    async fn find(
        &self,
        page: u32,
        size: u32,
        status_filter: Option<IncidentStatus>,
    ) -> Result<IncidentPage, IncidentReadError> {
        if size == 0 {
            return Err(IncidentReadError);
        }
        let client = self.pool.get().await.map_err(|_| IncidentReadError)?;
        let offset =
            i64::try_from(u64::from(page).saturating_mul(u64::from(size))).unwrap_or(i64::MAX);
        let size_i = i64::from(size);
        let (total, rows) = if let Some(filter) = status_filter {
            let filter = status_str(filter);
            let total: i64 = client
                .query_one(
                    "SELECT count(*) FROM aiops.ops_incidents WHERE status=$1",
                    &[&filter],
                )
                .await
                .map_err(|_| IncidentReadError)?
                .get(0);
            let rows = client.query("SELECT id,correlation_id,service_id,severity,status,title,to_char(first_observed_at AT TIME ZONE 'UTC','YYYY-MM-DD\"T\"HH24:MI:SS.US\"Z\"') AS first_observed_at,to_char(last_observed_at AT TIME ZONE 'UTC','YYYY-MM-DD\"T\"HH24:MI:SS.US\"Z\"') AS last_observed_at FROM aiops.ops_incidents WHERE status=$1 ORDER BY last_observed_at DESC LIMIT $2 OFFSET $3", &[&filter,&size_i,&offset]).await.map_err(|_| IncidentReadError)?;
            (total, rows)
        } else {
            let total: i64 = client
                .query_one("SELECT count(*) FROM aiops.ops_incidents", &[])
                .await
                .map_err(|_| IncidentReadError)?
                .get(0);
            let rows = client.query("SELECT id,correlation_id,service_id,severity,status,title,to_char(first_observed_at AT TIME ZONE 'UTC','YYYY-MM-DD\"T\"HH24:MI:SS.US\"Z\"') AS first_observed_at,to_char(last_observed_at AT TIME ZONE 'UTC','YYYY-MM-DD\"T\"HH24:MI:SS.US\"Z\"') AS last_observed_at FROM aiops.ops_incidents ORDER BY last_observed_at DESC LIMIT $1 OFFSET $2", &[&size_i,&offset]).await.map_err(|_| IncidentReadError)?;
            (total, rows)
        };
        let items = rows
            .iter()
            .map(to_summary)
            .collect::<Result<Vec<_>, _>>()
            .map_err(|_| IncidentReadError)?;
        let total = total.max(0) as u64;
        Ok(IncidentPage {
            items,
            page,
            size,
            total_elements: total,
            total_pages: total.div_ceil(u64::from(size)).min(u64::from(u32::MAX)) as u32,
        })
    }

    async fn find_by_id(&self, id: Uuid) -> Result<Option<IncidentDetail>, IncidentReadError> {
        let client = self.pool.get().await.map_err(|_| IncidentReadError)?;
        let Some(row) = client.query_opt("SELECT id,correlation_id,service_id,severity,status,title,probable_cause,confidence,to_char(first_observed_at AT TIME ZONE 'UTC','YYYY-MM-DD\"T\"HH24:MI:SS.US\"Z\"') AS first_observed_at,to_char(last_observed_at AT TIME ZONE 'UTC','YYYY-MM-DD\"T\"HH24:MI:SS.US\"Z\"') AS last_observed_at FROM aiops.ops_incidents WHERE id=$1", &[&id]).await.map_err(|_| IncidentReadError)? else { return Ok(None); };
        let events = client.query("SELECT event_type,summary,to_char(occurred_at AT TIME ZONE 'UTC','YYYY-MM-DD\"T\"HH24:MI:SS.US\"Z\"') AS at FROM aiops.ops_incident_events WHERE incident_id=$1 ORDER BY occurred_at", &[&id]).await.map_err(|_| IncidentReadError)?;
        let timeline = events
            .iter()
            .map(|event| {
                let kind = match event
                    .try_get::<_, String>("event_type")
                    .map_err(|_| IncidentReadError)?
                    .as_str()
                {
                    "OBSERVATION" => IncidentEventKind::Observation,
                    "STATE_CHANGE" => IncidentEventKind::StateChange,
                    "DIAGNOSIS" => IncidentEventKind::Diagnosis,
                    _ => return Err(IncidentReadError),
                };
                Ok(IncidentTimelineEntry {
                    at: time(event, "at").map_err(|_| IncidentReadError)?,
                    kind,
                    summary: event.try_get("summary").map_err(|_| IncidentReadError)?,
                })
            })
            .collect::<Result<Vec<_>, IncidentReadError>>()?;
        Ok(Some(IncidentDetail {
            id: row.get("id"),
            correlation_id: row.get("correlation_id"),
            service_id: row.get("service_id"),
            severity: severity(&row.get::<_, String>("severity")).ok_or(IncidentReadError)?,
            status: status(&row.get::<_, String>("status")).ok_or(IncidentReadError)?,
            title: row.get("title"),
            first_observed_at: time(&row, "first_observed_at").map_err(|_| IncidentReadError)?,
            last_observed_at: time(&row, "last_observed_at").map_err(|_| IncidentReadError)?,
            probable_cause: row.get("probable_cause"),
            confidence: row.get("confidence"),
            affected_services: vec![row.get("service_id")],
            timeline,
        }))
    }
}

#[derive(Clone)]
pub struct PostgresNotificationReader {
    pool: Pool,
}
impl PostgresNotificationReader {
    pub fn new(pool: Pool) -> Self {
        Self { pool }
    }
}

#[async_trait]
impl NotificationReader for PostgresNotificationReader {
    async fn find_for_user(
        &self,
        user_id: Uuid,
        page: u32,
        size: u32,
    ) -> Result<IncidentNotificationPage, IncidentReadError> {
        if size == 0 {
            return Err(IncidentReadError);
        }
        let client = self.pool.get().await.map_err(|_| IncidentReadError)?;
        let offset =
            i64::try_from(u64::from(page).saturating_mul(u64::from(size))).unwrap_or(i64::MAX);
        let size_i = i64::from(size);
        let total: i64 = client
            .query_one("SELECT count(*) FROM aiops.ops_incident_events", &[])
            .await
            .map_err(|_| IncidentReadError)?
            .get(0);
        let unread: i64 = client.query_one("SELECT count(*) FROM aiops.ops_incident_events e WHERE NOT EXISTS (SELECT 1 FROM aiops.ops_notification_reads r WHERE r.event_id=e.id AND r.user_id=$1)", &[&user_id]).await.map_err(|_| IncidentReadError)?.get(0);
        let rows = client.query("SELECT e.id,e.incident_id,e.summary,r.event_id IS NOT NULL AS is_read,i.severity,i.status,to_char(e.occurred_at AT TIME ZONE 'UTC','YYYY-MM-DD\"T\"HH24:MI:SS.US\"Z\"') AS at FROM aiops.ops_incident_events e JOIN aiops.ops_incidents i ON i.id=e.incident_id LEFT JOIN aiops.ops_notification_reads r ON r.event_id=e.id AND r.user_id=$1 ORDER BY e.occurred_at DESC LIMIT $2 OFFSET $3", &[&user_id,&size_i,&offset]).await.map_err(|_| IncidentReadError)?;
        let items = rows
            .iter()
            .map(|row| {
                Ok(IncidentNotification {
                    id: row.get("id"),
                    incident_id: row.get("incident_id"),
                    severity: severity(&row.get::<_, String>("severity"))
                        .ok_or(IncidentReadError)?,
                    title: row.get("summary"),
                    occurred_at: time(row, "at").map_err(|_| IncidentReadError)?,
                    read: row.get("is_read"),
                    status: status(&row.get::<_, String>("status")).ok_or(IncidentReadError)?,
                })
            })
            .collect::<Result<Vec<_>, IncidentReadError>>()?;
        let total = total.max(0) as u64;
        Ok(IncidentNotificationPage {
            items,
            page,
            size,
            total_elements: total,
            total_pages: total.div_ceil(u64::from(size)).min(u64::from(u32::MAX)) as u32,
            unread_count: unread.max(0) as u64,
        })
    }

    async fn mark_read(
        &self,
        user_id: Uuid,
        notification_id: Uuid,
    ) -> Result<bool, IncidentReadError> {
        let mut client = self.pool.get().await.map_err(|_| IncidentReadError)?;
        let tx = client.transaction().await.map_err(|_| IncidentReadError)?;
        if tx
            .query_opt(
                "SELECT id FROM aiops.ops_incident_events WHERE id=$1 FOR UPDATE",
                &[&notification_id],
            )
            .await
            .map_err(|_| IncidentReadError)?
            .is_none()
        {
            tx.commit().await.map_err(|_| IncidentReadError)?;
            return Ok(false);
        }
        tx.execute("INSERT INTO aiops.ops_notification_reads(event_id,user_id,read_at) VALUES ($1,$2,now()) ON CONFLICT (event_id,user_id) DO NOTHING", &[&notification_id,&user_id]).await.map_err(|_| IncidentReadError)?;
        tx.commit().await.map_err(|_| IncidentReadError)?;
        Ok(true)
    }
}

/// Process-local single-use grants, matching the legacy Java adapter's 30s store.
/// Grants are intentionally ephemeral and are not persisted in PostgreSQL.
#[derive(Clone, Default)]
pub struct InMemoryEventTicketGrantStore {
    grants: Arc<Mutex<HashMap<String, (Uuid, u64)>>>,
}

#[async_trait]
impl EventTicketGrantStore for InMemoryEventTicketGrantStore {
    async fn grant(
        &self,
        ticket: &str,
        user_id: Uuid,
        expires_at_unix_ms: u64,
    ) -> Result<(), TicketStoreError> {
        let mut grants = self.grants.lock();
        let now = SystemTime::now()
            .duration_since(UNIX_EPOCH)
            .map_err(|_| TicketStoreError)?
            .as_millis() as u64;
        grants.retain(|_, (_, expiry)| *expiry > now);
        grants.insert(ticket.to_owned(), (user_id, expires_at_unix_ms));
        Ok(())
    }

    async fn consume(
        &self,
        ticket: &str,
        now_unix_ms: u64,
    ) -> Result<Option<Uuid>, TicketStoreError> {
        let mut grants = self.grants.lock();
        grants.retain(|_, (_, expiry)| *expiry > now_unix_ms);
        Ok(grants.remove(ticket).map(|(user_id, _)| user_id))
    }
}
