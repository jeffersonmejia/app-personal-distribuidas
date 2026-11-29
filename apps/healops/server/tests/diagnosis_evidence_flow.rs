use std::{
    env,
    sync::{Arc, Mutex},
    time::Duration,
};

use aiops_platform::features::{
    incidents::{
        application::{ports::IncidentObservationStore, ports::IncidentReader},
        domain::{IncidentObservation, IncidentStatus, ObservationState},
        infrastructure::{PostgresIncidentObservationStore, PostgresIncidentReader},
    },
    intelligence::{
        application::{
            hybrid_diagnosis::{
                DiagnosisFreshness, DiagnosisModelEvidence, DiagnosisWindowMetadata, FaultState,
                HybridDiagnosisInput, TimedIncidentObservation, VerifiedCallGraph, diagnose_hybrid,
            },
            ports::diagnosis_context::DiagnosisContextSource,
            ports::diagnosis_evidence::{
                DiagnosisEvidenceRecord, DiagnosisEvidenceWriter, PersistDiagnosisOutcome,
            },
        },
        infrastructure::{
            postgres_diagnosis::PostgresDiagnosisEvidenceWriter,
            postgres_diagnosis_context::PostgresDiagnosisContextSource,
        },
    },
    observability::domain::ServiceEdge,
};
use deadpool_postgres::{Config as PgConfig, Pool, Runtime, tokio_postgres::NoTls};
use uuid::Uuid;

const ORDERS: &str = "microservices-orders";
const PRODUCTS: &str = "microservices-products";
const DEVELOPMENT_HASH_UPPER: &str =
    "ABCDEF0123456789ABCDEF0123456789ABCDEF0123456789ABCDEF0123456789";

fn isolated_pool() -> Pool {
    assert_eq!(
        env::var("AIOPS_STAGE003_TEST_DATABASE").as_deref(),
        Ok("1"),
        "the PostgreSQL integration runner must explicitly enable this test"
    );
    let database_url = env::var("AIOPS_DATABASE_URL")
        .expect("AIOPS_DATABASE_URL must target the disposable AIOps test database");
    let mut config = PgConfig::new();
    config.url = Some(database_url);
    let postgres = config
        .get_pg_config()
        .expect("valid disposable PostgreSQL URL");
    assert!(postgres.get_hosts().iter().all(|host| matches!(
        host,
        deadpool_postgres::tokio_postgres::config::Host::Tcp(host) if host == "127.0.0.1"
    )));
    assert_eq!(postgres.get_ports(), &[55441]);
    assert_eq!(postgres.get_dbname(), Some("aiops_db"));
    assert_eq!(postgres.get_user(), Some("aiops_app"));
    config
        .create_pool(Some(Runtime::Tokio1), NoTls)
        .expect("pool for disposable PostgreSQL")
}

#[derive(Default)]
struct OwnedRows(Mutex<Vec<Uuid>>);

impl OwnedRows {
    fn add(&self, id: Uuid) {
        self.0.lock().expect("owned-row lock").push(id);
    }

    fn ids(&self) -> Vec<Uuid> {
        self.0.lock().expect("owned-row lock").clone()
    }
}

struct CleanupGuard {
    pool: Pool,
    rows: Arc<OwnedRows>,
    armed: bool,
}

impl CleanupGuard {
    fn new(pool: Pool, rows: Arc<OwnedRows>) -> Self {
        Self {
            pool,
            rows,
            armed: true,
        }
    }

    async fn cleanup(&mut self) {
        cleanup_owned_rows(&self.pool, &self.rows.ids())
            .await
            .expect("remove only this integration test's UUID rows");
        self.armed = false;
    }
}

impl Drop for CleanupGuard {
    fn drop(&mut self) {
        if !self.armed {
            return;
        }
        let pool = self.pool.clone();
        let ids = self.rows.ids();
        if let Ok(runtime) = tokio::runtime::Handle::try_current() {
            runtime.spawn(async move {
                let _ = cleanup_owned_rows(&pool, &ids).await;
            });
        }
    }
}

async fn cleanup_owned_rows(pool: &Pool, ids: &[Uuid]) -> Result<(), Box<dyn std::error::Error>> {
    if ids.is_empty() {
        return Ok(());
    }
    let mut connection = pool.get().await?;
    let transaction = connection.transaction().await?;
    transaction
        .execute(
            "DELETE FROM aiops.ops_incident_events WHERE incident_id = ANY($1::uuid[])",
            &[&ids],
        )
        .await?;
    transaction
        .execute(
            "DELETE FROM aiops.ops_incidents WHERE id = ANY($1::uuid[])",
            &[&ids],
        )
        .await?;
    transaction.commit().await?;
    Ok(())
}

async fn create_down_incident(
    store: &PostgresIncidentObservationStore,
    service_id: &str,
    observed_at_unix_ms: i64,
    owned_rows: &OwnedRows,
) -> Uuid {
    let observed_at = chrono::DateTime::<chrono::Utc>::from_timestamp_millis(observed_at_unix_ms)
        .expect("timestamp in supported range")
        .to_rfc3339_opts(chrono::SecondsFormat::Millis, true);
    let event = store
        .observe(&IncidentObservation {
            service_id: service_id.to_owned(),
            service_name: format!("Integration {service_id}"),
            state: ObservationState::Down,
            requests_per_second: Some(0.0),
            http_p95_milliseconds: Some(0.0),
            http5xx_rate: Some(0.0),
            observed_at,
        })
        .await
        .expect("persist fixture incident")
        .expect("DOWN observation creates an incident event");
    assert_eq!(event.payload.status, IncidentStatus::Detectado);
    owned_rows.add(event.incident_id);
    event.incident_id
}

async fn assert_fixture_services_are_unused(pool: &Pool) {
    let client = pool.get().await.expect("database connection");
    let fingerprints = vec![
        format!("service-health:{PRODUCTS}"),
        format!("service-health:{ORDERS}"),
    ];
    let rows: i64 = client
        .query_one(
            "SELECT count(*) FROM aiops.ops_incidents
             WHERE fingerprint = ANY($1::text[])",
            &[&fingerprints],
        )
        .await
        .expect("fixture preflight query")
        .get(0);
    assert_eq!(
        rows, 0,
        "the disposable DB must not already contain either fixed topology fixture"
    );
}

fn record_for(
    target_id: Uuid,
    dependency_id: Uuid,
    now_ms: i64,
    window_end_ms: i64,
    model: Option<DiagnosisModelEvidence>,
) -> DiagnosisEvidenceRecord {
    let input = HybridDiagnosisInput {
        target: TimedIncidentObservation {
            incident_id: target_id,
            service_id: ORDERS.to_owned(),
            state: FaultState::Down,
            first_observed_at_unix_ms: now_ms - 5_000,
            last_observed_at_unix_ms: now_ms - 5_000,
        },
        related_observations: vec![TimedIncidentObservation {
            incident_id: dependency_id,
            service_id: PRODUCTS.to_owned(),
            state: FaultState::Down,
            first_observed_at_unix_ms: now_ms - 10_000,
            last_observed_at_unix_ms: now_ms - 4_000,
        }],
        window: DiagnosisWindowMetadata {
            first_sample_unix_ms: window_end_ms - 29_000,
            last_sample_unix_ms: window_end_ms,
            sample_count: 30,
            sample_interval_ms: 1_000,
        },
        model,
        call_graph: VerifiedCallGraph::new(
            now_ms - 500,
            vec![ServiceEdge::new(ORDERS, PRODUCTS, "CALLS")],
        )
        .expect("verified test graph"),
    };
    let outcome = diagnose_hybrid(
        input,
        now_ms,
        DiagnosisFreshness {
            window_max_age_ms: 5_000,
            graph_max_age_ms: 5_000,
            observation_max_age_ms: 35_000,
        },
    )
    .expect("valid development diagnosis evidence");
    DiagnosisEvidenceRecord::new(
        target_id,
        DiagnosisWindowMetadata {
            first_sample_unix_ms: window_end_ms - 29_000,
            last_sample_unix_ms: window_end_ms,
            sample_count: 30,
            sample_interval_ms: 1_000,
        },
        outcome,
    )
}

fn development_model(hash: &str) -> DiagnosisModelEvidence {
    DiagnosisModelEvidence {
        artifact_id: "integration-development-only".into(),
        sha256: hash.into(),
        decision_eligible: false,
        fault_label: Some("dependency_unavailable".into()),
    }
}

#[tokio::test]
#[ignore = "requires the guarded disposable PostgreSQL runner on 127.0.0.1:55441"]
async fn postgres_diagnosis_evidence_is_atomic_deduplicated_and_latest_only() {
    let pool = isolated_pool();
    aiops_platform::runtime::migrations::apply(&pool)
        .await
        .expect("apply and validate checked-in migrations on the disposable test database");
    let client = pool.get().await.expect("database connection");
    let table_exists: bool = client
        .query_one(
            "SELECT to_regclass('aiops.ops_diagnosis_evidence') IS NOT NULL",
            &[],
        )
        .await
        .expect("V6 schema check")
        .get(0);
    assert!(
        table_exists,
        "runner must apply migrations including V6 first"
    );
    drop(client);
    assert_fixture_services_are_unused(&pool).await;

    let owned_rows = Arc::new(OwnedRows::default());
    let mut cleanup = CleanupGuard::new(pool.clone(), Arc::clone(&owned_rows));
    let incident_store = PostgresIncidentObservationStore::new(pool.clone());
    let now_ms = chrono::Utc::now().timestamp_millis();
    let dependency_observed_at_ms = now_ms - 10_000;
    let target_observed_at_ms = now_ms - 5_000;
    let dependency_id = create_down_incident(
        &incident_store,
        PRODUCTS,
        dependency_observed_at_ms,
        &owned_rows,
    )
    .await;
    let target_id =
        create_down_incident(&incident_store, ORDERS, target_observed_at_ms, &owned_rows).await;
    let context_source = PostgresDiagnosisContextSource::new(pool.clone());
    let active_context = context_source
        .active_incidents()
        .await
        .expect("load persisted active Orders/Products context");
    assert_eq!(active_context.len(), 2);
    for (id, service_id, observed_at_ms) in [
        (dependency_id, PRODUCTS, dependency_observed_at_ms),
        (target_id, ORDERS, target_observed_at_ms),
    ] {
        let persisted = active_context
            .iter()
            .find(|incident| incident.id == id)
            .expect("context includes each incident created by this test");
        assert_eq!(persisted.service_id, service_id);
        assert_eq!(persisted.first_observed_at_unix_ms, observed_at_ms);
        assert_eq!(persisted.last_observed_at_unix_ms, observed_at_ms);
    }
    let writer = Arc::new(PostgresDiagnosisEvidenceWriter::new(pool.clone()));
    let reader = PostgresIncidentReader::new(pool.clone());

    let probable = record_for(
        target_id,
        dependency_id,
        now_ms,
        now_ms - 1_000,
        Some(development_model(DEVELOPMENT_HASH_UPPER)),
    );
    let canonical_hash = DEVELOPMENT_HASH_UPPER.to_ascii_lowercase();
    assert_eq!(
        probable.deduplication_key().model_sha256.as_deref(),
        Some(canonical_hash.as_str()),
        "dedupe identity canonicalizes artifact hashes"
    );
    assert!(!probable.outcome.decision_eligible);

    let concurrent = tokio::time::timeout(Duration::from_secs(5), async {
        tokio::join!(
            writer.persist_atomic(probable.clone()),
            writer.persist_atomic(probable.clone())
        )
    })
    .await
    .expect("same-incident concurrent writes must not deadlock");
    let mut concurrent_outcomes = vec![
        concurrent.0.expect("first concurrent persistence"),
        concurrent.1.expect("second concurrent persistence"),
    ];
    concurrent_outcomes.sort_by_key(|outcome| match outcome {
        PersistDiagnosisOutcome::Inserted => 0,
        PersistDiagnosisOutcome::AlreadyPresent => 1,
    });
    assert_eq!(
        concurrent_outcomes,
        vec![
            PersistDiagnosisOutcome::Inserted,
            PersistDiagnosisOutcome::AlreadyPresent
        ]
    );

    let detail = reader
        .find_by_id(target_id)
        .await
        .expect("incident detail query")
        .expect("target incident exists");
    assert!(
        detail
            .probable_cause
            .as_deref()
            .is_some_and(|cause| cause.contains("advisory"))
    );
    assert_eq!(detail.confidence, None);
    assert!(detail.timeline.iter().any(|item| {
        item.kind == aiops_platform::features::incidents::domain::IncidentEventKind::Diagnosis
    }));

    let client = pool.get().await.expect("database connection");
    let evidence = client
        .query_one(
            "SELECT evidence, model_sha256, event_id
             FROM aiops.ops_diagnosis_evidence
             WHERE incident_id = $1",
            &[&target_id],
        )
        .await
        .expect("persisted evidence row");
    drop(client);
    let evidence_json: serde_json::Value = evidence.get("evidence");
    let canonical_hash: String = evidence.get("model_sha256");
    let linked_event: Option<Uuid> = evidence.get("event_id");
    assert_eq!(canonical_hash, DEVELOPMENT_HASH_UPPER.to_ascii_lowercase());
    assert_eq!(
        evidence_json["outcome"]["decisionEligible"],
        serde_json::Value::Bool(false)
    );
    assert_eq!(
        evidence_json["outcome"]["model"]["sha256"],
        serde_json::Value::String(canonical_hash)
    );
    assert!(linked_event.is_some());
    let client = pool.get().await.expect("database connection");
    let initial_event_count: i64 = client
        .query_one(
            "SELECT count(*) FROM aiops.ops_incident_events
             WHERE incident_id = $1 AND event_type = 'DIAGNOSIS'",
            &[&target_id],
        )
        .await
        .expect("diagnosis timeline count")
        .get(0);
    drop(client);
    assert_eq!(
        initial_event_count, 1,
        "duplicate concurrent writes add one event"
    );

    let unknown = record_for(target_id, dependency_id, now_ms, now_ms - 100, None);
    assert!(unknown.outcome.model.is_none());
    assert_eq!(
        writer
            .persist_atomic(unknown.clone())
            .await
            .expect("persist unknown result"),
        PersistDiagnosisOutcome::Inserted
    );
    assert_eq!(
        writer
            .persist_atomic(unknown.clone())
            .await
            .expect("NULL-hash dedupe retry"),
        PersistDiagnosisOutcome::AlreadyPresent,
        "NULL model hashes dedupe as a real identity value"
    );

    let client = pool.get().await.expect("database connection");
    let cleared_row = client
        .query_one(
            "SELECT probable_cause, confidence FROM aiops.ops_incidents WHERE id = $1",
            &[&target_id],
        )
        .await
        .expect("read cleared diagnosis");
    let cleared: (Option<String>, Option<f64>) = (
        cleared_row.get("probable_cause"),
        cleared_row.get("confidence"),
    );
    drop(client);
    assert_eq!(cleared, (None, None));
    let unknown_detail = reader
        .find_by_id(target_id)
        .await
        .expect("reader suppresses legacy fallback after persisted unknown")
        .expect("target incident exists");
    assert_eq!(unknown_detail.probable_cause, None);
    assert_eq!(unknown_detail.confidence, None);

    let older_probable = record_for(
        target_id,
        dependency_id,
        now_ms,
        now_ms - 200,
        Some(development_model(
            "bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb",
        )),
    );
    assert!(matches!(
        &older_probable.outcome.conclusion,
        aiops_platform::features::intelligence::application::hybrid_diagnosis::DiagnosisConclusion::ProbableOrigin { .. }
    ));
    assert_eq!(
        writer
            .persist_atomic(older_probable)
            .await
            .expect("persist older probable evidence"),
        PersistDiagnosisOutcome::Inserted
    );
    let still_unknown = reader
        .find_by_id(target_id)
        .await
        .expect("read latest evidence")
        .expect("target incident exists");
    assert_eq!(still_unknown.probable_cause, None);
    assert_eq!(still_unknown.confidence, None);

    let client = pool.get().await.expect("database connection");
    let diagnosis_events: i64 = client
        .query_one(
            "SELECT count(*) FROM aiops.ops_incident_events
             WHERE incident_id = $1 AND event_type = 'DIAGNOSIS'",
            &[&target_id],
        )
        .await
        .expect("final diagnosis timeline count")
        .get(0);
    drop(client);
    assert_eq!(diagnosis_events, 3);
    cleanup.cleanup().await;
}
