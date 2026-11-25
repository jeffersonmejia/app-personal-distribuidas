use async_trait::async_trait;
use deadpool_postgres::Pool;
use uuid::Uuid;

use crate::features::intelligence::application::{
    hybrid_diagnosis::{
        DiagnosisConclusion, DiagnosisEvidenceReference, HybridDiagnosisOutcome, ProbableOrigin,
    },
    ports::diagnosis_evidence::{
        DiagnosisEvidenceRecord, DiagnosisEvidenceStoreError, DiagnosisEvidenceWriter,
        PersistDiagnosisOutcome,
    },
};

#[derive(Clone)]
pub struct PostgresDiagnosisEvidenceWriter {
    pool: Pool,
}

impl PostgresDiagnosisEvidenceWriter {
    pub fn new(pool: Pool) -> Self {
        Self { pool }
    }
}

#[async_trait]
impl DiagnosisEvidenceWriter for PostgresDiagnosisEvidenceWriter {
    async fn persist_atomic(
        &self,
        record: DiagnosisEvidenceRecord,
    ) -> Result<PersistDiagnosisOutcome, DiagnosisEvidenceStoreError> {
        validate_record(&record)?;
        let key = record.deduplication_key();
        let evidence_json = serde_json::to_value(&record)
            .map_err(|_| DiagnosisEvidenceStoreError::InvalidRecord)?;
        let model_sha256 = key.model_sha256.as_deref();
        let window_start =
            chrono::DateTime::<chrono::Utc>::from_timestamp_millis(key.window_start_unix_ms)
                .ok_or(DiagnosisEvidenceStoreError::InvalidRecord)?;
        let window_end =
            chrono::DateTime::<chrono::Utc>::from_timestamp_millis(key.window_end_unix_ms)
                .ok_or(DiagnosisEvidenceStoreError::InvalidRecord)?;
        let proposed_cause = probable_cause(&record.outcome);
        let timeline_summary = diagnosis_summary(&record.outcome, proposed_cause.as_deref());

        let mut client = self.pool.get().await.map_err(|_| {
            tracing::error!("Failed to acquire diagnosis evidence connection");
            DiagnosisEvidenceStoreError::Unavailable
        })?;
        let tx = client.transaction().await.map_err(|_| {
            tracing::error!("Failed to start diagnosis evidence transaction");
            DiagnosisEvidenceStoreError::Unavailable
        })?;

        // Lock the parent row before touching the FK-backed evidence row. This serializes
        // concurrent diagnosis writes for one incident without FK key-share upgrade deadlocks.
        let correlation_id: Uuid = tx
            .query_opt(
                "SELECT correlation_id FROM aiops.ops_incidents WHERE id = $1 FOR UPDATE",
                &[&key.incident_id],
            )
            .await
            .map_err(|_| {
                tracing::error!("Failed to lock incident for diagnosis persistence");
                DiagnosisEvidenceStoreError::Unavailable
            })?
            .ok_or(DiagnosisEvidenceStoreError::InvalidRecord)?
            .try_get("correlation_id")
            .map_err(|_| DiagnosisEvidenceStoreError::Unavailable)?;

        let evidence_id = Uuid::new_v4();
        let inserted = tx
            .query_opt(
                "INSERT INTO aiops.ops_diagnosis_evidence
                    (id, incident_id, window_start, window_end, model_sha256, evidence)
                 VALUES ($1, $2, $3, $4, $5, $6)
                 ON CONFLICT (incident_id, window_start, window_end, model_sha256)
                    DO NOTHING
                 RETURNING id",
                &[
                    &evidence_id,
                    &key.incident_id,
                    &window_start,
                    &window_end,
                    &model_sha256,
                    &evidence_json,
                ],
            )
            .await
            .map_err(|_| {
                tracing::error!("Failed to persist diagnosis evidence");
                DiagnosisEvidenceStoreError::Unavailable
            })?;

        if inserted.is_none() {
            tx.commit().await.map_err(|_| {
                tracing::error!("Failed to commit duplicate diagnosis evidence transaction");
                DiagnosisEvidenceStoreError::Unavailable
            })?;
            return Ok(PersistDiagnosisOutcome::AlreadyPresent);
        }

        let event_id = Uuid::new_v4();
        let latest_id: Uuid = tx
            .query_one(
                "SELECT id
                 FROM aiops.ops_diagnosis_evidence
                 WHERE incident_id = $1
                 ORDER BY window_end DESC, created_at DESC, id DESC
                 LIMIT 1",
                &[&key.incident_id],
            )
            .await
            .map_err(|_| {
                tracing::error!("Failed to order diagnosis evidence windows");
                DiagnosisEvidenceStoreError::Unavailable
            })?
            .get("id");
        let is_latest_diagnosis = latest_id == evidence_id;

        if is_latest_diagnosis {
            tx.execute(
                "UPDATE aiops.ops_incidents
                 SET probable_cause = $2, confidence = NULL
                 WHERE id = $1",
                &[&key.incident_id, &proposed_cause.as_deref()],
            )
            .await
            .map_err(|_| {
                tracing::error!("Failed to update latest incident diagnosis");
                DiagnosisEvidenceStoreError::Unavailable
            })?;
        }

        tx.execute(
            "INSERT INTO aiops.ops_incident_events
                (id, incident_id, correlation_id, event_type, summary, occurred_at)
             VALUES ($1, $2, $3, 'DIAGNOSIS', $4, statement_timestamp())",
            &[
                &event_id,
                &key.incident_id,
                &correlation_id,
                &timeline_summary,
            ],
        )
        .await
        .map_err(|_| {
            tracing::error!("Failed to append diagnosis timeline event");
            DiagnosisEvidenceStoreError::Unavailable
        })?;
        tx.execute(
            "UPDATE aiops.ops_diagnosis_evidence SET event_id = $2 WHERE id = $1",
            &[&evidence_id, &event_id],
        )
        .await
        .map_err(|_| {
            tracing::error!("Failed to link diagnosis evidence to timeline event");
            DiagnosisEvidenceStoreError::Unavailable
        })?;

        tx.commit().await.map_err(|_| {
            tracing::error!("Failed to commit diagnosis evidence transaction");
            DiagnosisEvidenceStoreError::Unavailable
        })?;
        Ok(PersistDiagnosisOutcome::Inserted)
    }
}

fn validate_record(record: &DiagnosisEvidenceRecord) -> Result<(), DiagnosisEvidenceStoreError> {
    let key = record.deduplication_key();
    if record.incident_id != key.incident_id
        || record.window.first_sample_unix_ms < 0
        || record.window.last_sample_unix_ms < record.window.first_sample_unix_ms
        || record.window.sample_count != 30
        || record.window.sample_interval_ms != 1_000
        || record
            .window
            .sample_interval_ms
            .checked_mul(i64::from(record.window.sample_count - 1))
            != record
                .window
                .last_sample_unix_ms
                .checked_sub(record.window.first_sample_unix_ms)
        || record.outcome.decision_eligible
        || record
            .outcome
            .model
            .as_ref()
            .is_some_and(|model| model.advisory_only == model.decision_eligible)
    {
        return Err(DiagnosisEvidenceStoreError::InvalidRecord);
    }
    if let Some(hash) = key.model_sha256.as_deref()
        && (hash.len() != 64 || !hash.bytes().all(|byte| byte.is_ascii_hexdigit()))
    {
        return Err(DiagnosisEvidenceStoreError::InvalidRecord);
    }
    if key.model_sha256.as_deref()
        != record
            .outcome
            .model
            .as_ref()
            .map(|model| model.sha256.as_str())
    {
        return Err(DiagnosisEvidenceStoreError::InvalidRecord);
    }
    if diagnosis_summary(&record.outcome, probable_cause(&record.outcome).as_deref())
        .chars()
        .count()
        > 1_000
    {
        return Err(DiagnosisEvidenceStoreError::InvalidRecord);
    }
    if !matches!(
        record.outcome.evidence.first(),
        Some(DiagnosisEvidenceReference::TargetIncident { incident_id, .. })
            if *incident_id == record.incident_id
    ) {
        return Err(DiagnosisEvidenceStoreError::InvalidRecord);
    }
    if let DiagnosisConclusion::ProbableOrigin { origin } = &record.outcome.conclusion {
        let is_supported_by_related_evidence = record.outcome.evidence.iter().any(|evidence| {
            matches!(
                evidence,
                DiagnosisEvidenceReference::RelatedIncident {
                    incident_id,
                    service_id,
                    call_path,
                    ..
                } if *incident_id == origin.incident_id
                    && service_id == &origin.service_id
                    && call_path == &origin.call_path
            )
        });
        if !is_supported_by_related_evidence {
            return Err(DiagnosisEvidenceStoreError::InvalidRecord);
        }
    }
    Ok(())
}

fn probable_cause(outcome: &HybridDiagnosisOutcome) -> Option<String> {
    let DiagnosisConclusion::ProbableOrigin { origin } = &outcome.conclusion else {
        return None;
    };
    Some(origin_summary(origin, outcome.model.as_ref()))
}

fn diagnosis_summary(outcome: &HybridDiagnosisOutcome, cause: Option<&str>) -> String {
    if let Some(cause) = cause {
        return cause.to_owned();
    }
    match &outcome.conclusion {
        DiagnosisConclusion::Ambiguous { .. } => {
            "Diagnóstico ambiguo; evidencia guardada sin origen seleccionado ni confianza.".into()
        }
        DiagnosisConclusion::Unknown { .. } => {
            "Diagnóstico desconocido; evidencia guardada sin causa ni confianza.".into()
        }
        DiagnosisConclusion::ProbableOrigin { .. } => {
            "Posible origen upstream; evidencia advisory sin confianza asignada.".into()
        }
    }
}

fn origin_summary(
    origin: &ProbableOrigin,
    model: Option<
        &crate::features::intelligence::application::hybrid_diagnosis::ModelEvidenceReference,
    >,
) -> String {
    let path = origin.call_path.join(" → ");
    let model_note = match model {
        Some(model) if model.advisory_only => "modelo de desarrollo inelegible; evidencia advisory",
        _ => "evidencia advisory; causalidad no probada",
    };
    format!(
        "Posible origen upstream en {} (ruta: {}; {}; sin confianza asignada).",
        origin.service_id, path, model_note
    )
}

#[cfg(test)]
mod tests {
    use uuid::Uuid;

    use crate::features::intelligence::application::hybrid_diagnosis::{
        DiagnosisConclusion, DiagnosisEvidenceReference, HybridDiagnosisOutcome,
        ModelEvidenceReference, ProbableOrigin,
    };

    use super::{origin_summary, probable_cause, validate_record};
    use crate::features::intelligence::application::ports::diagnosis_evidence::DiagnosisEvidenceRecord;

    #[test]
    fn only_typed_probable_origin_produces_a_persisted_cause_summary() {
        let outcome = HybridDiagnosisOutcome {
            conclusion: DiagnosisConclusion::ProbableOrigin {
                origin: ProbableOrigin {
                    service_id: "products".to_owned(),
                    incident_id: Uuid::from_u128(2),
                    first_observed_at_unix_ms: 100,
                    call_path: vec!["orders".to_owned(), "products".to_owned()],
                },
            },
            evidence: Vec::new(),
            model: Some(ModelEvidenceReference {
                artifact_id: "dev-model".to_owned(),
                sha256: "a".repeat(64),
                fault_label: Some("dependency_unavailable".to_owned()),
                decision_eligible: false,
                advisory_only: true,
            }),
            decision_eligible: false,
        };

        let cause = probable_cause(&outcome).expect("typed origin has a cause");
        assert!(cause.contains("products"));
        assert!(cause.contains("modelo de desarrollo inelegible"));
        assert!(cause.contains("sin confianza asignada"));
    }

    #[test]
    fn no_unknown_or_ambiguous_result_can_overwrite_probable_cause() {
        for conclusion in [
            DiagnosisConclusion::Unknown {
                reason: crate::features::intelligence::application::hybrid_diagnosis::UnknownDiagnosisReason::NoUpstreamAnomaly,
            },
            DiagnosisConclusion::Ambiguous {
                reason: crate::features::intelligence::application::hybrid_diagnosis::AmbiguousDiagnosisReason::MultipleUpstreamAnomalies,
                candidates: Vec::new(),
            },
        ] {
            let outcome = HybridDiagnosisOutcome {
                conclusion,
                evidence: Vec::new(),
                model: None,
                decision_eligible: false,
            };
            assert!(probable_cause(&outcome).is_none());
        }
    }

    #[test]
    fn record_validation_requires_matching_target_and_development_only_output() {
        let incident_id = Uuid::from_u128(1);
        let record = DiagnosisEvidenceRecord::new(
            incident_id,
            crate::features::intelligence::application::hybrid_diagnosis::DiagnosisWindowMetadata {
                first_sample_unix_ms: 1_000,
                last_sample_unix_ms: 30_000,
                sample_count: 30,
                sample_interval_ms: 1_000,
            },
            HybridDiagnosisOutcome {
                conclusion: DiagnosisConclusion::Unknown {
                    reason: crate::features::intelligence::application::hybrid_diagnosis::UnknownDiagnosisReason::ModelUnavailable,
                },
                evidence: vec![DiagnosisEvidenceReference::TargetIncident {
                    incident_id,
                    service_id: "orders".to_owned(),
                    state: crate::features::intelligence::application::hybrid_diagnosis::FaultState::Down,
                    first_observed_at_unix_ms: 30_000,
                    last_observed_at_unix_ms: 30_000,
                }],
                model: None,
                decision_eligible: false,
            },
        );
        assert!(validate_record(&record).is_ok());

        let mut mismatched_target = record.clone();
        if let Some(DiagnosisEvidenceReference::TargetIncident { incident_id, .. }) =
            mismatched_target.outcome.evidence.first_mut()
        {
            *incident_id = Uuid::from_u128(99);
        }
        assert_eq!(
            validate_record(&mismatched_target),
            Err(crate::features::intelligence::application::ports::diagnosis_evidence::DiagnosisEvidenceStoreError::InvalidRecord)
        );

        let mut decision_enabled = record;
        decision_enabled.outcome.decision_eligible = true;
        assert_eq!(
            validate_record(&decision_enabled),
            Err(crate::features::intelligence::application::ports::diagnosis_evidence::DiagnosisEvidenceStoreError::InvalidRecord)
        );
    }

    #[test]
    fn advisory_text_does_not_claim_causality_for_model_eligible_outputs() {
        let origin = ProbableOrigin {
            service_id: "products".to_owned(),
            incident_id: Uuid::from_u128(2),
            first_observed_at_unix_ms: 100,
            call_path: vec!["orders".to_owned(), "products".to_owned()],
        };
        let summary = origin_summary(&origin, None);
        assert!(summary.contains("causalidad no probada"));
        assert!(!summary.contains("causa confirmada"));
    }
}
