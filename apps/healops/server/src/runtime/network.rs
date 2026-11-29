//! Read-only, bounded aggregation of proxy access logs. Never changes security decisions.
use axum::{Json, Router, extract::State, routing::get};
use chrono::{DateTime, Utc};
use serde::{Deserialize, Serialize};
use std::{
    collections::BTreeMap,
    env,
    fs::File,
    io::{Read, Seek, SeekFrom},
    net::IpAddr,
    path::PathBuf,
    sync::Arc,
    time::Duration,
};
use tokio::sync::RwLock;

const MAX_BYTES: u64 = 4 * 1024 * 1024;
const WINDOW: i64 = 15 * 60;

#[derive(Clone, Default, Serialize)]
#[serde(rename_all = "camelCase")]
struct IpActivity {
    ip: String,
    requests: u64,
    blocked: u64,
    rate_limited: u64,
    server_errors: u64,
    average_latency_ms: f64,
    services: Vec<String>,
}

#[derive(Clone, Default, Serialize)]
#[serde(rename_all = "camelCase")]
struct TrafficBucket {
    minute: i64,
    requests: u64,
    blocked: u64,
    server_errors: u64,
}

#[derive(Clone, Serialize)]
#[serde(rename_all = "camelCase")]
struct Snapshot {
    configured: bool,
    observed_at: String,
    window_seconds: i64,
    log_available: bool,
    proxy_available: bool,
    bouncer_available: bool,
    active_decisions: Option<usize>,
    sampled: bool,
    requests: u64,
    blocked: u64,
    rate_limited: u64,
    server_errors: u64,
    unique_ips: usize,
    ips: Vec<IpActivity>,
    timeline: Vec<TrafficBucket>,
}

impl Snapshot {
    fn empty(configured: bool) -> Self {
        Self {
            configured,
            observed_at: Utc::now().to_rfc3339(),
            window_seconds: WINDOW,
            log_available: false,
            proxy_available: false,
            bouncer_available: false,
            active_decisions: None,
            sampled: false,
            requests: 0,
            blocked: 0,
            rate_limited: 0,
            server_errors: 0,
            unique_ips: 0,
            ips: vec![],
            timeline: vec![],
        }
    }
}

#[derive(Deserialize)]
struct AccessRow {
    #[serde(rename = "ClientHost")]
    ip: String,
    #[serde(rename = "StartUTC")]
    start: String,
    #[serde(rename = "DownstreamStatus")]
    status: u16,
    #[serde(rename = "OriginStatus", default)]
    origin_status: u16,
    #[serde(rename = "Duration", default)]
    duration: u64,
    #[serde(rename = "ServiceName", default)]
    service: String,
    #[serde(rename = "RouterName", default)]
    router: String,
}

fn aggregate(path: PathBuf) -> Snapshot {
    let mut snapshot = Snapshot::empty(true);
    let Ok(mut file) = File::open(path) else {
        return snapshot;
    };
    let Ok(meta) = file.metadata() else {
        return snapshot;
    };
    let offset = meta.len().saturating_sub(MAX_BYTES);
    if file.seek(SeekFrom::Start(offset)).is_err() {
        return snapshot;
    }
    let mut bytes = Vec::new();
    if file.take(MAX_BYTES).read_to_end(&mut bytes).is_err() {
        return snapshot;
    }
    snapshot.log_available = true;
    snapshot.sampled = offset > 0;
    let now = Utc::now().timestamp();
    let mut ips = BTreeMap::<String, IpActivity>::new();
    let mut buckets = BTreeMap::<i64, TrafficBucket>::new();
    let text = String::from_utf8_lossy(&bytes);
    for line in text.lines().skip(usize::from(offset > 0)) {
        let Ok(row) = serde_json::from_str::<AccessRow>(line) else {
            continue;
        };
        let Ok(ip) = row.ip.parse::<IpAddr>() else {
            continue;
        };
        let Ok(start) = DateTime::parse_from_rfc3339(&row.start) else {
            continue;
        };
        let timestamp = start.timestamp();
        if timestamp < now - WINDOW || timestamp > now + 5 {
            continue;
        }
        // An application's authorization rejection is not a security-layer block.
        let limited = row.status == 429 && row.origin_status == 0;
        let blocked = limited || row.status == 403 && row.origin_status == 0;
        let server_error = row.status >= 500;
        let ip = ip.to_string();
        let entry = ips.entry(ip.clone()).or_insert_with(|| IpActivity {
            ip,
            ..IpActivity::default()
        });
        entry.requests += 1;
        entry.blocked += u64::from(blocked);
        entry.rate_limited += u64::from(limited);
        entry.server_errors += u64::from(server_error);
        entry.average_latency_ms += row.duration as f64 / 1_000_000.0;
        let service = if row.service.is_empty() {
            &row.router
        } else {
            &row.service
        };
        let service = service.split('@').next().unwrap_or_default();
        if matches!(service, "auth" | "products" | "orders")
            && !entry.services.iter().any(|s| s == service)
        {
            entry.services.push(service.into());
        }
        let minute = timestamp / 60 * 60;
        let bucket = buckets.entry(minute).or_insert_with(|| TrafficBucket {
            minute,
            ..TrafficBucket::default()
        });
        bucket.requests += 1;
        bucket.blocked += u64::from(blocked);
        bucket.server_errors += u64::from(server_error);
        snapshot.requests += 1;
        snapshot.blocked += u64::from(blocked);
        snapshot.rate_limited += u64::from(limited);
        snapshot.server_errors += u64::from(server_error);
    }
    snapshot.unique_ips = ips.len();
    let mut ips: Vec<_> = ips.into_values().collect();
    for entry in &mut ips {
        entry.average_latency_ms /= entry.requests as f64;
    }
    ips.sort_by(|a, b| b.requests.cmp(&a.requests).then_with(|| a.ip.cmp(&b.ip)));
    ips.truncate(100);
    snapshot.ips = ips;
    snapshot.timeline = buckets.into_values().collect();
    snapshot
}

pub fn router() -> Result<Router, Box<dyn std::error::Error>> {
    let path = env::var_os("AIOPS_NETWORK_LOG_FILE").map(PathBuf::from);
    let snapshot = Arc::new(RwLock::new(Snapshot::empty(path.is_some())));
    if let Some(path) = path {
        let cache = snapshot.clone();
        let client = reqwest::Client::builder()
            .timeout(Duration::from_secs(2))
            .build()?;
        tokio::spawn(async move {
            let mut interval = tokio::time::interval(Duration::from_secs(5));
            interval.set_missed_tick_behavior(tokio::time::MissedTickBehavior::Skip);
            loop {
                interval.tick().await;
                let log = path.clone();
                let (sample, proxy, bouncer, decisions) = tokio::join!(
                    tokio::task::spawn_blocking(move || aggregate(log)),
                    client.get("http://127.0.0.1:18281/ping").send(),
                    client.get("http://127.0.0.1:18283/api/v1/health").send(),
                    async {
                        client
                            .get("http://127.0.0.1:18283/api/v1/blockList")
                            .send()
                            .await
                            .ok()?
                            .error_for_status()
                            .ok()?
                            .json::<Vec<String>>()
                            .await
                            .ok()
                    }
                );
                let Ok(mut value) = sample else {
                    continue;
                };
                value.proxy_available = proxy.is_ok_and(|r| r.status().is_success());
                value.bouncer_available = bouncer.is_ok_and(|r| r.status().is_success());
                value.active_decisions = decisions.map(|items| items.len());
                *cache.write().await = value;
            }
        });
    }
    Ok(Router::new()
        .route("/api/v1/network", get(read))
        .with_state(snapshot))
}

async fn read(State(snapshot): State<Arc<RwLock<Snapshot>>>) -> Json<Snapshot> {
    Json(snapshot.read().await.clone())
}
