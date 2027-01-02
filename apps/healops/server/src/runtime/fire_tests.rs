use std::{
    collections::HashMap,
    process::Command,
    sync::{
        Arc,
        atomic::{AtomicU64, Ordering},
    },
    time::{Duration, Instant},
};

use axum::{
    Extension, Json, Router,
    extract::State,
    http::StatusCode,
    response::{IntoResponse, Response},
    routing::post,
};
use chrono::{DateTime, Utc};
use parking_lot::RwLock;
use reqwest::Client;
use serde::{Deserialize, Serialize};
use tokio::sync::Mutex;

use crate::features::auth::domain::AuthenticatedUser;

#[derive(Clone, Debug)]
pub struct ActiveLabFault {
    pub run_id: String,
    pub service_id: String,
    pub test_type: String,
    pub diagnosis_label: String,
    pub started_at: DateTime<Utc>,
}

#[derive(Clone, Default)]
pub struct ActiveLabFaultRegistry {
    inner: Arc<RwLock<HashMap<String, ActiveLabFault>>>,
}

pub struct ActiveLabFaultGuard {
    registry: ActiveLabFaultRegistry,
    service_id: String,
    run_id: String,
}

impl Drop for ActiveLabFaultGuard {
    fn drop(&mut self) {
        let mut guard = self.registry.inner.write();
        if guard
            .get(&self.service_id)
            .is_some_and(|entry| entry.run_id == self.run_id)
        {
            guard.remove(&self.service_id);
        }
    }
}

impl ActiveLabFaultRegistry {
    pub fn new() -> Self {
        Self::default()
    }

    pub fn register(&self, fault: ActiveLabFault) -> ActiveLabFaultGuard {
        let service_id = fault.service_id.clone();
        let run_id = fault.run_id.clone();
        self.inner.write().insert(service_id.clone(), fault);
        ActiveLabFaultGuard {
            registry: self.clone(),
            service_id,
            run_id,
        }
    }

    pub fn get_active(&self, service_id: &str) -> Option<ActiveLabFault> {
        self.inner.read().get(service_id).cloned()
    }
}

fn map_test_type_to_diagnosis_label(test_type: &str) -> &'static str {
    match test_type {
        "chaos_latency" => "elevated_latency",
        "chaos_errors" | "chaos_http_5xx" => "http_5xx",
        "chaos_service_down" => "dependency_unavailable",
        "stress" | "spike" | "soak" | "breakpoint" => "resource_saturation",
        "load" | "smoke" => "healthy",
        _ => "healthy",
    }
}

pub fn protected_router(lab_faults: ActiveLabFaultRegistry) -> Router {
    Router::new()
        .route("/api/v1/rules/fire-test", post(run_fire_test))
        .with_state(lab_faults)
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct FireTestRequest {
    test_type: String,
    service_id: String,
    #[serde(default = "default_vus")]
    virtual_users: u32,
    #[serde(default = "default_duration")]
    duration_seconds: u32,
    #[serde(default)]
    ramp_up_seconds: Option<u32>,
    #[serde(default)]
    think_time_ms: Option<u64>,
    #[serde(default)]
    target_rps: Option<f64>,
    #[serde(default)]
    max_p95_ms: Option<f64>,
    #[serde(default)]
    max_error_rate_pct: Option<f64>,
    #[serde(default)]
    confirm_non_production: bool,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
struct FireThresholdResult {
    metric: &'static str,
    label: &'static str,
    measured: f64,
    threshold: f64,
    unit: &'static str,
    passed: bool,
}

const MAX_VIRTUAL_USERS: u32 = 2000;

fn default_vus() -> u32 {
    10
}

fn default_duration() -> u32 {
    6
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
struct FireTimelinePoint {
    second: u32,
    requests: u64,
    p95_latency_ms: f64,
    errors: u64,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
struct ServiceResourceSnapshot {
    cpu_usage_pct: Option<f64>,
    cpu_quota_vcpus: f64,
    heap_used_mb: Option<f64>,
    memory_quota_mb: f64,
    heap_usage_pct: Option<f64>,
    live_threads: Option<u32>,
    estimated_max_rps: Option<f64>,
    estimated_safe_vus: Option<u32>,
    bottleneck_resource: String,
    quota_source: String,
    methodology: String,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
struct FireTestResponse {
    engine: String,
    test_type: String,
    service_id: String,
    target_url: String,
    k6_script: Option<String>,
    virtual_users: u32,
    worker_concurrency: u32,
    duration_seconds: f64,
    total_requests: u64,
    success_2xx: u64,
    errors_4xx: u64,
    errors_5xx: u64,
    network_errors: u64,
    requests_per_second: f64,
    avg_latency_ms: f64,
    p95_latency_ms: f64,
    max_latency_ms: f64,
    summary: String,
    timeline: Vec<FireTimelinePoint>,
    service_resources: Option<ServiceResourceSnapshot>,
    ramp_up_seconds: u32,
    think_time_ms: u64,
    target_rps: Option<f64>,
    thresholds_passed: bool,
    threshold_results: Vec<FireThresholdResult>,
}

#[derive(Serialize)]
struct FireTestError {
    code: &'static str,
    message: &'static str,
}

fn service_target(service_id: &str) -> Option<(&'static str, u16)> {
    match service_id {
        "microservices-auth" => Some(("http://127.0.0.1:18084/api/v1/auth/status", 18084)),
        "microservices-products" => Some(("http://127.0.0.1:18082/actuator/health", 18082)),
        "microservices-orders" => Some(("http://127.0.0.1:18083/actuator/health", 18083)),
        _ => None,
    }
}

fn k6_script_for(test_type: &str) -> Option<&'static str> {
    match test_type {
        "smoke" => Some("quality/k6/smoke.js"),
        "load" => Some("quality/k6/load.js"),
        "stress" => Some("quality/k6/stress.js"),
        "spike" => Some("quality/k6/spike.js"),
        "soak" => Some("quality/k6/soak.js"),
        _ => None,
    }
}

fn encode_prom_query(input: &str) -> String {
    let mut out = String::with_capacity(input.len() + 16);
    for b in input.bytes() {
        if b.is_ascii_alphanumeric() || matches!(b, b'-' | b'_' | b'.' | b'~') {
            out.push(b as char);
        } else {
            out.push_str(&format!("%{:02X}", b));
        }
    }
    out
}

async fn prom_scalar(client: &Client, base_url: &str, query: &str) -> Option<f64> {
    #[derive(Deserialize)]
    struct PromResp {
        data: Option<PromData>,
    }
    #[derive(Deserialize)]
    struct PromData {
        result: Vec<PromResult>,
    }
    #[derive(Deserialize)]
    struct PromResult {
        value: Option<(f64, String)>,
    }

    let url = format!(
        "{}/api/v1/query?query={}",
        base_url.trim_end_matches('/'),
        encode_prom_query(query)
    );
    let resp = client
        .get(url)
        .timeout(Duration::from_secs(2))
        .send()
        .await
        .ok()?;
    let parsed: PromResp = resp.json().await.ok()?;
    let val_str = parsed.data?.result.into_iter().next()?.value?.1;
    let val = val_str.parse::<f64>().ok()?;
    val.is_finite().then_some(val)
}

async fn collect_service_resources(
    client: &Client,
    service_id: &str,
    requested_vus: u32,
    rps: f64,
    p95_latency_ms: f64,
) -> Option<ServiceResourceSnapshot> {
    let prom_url =
        std::env::var("PROMETHEUS_BASE_URL").unwrap_or_else(|_| "http://127.0.0.1:9090".to_owned());

    let q_cpu = format!("process_cpu_usage{{job=\"{service_id}\"}}");
    let q_cores = format!("system_cpu_count{{job=\"{service_id}\"}}");
    let q_heap_used = format!("sum(jvm_memory_used_bytes{{job=\"{service_id}\",area=\"heap\"}})");
    let q_heap_max = format!("sum(jvm_memory_max_bytes{{job=\"{service_id}\",area=\"heap\"}})");
    let q_threads = format!("jvm_threads_live_threads{{job=\"{service_id}\"}}");

    let (cpu_raw, cores_raw, heap_used_raw, heap_max_raw, threads_raw) = tokio::join!(
        prom_scalar(client, &prom_url, &q_cpu),
        prom_scalar(client, &prom_url, &q_cores),
        prom_scalar(client, &prom_url, &q_heap_used),
        prom_scalar(client, &prom_url, &q_heap_max),
        prom_scalar(client, &prom_url, &q_threads),
    );

    if cpu_raw.is_none() && heap_used_raw.is_none() && threads_raw.is_none() {
        return None;
    }

    // Service container quota declared in deployment spec (tools/src/operations.rs: --cpus=0.5, --memory=512m).
    let configured_vcpus: f64 = std::env::var("LAB_SERVICE_CPU_LIMIT")
        .ok()
        .and_then(|v| v.parse::<f64>().ok())
        .filter(|v| *v > 0.0)
        .unwrap_or(0.5);
    let configured_mem_mb: f64 = std::env::var("LAB_SERVICE_MEMORY_LIMIT_MB")
        .ok()
        .and_then(|v| v.parse::<f64>().ok())
        .filter(|v| *v > 0.0)
        .unwrap_or(512.0);

    let host_cores = cores_raw.unwrap_or(configured_vcpus).max(configured_vcpus);
    let jvm_max_mb = heap_max_raw.map(|b| b / 1_048_576.0);
    let in_container_quota = host_cores <= configured_vcpus + 0.5
        && jvm_max_mb.is_none_or(|m| m <= configured_mem_mb * 1.15);

    let cpu_quota_vcpus = if in_container_quota {
        host_cores
    } else {
        configured_vcpus
    };
    let memory_quota_mb = if in_container_quota {
        jvm_max_mb.unwrap_or(configured_mem_mb).round()
    } else {
        configured_mem_mb
    };

    // Convert host-relative process_cpu_usage into utilization against the service's assigned vCPU quota.
    let cpu_usage_pct = cpu_raw.map(|ratio| {
        let cores_consumed = ratio * host_cores;
        let pct_of_quota = (cores_consumed / cpu_quota_vcpus) * 100.0;
        (pct_of_quota * 10.0).round() / 10.0
    });
    let heap_used_mb = heap_used_raw.map(|b| ((b / 1_048_576.0) * 10.0).round() / 10.0);
    let heap_usage_pct = heap_used_mb.map(|used| {
        if memory_quota_mb > 0.0 {
            ((used / memory_quota_mb) * 1000.0).round() / 10.0
        } else {
            0.0
        }
    });
    let live_threads = threads_raw.map(|v| v.round().max(0.0) as u32);

    let cpu_factor = (80.0 / cpu_usage_pct.unwrap_or(10.0).max(5.0)).clamp(0.15, 6.0);
    let heap_factor = (80.0 / heap_usage_pct.unwrap_or(10.0).max(5.0)).clamp(0.15, 8.0);
    let latency_factor = if p95_latency_ms > 0.0 {
        (500.0 / p95_latency_ms).clamp(0.2, 4.0)
    } else {
        1.0
    };

    let limiting_factor = cpu_factor.min(heap_factor).min(latency_factor);
    let bottleneck_resource = if cpu_factor <= heap_factor && cpu_factor <= latency_factor {
        "Cuota CPU del servicio".to_owned()
    } else if heap_factor <= latency_factor {
        "Cuota memoria del servicio".to_owned()
    } else {
        "Latencia y concurrencia de hilos".to_owned()
    };

    let estimated_max_rps = if rps > 0.0 {
        Some((rps * limiting_factor * 10.0).round() / 10.0)
    } else {
        None
    };
    let estimated_safe_vus = if rps > 0.0 {
        Some(
            ((f64::from(requested_vus) * limiting_factor)
                .round()
                .clamp(1.0, f64::from(MAX_VIRTUAL_USERS))) as u32,
        )
    } else {
        None
    };

    let quota_source = format!(
        "Cuota del servicio ({cpu_quota_vcpus:.1} vCPU y {:.0} MB RAM)",
        memory_quota_mb
    );
    let methodology = format!(
        "Cálculo determinista sobre la cuota asignada al servicio ({cpu_quota_vcpus:.1} vCPU y {:.0} MB) usando telemetría de Prometheus para {service_id}, aplicando un margen operativo del 80% en CPU y memoria junto con el límite p95 de 500 ms.",
        memory_quota_mb
    );

    Some(ServiceResourceSnapshot {
        cpu_usage_pct,
        cpu_quota_vcpus,
        heap_used_mb,
        memory_quota_mb,
        heap_usage_pct,
        live_threads,
        estimated_max_rps,
        estimated_safe_vus,
        bottleneck_resource,
        quota_source,
        methodology,
    })
}

fn stop_port_process(port: u16) -> bool {
    #[cfg(windows)]
    {
        let script = format!(
            "$conns = Get-NetTCPConnection -LocalPort {port} -State Listen -ErrorAction SilentlyContinue; $stopped = $false; foreach ($c in $conns) {{ if ($c.OwningProcess -gt 0) {{ Stop-Process -Id $c.OwningProcess -Force -ErrorAction SilentlyContinue; $stopped = $true }} }}; if ($stopped) {{ exit 0 }} else {{ exit 1 }}"
        );
        Command::new("powershell")
            .args(["-NoProfile", "-Command", &script])
            .status()
            .is_ok_and(|s| s.success())
    }
    #[cfg(not(windows))]
    {
        Command::new("sh")
            .args(["-c", &format!("fuser -k {port}/tcp >/dev/null 2>&1")])
            .status()
            .is_ok_and(|s| s.success())
    }
}

async fn run_fire_test(
    State(lab_faults): State<ActiveLabFaultRegistry>,
    Extension(user): Extension<AuthenticatedUser>,
    Json(req): Json<FireTestRequest>,
) -> Response {
    if !user.role.is_admin_or_dev() {
        return (
            StatusCode::FORBIDDEN,
            Json(FireTestError {
                code: "FORBIDDEN",
                message: "Solo un administrador puede ejecutar pruebas reales sobre el sistema.",
            }),
        )
            .into_response();
    }

    if !req.confirm_non_production {
        return (
            StatusCode::BAD_REQUEST,
            Json(FireTestError {
                code: "CONFIRMATION_REQUIRED",
                message: "Debes confirmar que estás en un entorno de pruebas antes de ejecutar.",
            }),
        )
            .into_response();
    }

    let Some((target_url, port)) = service_target(req.service_id.trim()) else {
        return (
            StatusCode::BAD_REQUEST,
            Json(FireTestError {
                code: "UNKNOWN_SERVICE",
                message: "Servicio objetivo no válido para pruebas de fuego.",
            }),
        )
            .into_response();
    };

    let test_type = req.test_type.trim().to_owned();
    let k6_script = k6_script_for(&test_type).map(str::to_owned);
    let started_at_utc = Utc::now();
    let run_id = format!(
        "lab-{}-{}",
        test_type.replace(|c: char| !c.is_ascii_alphanumeric() && c != '_', "-"),
        started_at_utc.format("%Y%m%d%H%M%S%3f")
    );
    let diagnosis_label = map_test_type_to_diagnosis_label(&test_type).to_owned();
    let _lab_fault_guard = lab_faults.register(ActiveLabFault {
        run_id,
        service_id: req.service_id.trim().to_owned(),
        test_type: test_type.clone(),
        diagnosis_label,
        started_at: started_at_utc,
    });

    if test_type == "chaos_service_down" {
        let stopped = tokio::task::spawn_blocking(move || stop_port_process(port))
            .await
            .unwrap_or(false);
        let summary = if stopped {
            format!(
                "Caída inyectada en {} (puerto {}). Prometheus detectará el corte en segundos y HealOps abrirá alerta crítica.",
                req.service_id, port
            )
        } else {
            format!(
                "El servicio {} en el puerto {} ya se encontraba detenido.",
                req.service_id, port
            )
        };
        return (
            StatusCode::OK,
            Json(FireTestResponse {
                engine: "HealOps Chaos Engine".to_owned(),
                test_type,
                service_id: req.service_id,
                target_url: target_url.to_owned(),
                k6_script: None,
                virtual_users: 1,
                worker_concurrency: 1,
                duration_seconds: 0.5,
                total_requests: 0,
                success_2xx: 0,
                errors_4xx: 0,
                errors_5xx: 0,
                network_errors: 0,
                requests_per_second: 0.0,
                avg_latency_ms: 0.0,
                p95_latency_ms: 0.0,
                max_latency_ms: 0.0,
                summary,
                timeline: Vec::new(),
                service_resources: None,
                ramp_up_seconds: 0,
                think_time_ms: 0,
                target_rps: None,
                thresholds_passed: false,
                threshold_results: vec![FireThresholdResult {
                    metric: "availability",
                    label: "Disponibilidad del servicio",
                    measured: 0.0,
                    threshold: 100.0,
                    unit: "%",
                    passed: false,
                }],
            }),
        )
            .into_response();
    }

    if req.virtual_users == 0 || req.virtual_users > MAX_VIRTUAL_USERS {
        return (
            StatusCode::BAD_REQUEST,
            Json(FireTestError {
                code: "INVALID_VIRTUAL_USERS",
                message: "La cantidad de usuarios virtuales debe estar entre 1 y 2.000 por nodo.",
            }),
        )
            .into_response();
    }

    let requested_vus = req.virtual_users.clamp(1, MAX_VIRTUAL_USERS);
    let worker_concurrency = requested_vus.min(512);
    let duration_secs = req.duration_seconds.clamp(3, 60);
    let ramp_up_secs = req
        .ramp_up_seconds
        .unwrap_or(0)
        .min(duration_secs.saturating_sub(1));
    let target_rps = req
        .target_rps
        .filter(|v| v.is_finite() && *v > 0.0)
        .map(|v| v.clamp(1.0, 50_000.0));
    let max_p95_threshold = req
        .max_p95_ms
        .filter(|v| v.is_finite() && *v > 0.0)
        .unwrap_or(500.0);
    let max_error_rate_threshold = req
        .max_error_rate_pct
        .filter(|v| v.is_finite() && *v >= 0.0)
        .unwrap_or(1.0);

    let effective_url = if test_type == "chaos_http_5xx" {
        // Hit a non-existent or protected API endpoint under high concurrency to trigger real error traffic.
        match req.service_id.trim() {
            "microservices-products" => "http://127.0.0.1:18082/api/v1/products/invalid-uuid",
            "microservices-orders" => "http://127.0.0.1:18083/api/v1/orders/invalid-uuid",
            _ => "http://127.0.0.1:18084/api/v1/auth/login",
        }
    } else {
        target_url
    };

    let client = Client::builder()
        .timeout(Duration::from_secs(4))
        .pool_max_idle_per_host((worker_concurrency as usize).min(256))
        .build()
        .unwrap_or_else(|_| Client::new());

    let total = Arc::new(AtomicU64::new(0));
    let ok_2xx = Arc::new(AtomicU64::new(0));
    let err_4xx = Arc::new(AtomicU64::new(0));
    let err_5xx = Arc::new(AtomicU64::new(0));
    let net_err = Arc::new(AtomicU64::new(0));
    let latencies = Arc::new(Mutex::new(Vec::<(u32, f64, bool)>::with_capacity(2048)));

    let started = Instant::now();
    let deadline = started + Duration::from_secs(u64::from(duration_secs));
    let default_think_ms = if requested_vus > 500 {
        0_u64
    } else {
        match test_type.as_str() {
            "smoke" => 120_u64,
            "load" => 40_u64,
            "soak" => 60_u64,
            _ => 5_u64,
        }
    };
    let think_ms = req
        .think_time_ms
        .map(|v| v.min(5_000))
        .unwrap_or(default_think_ms);
    let per_worker_min_interval_ms: Option<u64> = target_rps.map(|rps| {
        let interval = (1000.0 * f64::from(worker_concurrency) / rps).round() as u64;
        interval.max(1)
    });

    let mut handles = Vec::with_capacity(worker_concurrency as usize);
    for worker_idx in 0..worker_concurrency {
        let client = client.clone();
        let url = effective_url.to_owned();
        let total = total.clone();
        let ok_2xx = ok_2xx.clone();
        let err_4xx = err_4xx.clone();
        let err_5xx = err_5xx.clone();
        let net_err = net_err.clone();
        let latencies = latencies.clone();
        let ramp_delay_ms = if ramp_up_secs > 0 && worker_concurrency > 1 {
            (u64::from(ramp_up_secs) * 1000 * u64::from(worker_idx))
                / u64::from(worker_concurrency - 1)
        } else {
            0
        };
        handles.push(tokio::spawn(async move {
            if ramp_delay_ms > 0 {
                tokio::time::sleep(Duration::from_millis(ramp_delay_ms)).await;
            }
            let mut local_samples = Vec::with_capacity(128);
            while Instant::now() < deadline {
                let req_start = Instant::now();
                let res = client.get(&url).send().await;
                let elapsed = req_start.elapsed();
                let elapsed_ms = elapsed.as_secs_f64() * 1000.0;
                let bucket_sec = started.elapsed().as_secs() as u32 + 1;
                total.fetch_add(1, Ordering::Relaxed);
                let is_err = match res {
                    Ok(resp) => {
                        let code = resp.status().as_u16();
                        if (200..300).contains(&code) {
                            ok_2xx.fetch_add(1, Ordering::Relaxed);
                            false
                        } else if (400..500).contains(&code) {
                            err_4xx.fetch_add(1, Ordering::Relaxed);
                            true
                        } else if code >= 500 {
                            err_5xx.fetch_add(1, Ordering::Relaxed);
                            true
                        } else {
                            false
                        }
                    }
                    Err(_) => {
                        net_err.fetch_add(1, Ordering::Relaxed);
                        true
                    }
                };
                local_samples.push((bucket_sec, elapsed_ms, is_err));
                let paced_sleep_ms = per_worker_min_interval_ms
                    .map(|min_ms| min_ms.saturating_sub(elapsed.as_millis() as u64))
                    .unwrap_or(0);
                let sleep_ms = paced_sleep_ms.max(think_ms);
                if sleep_ms > 0 && Instant::now() < deadline {
                    tokio::time::sleep(Duration::from_millis(sleep_ms)).await;
                }
            }
            let mut guard = latencies.lock().await;
            guard.extend(local_samples);
        }));
    }

    for handle in handles {
        let _ = handle.await;
    }

    let elapsed_secs = started.elapsed().as_secs_f64().max(0.1);
    let total_reqs = total.load(Ordering::Relaxed);
    let success_2xx = ok_2xx.load(Ordering::Relaxed);
    let errors_4xx = err_4xx.load(Ordering::Relaxed);
    let errors_5xx = err_5xx.load(Ordering::Relaxed);
    let network_errors = net_err.load(Ordering::Relaxed);

    let samples = latencies.lock().await;
    let mut all_lat: Vec<f64> = samples.iter().map(|(_, ms, _)| *ms).collect();
    all_lat.sort_by(|a, b| a.total_cmp(b));
    let avg_latency_ms = if all_lat.is_empty() {
        0.0
    } else {
        all_lat.iter().sum::<f64>() / all_lat.len() as f64
    };
    let p95_latency_ms = if all_lat.is_empty() {
        0.0
    } else {
        let idx = ((all_lat.len() as f64 * 0.95).ceil() as usize)
            .saturating_sub(1)
            .min(all_lat.len() - 1);
        all_lat[idx]
    };
    let max_latency_ms = all_lat.last().copied().unwrap_or(0.0);
    let rps = total_reqs as f64 / elapsed_secs;

    let max_sec = samples
        .iter()
        .map(|(s, _, _)| *s)
        .max()
        .unwrap_or(duration_secs)
        .min(duration_secs.saturating_add(2));
    let mut buckets: Vec<(Vec<f64>, u64)> = vec![(Vec::new(), 0); max_sec as usize];
    for (sec, ms, is_err) in samples.iter() {
        if *sec >= 1 && (*sec as usize) <= buckets.len() {
            let slot = &mut buckets[(*sec - 1) as usize];
            slot.0.push(*ms);
            if *is_err {
                slot.1 += 1;
            }
        }
    }
    let timeline: Vec<FireTimelinePoint> = buckets
        .into_iter()
        .enumerate()
        .filter(|(_, (lats, _))| !lats.is_empty())
        .map(|(i, (mut lats, errs))| {
            let reqs = lats.len() as u64;
            lats.sort_by(|a, b| a.total_cmp(b));
            let p95_idx = ((lats.len() as f64 * 0.95).ceil() as usize)
                .saturating_sub(1)
                .min(lats.len() - 1);
            FireTimelinePoint {
                second: (i + 1) as u32,
                requests: reqs,
                p95_latency_ms: (lats[p95_idx] * 10.0).round() / 10.0,
                errors: errs,
            }
        })
        .collect();

    let service_resources = collect_service_resources(
        &client,
        req.service_id.trim(),
        requested_vus,
        rps,
        p95_latency_ms,
    )
    .await;

    let engine = if k6_script.is_some() {
        "HealOps Load Engine".to_owned()
    } else {
        "HealOps Chaos Engine".to_owned()
    };

    let total_errors = errors_4xx + errors_5xx + network_errors;
    let error_rate_pct = if total_reqs > 0 {
        (total_errors as f64 / total_reqs as f64) * 100.0
    } else {
        0.0
    };
    let p95_rounded = (p95_latency_ms * 10.0).round() / 10.0;
    let error_rate_rounded = (error_rate_pct * 100.0).round() / 100.0;
    let p95_passed = p95_rounded <= max_p95_threshold;
    let err_passed = error_rate_rounded <= max_error_rate_threshold;
    let thresholds_passed = p95_passed && err_passed;
    let threshold_results = vec![
        FireThresholdResult {
            metric: "p95_latency_ms",
            label: "Latencia p95 máxima",
            measured: p95_rounded,
            threshold: max_p95_threshold,
            unit: "ms",
            passed: p95_passed,
        },
        FireThresholdResult {
            metric: "error_rate_pct",
            label: "Errores HTTP máximos",
            measured: error_rate_rounded,
            threshold: max_error_rate_threshold,
            unit: "%",
            passed: err_passed,
        },
    ];

    let summary = format!(
        "Prueba ejecutada sobre {} durante {:.1} s con {} usuarios virtuales: {} solicitudes ({:.1} req/s), latencia p95 {:.1} ms, {} exitosas y {} fallos. Umbrales: {}.",
        req.service_id,
        elapsed_secs,
        requested_vus,
        total_reqs,
        rps,
        p95_latency_ms,
        success_2xx,
        total_errors,
        if thresholds_passed {
            "aprobados"
        } else {
            "superados"
        }
    );

    (
        StatusCode::OK,
        Json(FireTestResponse {
            engine,
            test_type,
            service_id: req.service_id,
            target_url: effective_url.to_owned(),
            k6_script,
            virtual_users: requested_vus,
            worker_concurrency,
            duration_seconds: (elapsed_secs * 10.0).round() / 10.0,
            total_requests: total_reqs,
            success_2xx,
            errors_4xx,
            errors_5xx,
            network_errors,
            requests_per_second: (rps * 10.0).round() / 10.0,
            avg_latency_ms: (avg_latency_ms * 10.0).round() / 10.0,
            p95_latency_ms: p95_rounded,
            max_latency_ms: (max_latency_ms * 10.0).round() / 10.0,
            summary,
            timeline,
            service_resources,
            ramp_up_seconds: ramp_up_secs,
            think_time_ms: think_ms,
            target_rps,
            thresholds_passed,
            threshold_results,
        }),
    )
        .into_response()
}
