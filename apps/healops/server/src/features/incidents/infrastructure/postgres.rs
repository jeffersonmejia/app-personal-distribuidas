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
        EventTicketGrantStore, IncidentCounts, IncidentMetrics, IncidentObservationStore,
        IncidentReadError, IncidentReader, IncidentStoreError, NotificationReader,
        TicketStoreError,
    },
    domain::{
        IncidentDetail, IncidentEventKind, IncidentNotification, IncidentNotificationPage,
        IncidentObservation, IncidentPage, IncidentSeverity, IncidentStatus, IncidentStatusEvent,
        IncidentSummary, IncidentTimelineEntry, ObservationState,
    },
};
use crate::features::observability::domain::default_topology_edges;
use crate::features::rules::application::{
    hybrid_diagnosis::DiagnosisConclusion, ports::diagnosis_evidence::DiagnosisEvidenceRecord,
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
        let mut client = self.pool.get().await.map_err(|error| {
            tracing::error!(error = %error, "Failed to acquire incident store connection");
            IncidentStoreError
        })?;
        let tx = client.transaction().await.map_err(|error| {
            tracing::error!(error = %error, "Failed to start incident store transaction");
            IncidentStoreError
        })?;
        let fingerprint = format!("service-health:{}", observation.service_id);
        tx.query_one(
            "SELECT pg_advisory_xact_lock(hashtextextended($1, 0))",
            &[&fingerprint],
        )
        .await
        .map_err(|error| {
            tracing::error!(error = %error, "Failed to lock incident observation fingerprint");
            IncidentStoreError
        })?;
        let is_newer: bool = tx
            .query_one(
                "SELECT NOT EXISTS (SELECT 1 FROM aiops.ops_incidents
             WHERE fingerprint = $1 AND last_observed_at >= $2::text::timestamptz)",
                &[&fingerprint, &observation.observed_at],
            )
            .await
            .map_err(|_| IncidentStoreError)?
            .get(0);
        if !is_newer {
            tx.commit().await.map_err(|_| IncidentStoreError)?;
            return Ok(None);
        }
        let row = tx.query_opt("SELECT id,correlation_id,severity,status FROM aiops.ops_incidents WHERE fingerprint=$1 AND status NOT IN ('RESUELTO','FALLIDO') FOR UPDATE", &[&fingerprint]).await.map_err(|error| { tracing::error!(error = %error, "Failed to find active incident"); IncidentStoreError })?;
        let sev = if observation.state == ObservationState::Down {
            IncidentSeverity::Critical
        } else {
            IncidentSeverity::Warning
        };
        let sev_db = severity_str(sev);
        let rps_txt = observation
            .requests_per_second
            .map_or_else(|| "N/D".to_owned(), |n| format!("{n:.2} req/s"));
        let p95_txt = observation
            .http_p95_milliseconds
            .map_or_else(|| "N/D".to_owned(), |n| format!("{n:.1} ms"));
        let err_txt = observation
            .http5xx_rate
            .map_or_else(|| "N/D".to_owned(), |n| format!("{:.2}%", n * 100.0));
        let cause_detail = if observation.state == ObservationState::Down {
            "servicio sin respuesta"
        } else if observation.http5xx_rate.is_some_and(|r| r >= 0.01) {
            "pico de errores HTTP 5xx"
        } else if observation
            .http_p95_milliseconds
            .is_some_and(|ms| ms >= 500.0)
        {
            "latencia p95 por encima de 500 ms"
        } else {
            "degradación operativa"
        };
        let evidence = format!(
            "Detección automática: {cause_detail}. Tráfico {rps_txt}, latencia p95 {p95_txt}, errores 5xx {err_txt}."
        );
        let (id, correlation_id, event_type, event_summary, event_status) = if let Some(row) = row {
            let id: Uuid = row.get("id");
            let correlation_id: Uuid = row.get("correlation_id");
            let old: String = row.get("severity");
            let current_status =
                status(&row.get::<_, String>("status")).ok_or(IncidentStoreError)?;
            tx.execute("UPDATE aiops.ops_incidents SET severity=$2,evidence_summary=$3,last_observed_at=$4::text::timestamptz WHERE id=$1", &[&id,&sev_db,&evidence,&observation.observed_at]).await.map_err(|_| IncidentStoreError)?;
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
            tx.execute("INSERT INTO aiops.ops_incidents (id,fingerprint,correlation_id,service_id,severity,status,title,evidence_summary,first_observed_at,last_observed_at) VALUES ($1,$2,$3,$4,$5,'DETECTADO',$6,$7,$8::text::timestamptz,$8::text::timestamptz)", &[&id,&fingerprint,&correlation_id,&observation.service_id,&sev_db,&title,&evidence,&observation.observed_at]).await.map_err(|error| { tracing::error!(error = %error, "Failed to insert incident"); IncidentStoreError })?;
            (
                id,
                correlation_id,
                "OBSERVATION",
                evidence,
                IncidentStatus::Detectado,
            )
        };
        let event_id = Uuid::new_v4();
        let event = tx.query_one("INSERT INTO aiops.ops_incident_events (id,incident_id,correlation_id,event_type,summary,occurred_at) VALUES ($1,$2,$3,$4,$5,$6::text::timestamptz) RETURNING to_char(occurred_at AT TIME ZONE 'UTC','YYYY-MM-DD\"T\"HH24:MI:SS.US\"Z\"') AS at", &[&event_id,&id,&correlation_id,&event_type,&event_summary,&observation.observed_at]).await.map_err(|error| { tracing::error!(error = %error, "Failed to insert incident event"); IncidentStoreError })?;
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
        tx.query_one(
            "SELECT pg_advisory_xact_lock(hashtextextended($1, 0))",
            &[&fingerprint],
        )
        .await
        .map_err(|_| IncidentStoreError)?;
        let is_newer: bool = tx
            .query_one(
                "SELECT NOT EXISTS (SELECT 1 FROM aiops.ops_incidents
             WHERE fingerprint = $1 AND last_observed_at >= $2::text::timestamptz)",
                &[&fingerprint, &observed_at],
            )
            .await
            .map_err(|_| IncidentStoreError)?
            .get(0);
        if !is_newer {
            tx.commit().await.map_err(|_| IncidentStoreError)?;
            return Ok(None);
        }
        let Some(row) = tx.query_opt("SELECT id,correlation_id FROM aiops.ops_incidents WHERE fingerprint=$1 AND status NOT IN ('RESUELTO','FALLIDO') FOR UPDATE", &[&fingerprint]).await.map_err(|_| IncidentStoreError)? else { tx.commit().await.map_err(|_| IncidentStoreError)?; return Ok(None); };
        let id: Uuid = row.get("id");
        let correlation: Uuid = row.get("correlation_id");
        let summary = "Recuperación automática verificada por telemetría: servicio nuevamente saludable e incidente resuelto.";
        tx.execute("UPDATE aiops.ops_incidents SET status='RESUELTO',last_observed_at=$2::text::timestamptz,resolved_at=$2::text::timestamptz WHERE id=$1", &[&id,&observed_at]).await.map_err(|_| IncidentStoreError)?;
        let event_id = Uuid::new_v4();
        let event = tx.query_one("INSERT INTO aiops.ops_incident_events (id,incident_id,correlation_id,event_type,summary,occurred_at) VALUES ($1,$2,$3,'STATE_CHANGE',$4,$5::text::timestamptz) RETURNING to_char(occurred_at AT TIME ZONE 'UTC','YYYY-MM-DD\"T\"HH24:MI:SS.US\"Z\"') AS at", &[&event_id,&id,&correlation,&summary,&observed_at]).await.map_err(|_| IncidentStoreError)?;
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

    pub async fn purge_expired_history(&self) -> Result<(), IncidentStoreError> {
        let mut client = self.pool.get().await.map_err(|_| IncidentStoreError)?;
        let tx = client.transaction().await.map_err(|_| IncidentStoreError)?;
        let cutoff = chrono::Utc::now() - chrono::TimeDelta::days(90);
        tx.execute(
            "DELETE FROM aiops.ops_notification_reads reads
             USING aiops.ops_incident_events events
             WHERE reads.event_id = events.id AND events.occurred_at < $1",
            &[&cutoff],
        )
        .await
        .map_err(|_| IncidentStoreError)?;
        tx.execute(
            "DELETE FROM aiops.ops_incident_events WHERE occurred_at < $1",
            &[&cutoff],
        )
        .await
        .map_err(|_| IncidentStoreError)?;
        tx.execute(
            "DELETE FROM aiops.ops_incidents incidents
             WHERE status IN ('RESUELTO', 'FALLIDO') AND last_observed_at < $1
               AND NOT EXISTS (SELECT FROM aiops.ops_incident_events events
                               WHERE events.incident_id = incidents.id)",
            &[&cutoff],
        )
        .await
        .map_err(|_| IncidentStoreError)?;
        tx.commit().await.map_err(|_| IncidentStoreError)
    }
}

#[async_trait]
impl IncidentMetrics for PostgresIncidentReader {
    async fn counts(&self) -> Result<IncidentCounts, IncidentReadError> {
        let client = self.pool.get().await.map_err(|_| IncidentReadError)?;
        let row = client
            .query_one(
                "SELECT count(*) FILTER (WHERE status NOT IN ('RESUELTO', 'FALLIDO')),
                        count(*) FILTER (WHERE status = 'RESUELTO'
                            AND last_observed_at > statement_timestamp() - interval '24 hours')
                 FROM aiops.ops_incidents",
                &[],
            )
            .await
            .map_err(|_| IncidentReadError)?;
        let count = |column| {
            let value = row
                .try_get::<_, i64>(column)
                .map_err(|_| IncidentReadError)?;
            u32::try_from(value).map_err(|_| IncidentReadError)
        };
        Ok(IncidentCounts {
            active: count(0usize)?,
            resolved_24h: count(1usize)?,
        })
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
        let mut connection = self.pool.get().await.map_err(|_| IncidentReadError)?;
        let client = connection
            .build_transaction()
            .isolation_level(deadpool_postgres::tokio_postgres::IsolationLevel::RepeatableRead)
            .read_only(true)
            .start()
            .await
            .map_err(|_| IncidentReadError)?;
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
            let rows = client.query("SELECT id,correlation_id,service_id,severity,status,title,to_char(first_observed_at AT TIME ZONE 'UTC','YYYY-MM-DD\"T\"HH24:MI:SS.US\"Z\"') AS first_observed_at,to_char(last_observed_at AT TIME ZONE 'UTC','YYYY-MM-DD\"T\"HH24:MI:SS.US\"Z\"') AS last_observed_at FROM aiops.ops_incidents WHERE status=$1 ORDER BY last_observed_at DESC, id DESC LIMIT $2 OFFSET $3", &[&filter,&size_i,&offset]).await.map_err(|_| IncidentReadError)?;
            (total, rows)
        } else {
            let total: i64 = client
                .query_one("SELECT count(*) FROM aiops.ops_incidents", &[])
                .await
                .map_err(|_| IncidentReadError)?
                .get(0);
            let rows = client.query("SELECT id,correlation_id,service_id,severity,status,title,to_char(first_observed_at AT TIME ZONE 'UTC','YYYY-MM-DD\"T\"HH24:MI:SS.US\"Z\"') AS first_observed_at,to_char(last_observed_at AT TIME ZONE 'UTC','YYYY-MM-DD\"T\"HH24:MI:SS.US\"Z\"') AS last_observed_at FROM aiops.ops_incidents ORDER BY last_observed_at DESC, id DESC LIMIT $1 OFFSET $2", &[&size_i,&offset]).await.map_err(|_| IncidentReadError)?;
            (total, rows)
        };
        let items = rows
            .iter()
            .map(to_summary)
            .collect::<Result<Vec<_>, _>>()
            .map_err(|_| IncidentReadError)?;
        let total = total.max(0) as u64;
        client.commit().await.map_err(|_| IncidentReadError)?;
        Ok(IncidentPage {
            items,
            page,
            size,
            total_elements: total,
            total_pages: total.div_ceil(u64::from(size)).min(u64::from(u32::MAX)) as u32,
        })
    }

    async fn find_by_id(&self, id: Uuid) -> Result<Option<IncidentDetail>, IncidentReadError> {
        let mut connection = self.pool.get().await.map_err(|_| IncidentReadError)?;
        let client = connection
            .build_transaction()
            .isolation_level(deadpool_postgres::tokio_postgres::IsolationLevel::RepeatableRead)
            .read_only(true)
            .start()
            .await
            .map_err(|_| IncidentReadError)?;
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
        let mut detail = IncidentDetail {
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
        };
        let persisted_diagnosis = client.query_opt(
            "SELECT evidence FROM aiops.ops_diagnosis_evidence WHERE incident_id=$1 ORDER BY window_end DESC,created_at DESC,id DESC LIMIT 1",
            &[&id],
        ).await.map_err(|_| IncidentReadError)?;
        if let Some(diagnosis) = persisted_diagnosis {
            let record: DiagnosisEvidenceRecord = serde_json::from_value(
                diagnosis
                    .try_get::<_, serde_json::Value>("evidence")
                    .map_err(|_| IncidentReadError)?,
            )
            .map_err(|_| IncidentReadError)?;
            if record.incident_id != id || record.outcome.decision_eligible {
                return Err(IncidentReadError);
            }
            // Development evidence never supplies calibrated confidence.
            detail.confidence = None;
            match record.outcome.conclusion {
                DiagnosisConclusion::ProbableOrigin { origin } => {
                    if !detail.affected_services.contains(&origin.service_id) {
                        detail.affected_services.push(origin.service_id);
                    }
                }
                DiagnosisConclusion::Ambiguous { .. } | DiagnosisConclusion::Unknown { .. } => {
                    detail.probable_cause = None;
                    detail.confidence = None;
                }
            }
        } else {
            add_dependency_evidence(&client, &mut detail).await?;
        }
        client.commit().await.map_err(|_| IncidentReadError)?;
        Ok(Some(detail))
    }
}

async fn add_dependency_evidence(
    client: &deadpool_postgres::Transaction<'_>,
    detail: &mut IncidentDetail,
) -> Result<(), IncidentReadError> {
    let edges = default_topology_edges();
    let sources: Vec<_> = edges
        .iter()
        .filter(|edge| edge.relation == "CALLS" && edge.target == detail.service_id)
        .map(|edge| edge.source.as_str())
        .collect();
    let targets: Vec<_> = edges
        .iter()
        .filter(|edge| edge.relation == "CALLS" && edge.source == detail.service_id)
        .map(|edge| edge.target.as_str())
        .collect();
    if sources.is_empty() && targets.is_empty() {
        return Ok(());
    }

    let start = detail
        .first_observed_at
        .parse::<chrono::DateTime<chrono::Utc>>()
        .map_err(|_| IncidentReadError)?;
    let end = detail
        .last_observed_at
        .parse::<chrono::DateTime<chrono::Utc>>()
        .map_err(|_| IncidentReadError)?;
    let rows = client
        .query(
            "SELECT service_id, min(first_observed_at) AS first_anomaly
         FROM aiops.ops_incidents
         WHERE (service_id = ANY($1::text[])
                AND first_observed_at >= $3::timestamptz - interval '30 seconds'
                AND first_observed_at < $3 AND last_observed_at >= $3)
            OR (service_id = ANY($2::text[])
                AND first_observed_at > $3
                AND first_observed_at <= LEAST($4::timestamptz, $3 + interval '30 seconds'))
         GROUP BY service_id
         ORDER BY first_anomaly, service_id",
            &[&targets, &sources, &start, &end],
        )
        .await
        .map_err(|_| IncidentReadError)?;

    let mut upstream = Vec::new();
    for row in rows {
        let service: String = row.try_get("service_id").map_err(|_| IncidentReadError)?;
        let first: chrono::DateTime<chrono::Utc> = row
            .try_get("first_anomaly")
            .map_err(|_| IncidentReadError)?;
        if first < start {
            upstream.push((service, first));
        } else {
            detail.affected_services.push(service);
        }
    }

    if detail.probable_cause.is_none()
        && let Some((service, first)) = upstream.first()
        && upstream.get(1).is_none_or(|(_, second)| second > first)
    {
        detail.probable_cause = Some(format!(
            "Posible origen en {service}: la anomalía de esta dependencia se observó a las {} y coincidió con el inicio del incidente.",
            first.to_rfc3339_opts(chrono::SecondsFormat::AutoSi, true),
        ));
    }
    Ok(())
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
        let mut connection = self.pool.get().await.map_err(|_| IncidentReadError)?;
        let client = connection
            .build_transaction()
            .isolation_level(deadpool_postgres::tokio_postgres::IsolationLevel::RepeatableRead)
            .read_only(true)
            .start()
            .await
            .map_err(|_| IncidentReadError)?;
        let offset =
            i64::try_from(u64::from(page).saturating_mul(u64::from(size))).unwrap_or(i64::MAX);
        let size_i = i64::from(size);
        let total: i64 = client
            .query_one("SELECT count(*) FROM aiops.ops_incident_events", &[])
            .await
            .map_err(|_| IncidentReadError)?
            .get(0);
        let unread: i64 = client.query_one("SELECT count(*) FROM aiops.ops_incident_events e WHERE NOT EXISTS (SELECT 1 FROM aiops.ops_notification_reads r WHERE r.event_id=e.id AND r.user_id=$1)", &[&user_id]).await.map_err(|_| IncidentReadError)?.get(0);
        let rows = client.query("SELECT e.id,e.incident_id,e.summary,r.event_id IS NOT NULL AS is_read,i.severity,i.status,to_char(e.occurred_at AT TIME ZONE 'UTC','YYYY-MM-DD\"T\"HH24:MI:SS.US\"Z\"') AS at FROM aiops.ops_incident_events e JOIN aiops.ops_incidents i ON i.id=e.incident_id LEFT JOIN aiops.ops_notification_reads r ON r.event_id=e.id AND r.user_id=$1 ORDER BY e.occurred_at DESC, e.id DESC LIMIT $2 OFFSET $3", &[&user_id,&size_i,&offset]).await.map_err(|_| IncidentReadError)?;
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
        client.commit().await.map_err(|_| IncidentReadError)?;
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

#[cfg(test)]
mod postgres_store_integration_tests {
    use super::PostgresIncidentObservationStore;
    use crate::features::incidents::application::ports::IncidentObservationStore;
    use crate::features::incidents::domain::{
        IncidentObservation, IncidentStatus, ObservationState,
    };
    use deadpool_postgres::{Config, Runtime, tokio_postgres::NoTls};
    use uuid::Uuid;

    fn isolated_pool() -> deadpool_postgres::Pool {
        let database_url = std::env::var("AIOPS_TEST_DATABASE_URL")
            .expect("AIOPS_TEST_DATABASE_URL must target disposable PostgreSQL on 127.0.0.1:55441");
        let mut config = Config::new();
        config.url = Some(database_url);
        let postgres = config
            .get_pg_config()
            .expect("valid isolated PostgreSQL URL");
        assert!(postgres.get_hosts().iter().all(|host| matches!(
            host,
            deadpool_postgres::tokio_postgres::config::Host::Tcp(host)
                if host == "127.0.0.1"
        )));
        assert_eq!(postgres.get_ports(), &[55441]);
        assert_eq!(postgres.get_dbname(), Some("aiops_db"));
        assert_eq!(postgres.get_user(), Some("aiops_app"));
        config
            .create_pool(Some(Runtime::Tokio1), NoTls)
            .expect("pool for isolated PostgreSQL")
    }

    fn observation(service_id: String, at: &'static str) -> IncidentObservation {
        IncidentObservation {
            service_id,
            service_name: "Temporary PostgreSQL integration target".into(),
            state: ObservationState::Down,
            requests_per_second: Some(0.0),
            http_p95_milliseconds: None,
            http5xx_rate: None,
            observed_at: at.into(),
        }
    }

    #[tokio::test]
    #[ignore = "requires disposable PostgreSQL with AIOps migrations V1–V5 on 127.0.0.1:55441"]
    async fn concurrent_observe_deduplicates_and_resolved_incident_can_recur() {
        let _ = tracing_subscriber::fmt()
            .with_max_level(tracing::Level::ERROR)
            .try_init();
        let pool = isolated_pool();
        let store = PostgresIncidentObservationStore::new(pool.clone());
        let service_id = format!("it-{}", Uuid::new_v4().simple());
        let first = observation(service_id.clone(), "2026-11-24T17:00:00Z");
        let first_event = store
            .observe(&first)
            .await
            .expect("first observation persists")
            .expect("first incident is created");

        let duplicate = observation(service_id.clone(), "2026-11-24T17:00:01Z");
        let (left, right) = tokio::join!(store.observe(&duplicate), store.observe(&duplicate));
        assert!(left.expect("first duplicate is serialized").is_none());
        assert!(right.expect("second duplicate is serialized").is_none());

        let resolved = store
            .resolve(&service_id, "2026-11-24T17:01:00Z")
            .await
            .expect("incident resolves")
            .expect("resolution event exists");
        assert_eq!(resolved.payload.status, IncidentStatus::Resuelto);
        assert_eq!(resolved.incident_id, first_event.incident_id);

        let second = observation(service_id.clone(), "2026-11-24T17:02:00Z");
        let reopened = store
            .observe(&second)
            .await
            .expect("recurrent observation persists")
            .expect("new incident cycle is created");
        assert_ne!(reopened.incident_id, first_event.incident_id);

        let mut client = pool.get().await.expect("cleanup connection");
        let transaction = client.transaction().await.expect("cleanup transaction");
        transaction
            .execute(
                "DELETE FROM aiops.ops_incident_events WHERE incident_id IN (SELECT id FROM aiops.ops_incidents WHERE service_id=$1)",
                &[&service_id],
            )
            .await
            .expect("delete integration events");
        transaction
            .execute(
                "DELETE FROM aiops.ops_incidents WHERE service_id=$1",
                &[&service_id],
            )
            .await
            .expect("delete integration incidents");
        transaction.commit().await.expect("commit cleanup");
    }
}
