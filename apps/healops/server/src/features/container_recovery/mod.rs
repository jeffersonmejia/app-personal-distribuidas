//! Manual recovery for the explicitly configured local protection workload.
//! The monitor proposes actions; only an administrator POST may reserve a restart.
mod docker;
mod model;
mod store;

use crate::{
    features::auth::domain::{AioPsRole, AuthenticatedUser},
    runtime::containers::{Target, load_targets},
};
use axum::{
    Extension, Json, Router,
    extract::{Path, State},
    http::StatusCode,
    routing::{get, post, put},
};
use docker::Probe;
use model::*;
use serde::Deserialize;
use serde_json::json;
use std::{collections::BTreeMap, env, sync::Arc, time::Duration};
use tokio::sync::{Mutex, RwLock};
use uuid::Uuid;

struct Core {
    manual: bool,
    targets: Vec<Target>,
    pool: deadpool_postgres::Pool,
    store: Mutex<store::Store>,
    cache: RwLock<Snapshot>,
}

type ApiError = (StatusCode, Json<serde_json::Value>);
fn error(status: StatusCode, code: &str) -> ApiError {
    (
        status,
        Json(json!({"status":status.as_u16(),"code":code,"correlationId":Uuid::new_v4()})),
    )
}
fn unavailable() -> ApiError {
    error(
        StatusCode::SERVICE_UNAVAILABLE,
        "RECOVERY_STORAGE_UNAVAILABLE",
    )
}
fn admin(actor: &AuthenticatedUser) -> Result<(), ApiError> {
    if actor.role != AioPsRole::Admin {
        return Err(error(StatusCode::FORBIDDEN, "ADMIN_REQUIRED"));
    }
    Ok(())
}
fn target<'a>(core: &'a Core, service: &str) -> Option<&'a Target> {
    let expected = format!("healops-protection-{service}-1");
    core.targets
        .iter()
        .find(|t| t.name == expected && t.kind == "service" && t.engine == "docker")
}
fn dependencies(core: &Core, service: &str, probes: &BTreeMap<String, Probe>) -> Vec<String> {
    let Some(target) = target(core, service) else {
        return vec!["TARGET_NOT_CONFIGURED".into()];
    };
    let has_database = target.depends_on.iter().any(|name| {
        core.targets
            .iter()
            .any(|t| t.name == *name && t.kind == "database" && t.engine == "docker")
    });
    if !has_database {
        return vec!["DATABASE_NOT_CONFIGURED".into()];
    }
    target
        .depends_on
        .iter()
        .filter(|name| !probes.get(*name).is_some_and(Probe::healthy))
        .map(|name| {
            core.targets
                .iter()
                .find(|t| t.name == *name)
                .map_or_else(|| name.clone(), |t| t.label.clone())
        })
        .collect()
}
fn probe_for<'a>(
    core: &Core,
    probes: &'a BTreeMap<String, Probe>,
    service: &str,
) -> Option<&'a Probe> {
    target(core, service).and_then(|t| probes.get(&t.name))
}
fn guard(core: &Core, policy: &Policy, probes: &BTreeMap<String, Probe>) -> &'static str {
    if !core.manual {
        return "RECOVERY_DISABLED";
    }
    if !policy.enabled {
        return "POLICY_DISABLED";
    }
    let Some(probe) = probe_for(core, probes, &policy.service) else {
        return "OBSERVATION_UNAVAILABLE";
    };
    if !probe.owned(&policy.service) {
        return "TARGET_NOT_OWNED";
    }
    if !dependencies(core, &policy.service, probes).is_empty() {
        return "DEPENDENCY_UNAVAILABLE";
    }
    if !probe.failed() {
        return if probe.healthy() {
            "TARGET_HEALTHY"
        } else {
            "OBSERVATION_UNAVAILABLE"
        };
    }
    "READY"
}

pub async fn router(pool: deadpool_postgres::Pool) -> Result<Router, Box<dyn std::error::Error>> {
    let manual = match env::var("AIOPS_CONTAINER_RECOVERY_MODE").as_deref() {
        Ok("manual") => true,
        Ok("disabled") | Err(env::VarError::NotPresent) => false,
        _ => return Err("AIOPS_CONTAINER_RECOVERY_MODE must be disabled or manual".into()),
    };
    let mut store = store::Store::open(&pool)
        .await
        .map_err(|_| "local recovery storage unavailable or controller lease already held")?;
    reconcile(&mut store)
        .await
        .map_err(|_| "recovery startup reconciliation failed")?;
    let cache = Snapshot {
        mode: if manual { "manual" } else { "disabled" },
        checked_at: None,
        observer_available: false,
        storage_available: true,
        verification_seconds: VERIFY_MS / 1000,
        hourly_limit: 3,
        policies: store.document.policies.clone(),
        services: vec![],
        incidents: store.document.incidents.clone(),
    };
    let core = Arc::new(Core {
        manual,
        targets: load_targets()?,
        pool,
        store: Mutex::new(store),
        cache: RwLock::new(cache),
    });
    tokio::spawn(monitor(core.clone()));
    Ok(Router::new()
        .route("/api/v1/container-recovery", get(read))
        .route(
            "/api/v1/container-recovery/policies/{service}",
            put(update_policy),
        )
        .route(
            "/api/v1/container-recovery/incidents/{id}/approve",
            post(approve),
        )
        .with_state(core))
}

async fn reconcile(store: &mut store::Store) -> Result<(), store::StoreError> {
    let mut restored = store.document.clone();
    let mut events = vec![];
    for incident in &mut restored.incidents {
        let mut interrupted = false;
        for attempt in &mut incident.attempts {
            if attempt.state == AttemptState::Reserved {
                attempt.state = AttemptState::Unknown;
                attempt.result = "OUTCOME_UNKNOWN".into();
                interrupted = true;
            }
        }
        if interrupted {
            incident.state = IncidentState::Review;
            incident.reason = "OUTCOME_UNKNOWN".into();
            events.push(Event::system(incident, "OUTCOME_UNKNOWN"));
        }
    }
    if restored != store.document {
        store.save(restored, events).await?;
    }
    Ok(())
}

async fn read(State(core): State<Arc<Core>>) -> Json<Snapshot> {
    let mut snapshot = core.cache.read().await.clone();
    if snapshot
        .checked_at
        .is_none_or(|checked| now() - checked > 20_000)
    {
        snapshot.observer_available = false;
    }
    Json(snapshot)
}

async fn monitor(core: Arc<Core>) {
    let mut interval = tokio::time::interval(Duration::from_secs(5));
    interval.set_missed_tick_behavior(tokio::time::MissedTickBehavior::Skip);
    let mut streaks = BTreeMap::<String, u32>::new();
    loop {
        interval.tick().await;
        let observed = docker::inspect(&core.targets).await;
        let available = observed.is_some();
        let probes = observed.unwrap_or_default();
        let mut store = core.store.lock().await;
        if store.client.is_closed()
            && let Ok(mut replacement) = store::Store::open(&core.pool).await
            && reconcile(&mut replacement).await.is_ok()
        {
            *store = replacement;
        }
        let mut next = store.document.clone();
        let mut events = vec![];
        let mut services = vec![];
        for service in SERVICES {
            let policy = next
                .policies
                .iter()
                .find(|p| p.service == service)
                .expect("validated policy")
                .clone();
            let probe = probe_for(&core, &probes, service);
            let failed = probe.is_some_and(Probe::failed);
            let streak = streaks.entry(service.into()).or_default();
            *streak = if failed {
                streak.saturating_add(1).min(1_000_000)
            } else {
                0
            };
            let state = match probe {
                Some(p) if p.healthy() => "HEALTHY",
                Some(p) if p.failed() => "FAILED",
                Some(p)
                    if p.state == "running"
                        && p.health.as_ref().is_some_and(|h| h.status == "starting") =>
                {
                    "STARTING"
                }
                _ => "UNKNOWN",
            };
            services.push(ServiceView {
                service: service.into(),
                container: target(&core, service).map(|t| t.name.clone()),
                state: state.into(),
                failed_checks: *streak,
                blocked_by: dependencies(&core, service, &probes),
            });
            if *streak >= policy.failures
                && !next
                    .incidents
                    .iter()
                    .any(|i| i.service == service && i.state.active())
                && let Some(probe) = probe.filter(|p| p.owned(service))
            {
                let incident = Incident {
                    id: Uuid::new_v4(),
                    service: service.into(),
                    container_id: probe.id.clone(),
                    state: IncidentState::Pending,
                    detected_at: now(),
                    updated_at: now(),
                    failed_checks: *streak,
                    reason: "READY".into(),
                    attempts: vec![],
                };
                events.push(Event::system(&incident, "DETECTED"));
                next.incidents.push(incident);
            }
            let hourly: usize = next
                .incidents
                .iter()
                .filter(|i| i.service == service)
                .flat_map(|i| &i.attempts)
                .filter(|a| now() - a.started_at < 3_600_000)
                .count();
            let Some(incident) = next
                .incidents
                .iter_mut()
                .find(|i| i.service == service && i.state.active())
            else {
                continue;
            };
            let before = incident.clone();
            if probe.is_some_and(|p| p.id != incident.container_id) {
                incident.state = IncidentState::Replaced;
                incident.reason = "CONTAINER_REPLACED".into();
            } else if let Some(attempt) = incident.attempts.last_mut().filter(|a| a.state.busy()) {
                if attempt.state == AttemptState::Reserved {
                    if now() - attempt.started_at > 60_000 {
                        attempt.state = AttemptState::Unknown;
                        attempt.result = "OUTCOME_UNKNOWN".into();
                        incident.state = IncidentState::Review;
                        incident.reason = "OUTCOME_UNKNOWN".into();
                    }
                } else if probe.is_some_and(|p| p.stable_after(attempt.started_at)) {
                    attempt.state = AttemptState::Succeeded;
                    attempt.result = "RECOVERY_VERIFIED".into();
                    attempt.finished_at = Some(now());
                    incident.state = IncidentState::Resolved;
                    incident.reason = "RECOVERY_VERIFIED".into();
                } else if attempt.state == AttemptState::Verifying
                    && now() - attempt.started_at > VERIFY_MS
                {
                    attempt.state = if available {
                        AttemptState::Failed
                    } else {
                        AttemptState::Unknown
                    };
                    attempt.result = if available {
                        "VERIFICATION_TIMEOUT"
                    } else {
                        "OUTCOME_UNKNOWN"
                    }
                    .into();
                    attempt.finished_at = Some(now());
                    incident.state = if available {
                        IncidentState::Failed
                    } else {
                        IncidentState::Review
                    };
                    incident.reason = attempt.result.clone();
                }
            } else if probe.is_some_and(|p| p.stable_after(incident.detected_at)) {
                incident.state = IncidentState::Resolved;
                incident.reason = "EXTERNAL_RECOVERY".into();
            } else {
                incident.failed_checks = *streak;
                let reason = guard(&core, &policy, &probes);
                if incident.attempts.len() >= policy.max_attempts as usize || hourly >= 3 {
                    incident.state = IncidentState::Exhausted;
                    incident.reason = "ATTEMPT_LIMIT_REACHED".into();
                } else if incident.attempts.last().is_some_and(|a| {
                    now() - a.started_at < i64::from(policy.cooldown_seconds) * 1000
                }) {
                    incident.state = IncidentState::Blocked;
                    incident.reason = "COOLDOWN_ACTIVE".into();
                } else if reason == "READY" && *streak >= policy.failures {
                    incident.state = IncidentState::Pending;
                    incident.reason = "READY".into();
                } else {
                    incident.state = IncidentState::Blocked;
                    incident.reason = if reason == "READY" {
                        "INSUFFICIENT_EVIDENCE"
                    } else {
                        reason
                    }
                    .into();
                }
            }
            if incident.state != before.state || incident.reason != before.reason {
                incident.updated_at = now();
                events.push(Event::system(incident, &incident.reason));
            }
        }
        while next.incidents.len() > 100 {
            if let Some(index) = next.incidents.iter().position(|i| !i.state.active()) {
                next.incidents.remove(index);
            } else {
                break;
            }
        }
        let storage_available = if next != store.document {
            store.save(next, events).await.is_ok()
        } else {
            store.client.simple_query("SELECT 1").await.is_ok()
        };
        let snapshot = Snapshot {
            mode: if core.manual { "manual" } else { "disabled" },
            checked_at: Some(now()),
            observer_available: available,
            storage_available,
            verification_seconds: VERIFY_MS / 1000,
            hourly_limit: 3,
            policies: store.document.policies.clone(),
            services,
            incidents: store.document.incidents.clone(),
        };
        *core.cache.write().await = snapshot;
    }
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
struct PolicyUpdate {
    enabled: bool,
    failures: u32,
    max_attempts: u32,
    cooldown_seconds: u32,
    version: u32,
}

async fn update_policy(
    State(core): State<Arc<Core>>,
    Extension(actor): Extension<AuthenticatedUser>,
    Path(service): Path<String>,
    Json(body): Json<PolicyUpdate>,
) -> Result<Json<Policy>, ApiError> {
    admin(&actor)?;
    let policy = Policy {
        service: service.clone(),
        enabled: body.enabled,
        failures: body.failures,
        max_attempts: body.max_attempts,
        cooldown_seconds: body.cooldown_seconds,
        version: body.version,
    };
    if !policy.valid() {
        return Err(error(StatusCode::BAD_REQUEST, "INVALID_POLICY"));
    }
    let mut store = core.store.lock().await;
    let mut next = store.document.clone();
    let existing = next
        .policies
        .iter_mut()
        .find(|p| p.service == service)
        .ok_or_else(|| error(StatusCode::NOT_FOUND, "POLICY_NOT_FOUND"))?;
    if existing.version != policy.version {
        return Err(error(StatusCode::CONFLICT, "POLICY_CONFLICT"));
    }
    let policy = Policy {
        version: policy
            .version
            .checked_add(1)
            .ok_or_else(|| error(StatusCode::CONFLICT, "POLICY_CONFLICT"))?,
        ..policy
    };
    *existing = policy.clone();
    let event = Event {
        incident: None,
        service,
        kind: "POLICY_UPDATED".into(),
        actor: Some(actor.id),
        request: None,
        details: json!({"policy":policy,"actor":actor.username}),
    };
    store
        .save(next, vec![event])
        .await
        .map_err(|_| unavailable())?;
    core.cache.write().await.policies = store.document.policies.clone();
    Ok(Json(policy))
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
struct Approval {
    request_id: Uuid,
}

async fn approve(
    State(core): State<Arc<Core>>,
    Extension(actor): Extension<AuthenticatedUser>,
    Path(id): Path<Uuid>,
    Json(body): Json<Approval>,
) -> Result<(StatusCode, Json<serde_json::Value>), ApiError> {
    admin(&actor)?;
    if !core.manual {
        return Err(error(StatusCode::CONFLICT, "RECOVERY_DISABLED"));
    }
    if body.request_id.is_nil() {
        return Err(error(StatusCode::BAD_REQUEST, "INVALID_REQUEST"));
    }
    let mut store = core.store.lock().await;
    if let Some(row) = store
        .client
        .query_opt(
            "SELECT actor_id FROM aiops.container_recovery_events WHERE request_id=$1",
            &[&body.request_id],
        )
        .await
        .map_err(|_| unavailable())?
    {
        if row.get::<_, Option<Uuid>>(0) != Some(actor.id) {
            return Err(error(StatusCode::CONFLICT, "REQUEST_CONFLICT"));
        }
        return Ok((StatusCode::OK, Json(json!({"status":"ALREADY_PROCESSED"}))));
    }
    let original = store
        .document
        .incidents
        .iter()
        .find(|i| i.id == id && i.state.active())
        .ok_or_else(|| error(StatusCode::NOT_FOUND, "INCIDENT_NOT_FOUND"))?
        .clone();
    if store
        .document
        .incidents
        .iter()
        .filter(|i| i.state.active())
        .any(|i| i.attempts.iter().any(|a| a.state.busy()))
    {
        return Err(error(StatusCode::CONFLICT, "ACTION_IN_PROGRESS"));
    }
    let policy = store
        .document
        .policies
        .iter()
        .find(|p| p.service == original.service)
        .expect("validated policy")
        .clone();
    if original.attempts.len() >= policy.max_attempts as usize {
        return Err(error(StatusCode::CONFLICT, "ATTEMPT_LIMIT_REACHED"));
    }
    let (count, last) = store
        .restart_budget(&original.service)
        .await
        .map_err(|_| unavailable())?;
    if count >= 3 {
        return Err(error(StatusCode::CONFLICT, "HOURLY_LIMIT_REACHED"));
    }
    if last.is_some_and(|at| now() - at < i64::from(policy.cooldown_seconds) * 1000) {
        return Err(error(StatusCode::CONFLICT, "COOLDOWN_ACTIVE"));
    }
    let cache = core.cache.read().await;
    if !cache.storage_available
        || !cache.observer_available
        || cache.checked_at.is_none_or(|at| now() - at > 20_000)
    {
        return Err(error(
            StatusCode::SERVICE_UNAVAILABLE,
            "OBSERVATION_UNAVAILABLE",
        ));
    }
    if !cache
        .services
        .iter()
        .any(|s| s.service == original.service && s.failed_checks >= policy.failures)
    {
        return Err(error(StatusCode::CONFLICT, "INSUFFICIENT_EVIDENCE"));
    }
    drop(cache);
    let probes = docker::inspect(&core.targets)
        .await
        .ok_or_else(|| error(StatusCode::SERVICE_UNAVAILABLE, "OBSERVATION_UNAVAILABLE"))?;
    let reason = guard(&core, &policy, &probes);
    if reason != "READY" {
        return Err(error(StatusCode::CONFLICT, reason));
    }
    if probe_for(&core, &probes, &original.service).is_none_or(|p| p.id != original.container_id) {
        return Err(error(StatusCode::CONFLICT, "TARGET_CHANGED"));
    }
    let attempt = Attempt {
        id: Uuid::new_v4(),
        request_id: body.request_id,
        state: AttemptState::Reserved,
        approved_by: actor.username.clone(),
        actor_id: actor.id,
        started_at: now(),
        finished_at: None,
        result: "APPROVED".into(),
    };
    let receipt = attempt.id;
    let mut next = store.document.clone();
    let incident = next
        .incidents
        .iter_mut()
        .find(|i| i.id == id)
        .expect("known incident");
    incident.state = IncidentState::Recovering;
    incident.reason = "APPROVED".into();
    incident.updated_at = now();
    incident.attempts.push(attempt);
    let mut event = Event::system(incident, "APPROVED");
    event.actor = Some(actor.id);
    event.request = Some(body.request_id);
    store
        .save(next, vec![event])
        .await
        .map_err(|_| unavailable())?;
    core.cache.write().await.incidents = store.document.incidents.clone();
    drop(store);
    tokio::spawn(dispatch(core, id, receipt, policy.version));
    Ok((
        StatusCode::ACCEPTED,
        Json(json!({"status":"RESERVED","attemptId":receipt})),
    ))
}

async fn dispatch(core: Arc<Core>, incident_id: Uuid, attempt_id: Uuid, version: u32) {
    // Revalidate after reservation. A policy change, healthy target or bad dependency cancels dispatch.
    let probes = docker::inspect(&core.targets).await.unwrap_or_default();
    let mut store = core.store.lock().await;
    let Some(incident) = store
        .document
        .incidents
        .iter()
        .find(|i| i.id == incident_id)
    else {
        return;
    };
    let service = incident.service.clone();
    let container_id = incident.container_id.clone();
    let policy = store
        .document
        .policies
        .iter()
        .find(|p| p.service == service)
        .expect("validated policy");
    let reason = guard(&core, policy, &probes);
    let valid = reason == "READY"
        && policy.version == version
        && probe_for(&core, &probes, &service).is_some_and(|p| p.id == container_id);
    if store.client.simple_query("SELECT 1").await.is_err() {
        return;
    } // durable RESERVED reconciles as UNKNOWN on restart
    if !valid {
        let mut next = store.document.clone();
        let incident = next
            .incidents
            .iter_mut()
            .find(|i| i.id == incident_id)
            .expect("known incident");
        let attempt = incident
            .attempts
            .iter_mut()
            .find(|a| a.id == attempt_id)
            .expect("known reservation");
        attempt.state = AttemptState::Skipped;
        attempt.result = if reason == "READY" {
            "POLICY_OR_TARGET_CHANGED"
        } else {
            reason
        }
        .into();
        attempt.finished_at = Some(now());
        incident.state = IncidentState::Blocked;
        incident.reason = attempt.result.clone();
        let event = Event::system(incident, "DISPATCH_SKIPPED");
        let _ = store.save(next, vec![event]).await;
        return;
    }
    drop(store);
    let result = docker::restart(&container_id).await;
    let mut store = core.store.lock().await;
    let mut next = store.document.clone();
    let Some(incident) = next
        .incidents
        .iter_mut()
        .find(|i| i.id == incident_id && i.state.active())
    else {
        return;
    };
    let Some(attempt) = incident
        .attempts
        .iter_mut()
        .find(|a| a.id == attempt_id && a.state == AttemptState::Reserved)
    else {
        return;
    };
    let acknowledged = result == "ACKNOWLEDGED";
    attempt.state = if acknowledged {
        AttemptState::Verifying
    } else {
        AttemptState::Unknown
    };
    attempt.result = result.into();
    incident.state = if acknowledged {
        IncidentState::Verifying
    } else {
        IncidentState::Review
    };
    incident.reason = result.into();
    incident.updated_at = now();
    let event = Event::system(incident, result);
    let _ = store.save(next, vec![event]).await;
}
