use std::{
    collections::HashMap,
    env,
    sync::OnceLock,
    time::{Duration, SystemTime, UNIX_EPOCH},
};

use axum::{
    Json, Router,
    extract::{Path, Query, State},
    http::StatusCode,
    middleware,
    response::{IntoResponse, Response},
    routing::get,
};
use chrono::{DateTime, SecondsFormat, Utc};
use serde::{Deserialize, Serialize};
use serde_json::json;

use crate::features::auth::presentation::{AuthHttpState, require_authenticated};

const DEFAULT_LOKI_URL: &str = "http://127.0.0.1:3100";
const DEFAULT_LIMIT: u32 = 150;
const MAX_LIMIT: u32 = 500;
const LOKI_TIMEOUT_SECS: u64 = 5;
const OBSERVABILITY_HEARTBEAT_SECS: u64 = 60;

static SHARED_LOGS_STATE: OnceLock<LogsState> = OnceLock::new();
static LOKI_INGESTOR_STARTED: OnceLock<()> = OnceLock::new();

#[derive(Clone)]
struct LogsState {
    base_url: String,
    client: reqwest::Client,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
struct LabelsResponse {
    connected: bool,
    labels: Vec<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    error: Option<String>,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
struct LabelValuesResponse {
    connected: bool,
    values: Vec<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    error: Option<String>,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
struct LogEntry {
    id: String,
    timestamp: String,
    level: String,
    service: String,
    message: String,
    labels: HashMap<String, String>,
    structured_json: Option<serde_json::Value>,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
struct LogsQueryResponse {
    connected: bool,
    query: String,
    entries: Vec<LogEntry>,
    #[serde(skip_serializing_if = "Option::is_none")]
    error: Option<String>,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
struct LogsError {
    code: &'static str,
    message: &'static str,
}

#[derive(Deserialize)]
struct LogsQueryParams {
    q: Option<String>,
    service: Option<String>,
    level: Option<String>,
    range: Option<String>,
    limit: Option<u32>,
    logql: Option<String>,
}

#[derive(Deserialize)]
struct LokiStringsEnvelope {
    #[serde(default)]
    data: Vec<String>,
}

#[derive(Deserialize)]
struct LokiQueryRangeEnvelope {
    data: Option<LokiQueryRangeData>,
}

#[derive(Deserialize)]
struct LokiQueryRangeData {
    #[serde(default)]
    result: Vec<LokiStreamResult>,
}

#[derive(Deserialize)]
struct LokiStreamResult {
    #[serde(default)]
    stream: HashMap<String, String>,
    #[serde(default)]
    values: Vec<(String, String)>,
}

#[derive(Serialize)]
struct LokiPushPayload {
    streams: Vec<LokiPushStream>,
}

#[derive(Serialize)]
struct LokiPushStream {
    stream: HashMap<String, String>,
    values: Vec<[String; 2]>,
}

struct PendingLogRecord {
    service: String,
    level: String,
    source: String,
    message: String,
}

fn resolve_loki_base_url() -> String {
    env::var("HEALOPS_LOKI_URL")
        .ok()
        .map(|value| value.trim().trim_end_matches('/').to_owned())
        .filter(|value| !value.is_empty())
        .unwrap_or_else(|| DEFAULT_LOKI_URL.to_owned())
}

fn now_nanos_string(offset_ns: u128) -> String {
    let base = SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .unwrap_or_default()
        .as_nanos();
    (base + offset_ns).to_string()
}

async fn push_batch_to_loki(state: &LogsState, records: Vec<PendingLogRecord>) -> bool {
    if records.is_empty() {
        return true;
    }

    let streams = records
        .into_iter()
        .enumerate()
        .map(|(idx, record)| {
            let mut labels = HashMap::with_capacity(4);
            labels.insert("job".to_owned(), "healops".to_owned());
            labels.insert("service".to_owned(), record.service);
            labels.insert("level".to_owned(), record.level);
            labels.insert("source".to_owned(), record.source);
            LokiPushStream {
                stream: labels,
                values: vec![[now_nanos_string(idx as u128), record.message]],
            }
        })
        .collect();

    let url = format!("{}/loki/api/v1/push", state.base_url);
    match state
        .client
        .post(&url)
        .json(&LokiPushPayload { streams })
        .send()
        .await
    {
        Ok(resp) if resp.status().is_success() => true,
        Ok(resp) => {
            tracing::debug!(status = %resp.status(), "Loki push returned non-success");
            false
        }
        Err(error) => {
            tracing::debug!(error = %error, "Loki push skipped because Loki is unreachable");
            false
        }
    }
}

pub fn push_log_event(
    service: impl Into<String>,
    level: impl Into<String>,
    source: impl Into<String>,
    message: impl Into<String>,
) {
    let Some(state) = SHARED_LOGS_STATE.get().cloned() else {
        return;
    };
    let record = PendingLogRecord {
        service: service.into(),
        level: level.into(),
        source: source.into(),
        message: message.into(),
    };
    tokio::spawn(async move {
        let _ = push_batch_to_loki(&state, vec![record]).await;
    });
}

fn read_port_env(name: &str, default: u16) -> u16 {
    env::var(name)
        .ok()
        .and_then(|value| value.trim().parse::<u16>().ok())
        .filter(|port| *port > 0)
        .unwrap_or(default)
}

async fn collect_service_probe_records(
    probe_client: &reqwest::Client,
    startup: bool,
) -> Vec<PendingLogRecord> {
    let auth_port = read_port_env("LAB_AUTH_QUARKUS_SERVER_PORT", 18084);
    let products_port = read_port_env("LAB_PRODUCTS_SERVER_PORT", 18082);
    let orders_port = read_port_env("LAB_ORDERS_SERVER_PORT", 18083);

    let mut records = Vec::with_capacity(4);
    records.push(PendingLogRecord {
        service: "healops-server".to_owned(),
        level: "info".to_owned(),
        source: if startup { "startup" } else { "observability" }.to_owned(),
        message: json!({
            "service": "healops-server",
            "level": "info",
            "event": if startup { "server_ready" } else { "observability_heartbeat" },
            "message": if startup {
                "HealOps API iniciado y conectado al pipeline de logs de Loki"
            } else {
                "Ciclo de observabilidad completado en HealOps"
            }
        })
        .to_string(),
    });

    let targets = [
        (
            "auth",
            format!("http://127.0.0.1:{auth_port}/actuator/health/readiness"),
        ),
        (
            "products",
            format!("http://127.0.0.1:{products_port}/actuator/health/readiness"),
        ),
        (
            "orders",
            format!("http://127.0.0.1:{orders_port}/actuator/health/readiness"),
        ),
    ];

    for (service, health_url) in targets {
        let started = std::time::Instant::now();
        let (level, status_label, msg) = match probe_client.get(&health_url).send().await {
            Ok(resp) if resp.status().is_success() => {
                let elapsed_ms = started.elapsed().as_millis();
                (
                    "info",
                    "healthy",
                    format!("Servicio {service} respondió saludable en {elapsed_ms} ms"),
                )
            }
            Ok(resp) => {
                let code = resp.status().as_u16();
                (
                    "warn",
                    "degraded",
                    format!("Servicio {service} respondió HTTP {code} en verificación de salud"),
                )
            }
            Err(_) => (
                "warn",
                "unreachable",
                format!("Servicio {service} no respondió a la verificación de salud local"),
            ),
        };

        records.push(PendingLogRecord {
            service: service.to_owned(),
            level: level.to_owned(),
            source: "observability".to_owned(),
            message: json!({
                "service": service,
                "level": level,
                "status": status_label,
                "event": if startup { "initial_probe" } else { "health_probe" },
                "message": msg
            })
            .to_string(),
        });
    }

    records
}

fn spawn_loki_observability_pusher(state: LogsState) {
    if LOKI_INGESTOR_STARTED.set(()).is_err() {
        return;
    }

    tokio::spawn(async move {
        let probe_client = reqwest::Client::builder()
            .timeout(Duration::from_secs(2))
            .build()
            .unwrap_or_else(|_| reqwest::Client::new());

        // Initial startup push with brief retries in case Loki is finishing ring warmup.
        let initial_records = collect_service_probe_records(&probe_client, true).await;
        for attempt in 0..5 {
            let batch: Vec<PendingLogRecord> = initial_records
                .iter()
                .map(|item| PendingLogRecord {
                    service: item.service.clone(),
                    level: item.level.clone(),
                    source: item.source.clone(),
                    message: item.message.clone(),
                })
                .collect();
            if push_batch_to_loki(&state, batch).await {
                break;
            }
            tokio::time::sleep(Duration::from_secs(2 + attempt)).await;
        }

        let mut interval = tokio::time::interval(Duration::from_secs(OBSERVABILITY_HEARTBEAT_SECS));
        interval.tick().await;
        loop {
            interval.tick().await;
            let records = collect_service_probe_records(&probe_client, false).await;
            let _ = push_batch_to_loki(&state, records).await;
        }
    });
}

pub fn router(auth_state: AuthHttpState) -> Router {
    let base_url = resolve_loki_base_url();

    let client = reqwest::Client::builder()
        .timeout(Duration::from_secs(LOKI_TIMEOUT_SECS))
        .build()
        .unwrap_or_else(|_| reqwest::Client::new());

    let state = LogsState { base_url, client };
    let _ = SHARED_LOGS_STATE.set(state.clone());
    spawn_loki_observability_pusher(state.clone());

    Router::new()
        .route("/api/v1/logs/labels", get(list_labels))
        .route("/api/v1/logs/labels/{name}/values", get(list_label_values))
        .route("/api/v1/logs/query", get(query_logs))
        .route_layer(middleware::from_fn_with_state(
            auth_state,
            require_authenticated,
        ))
        .with_state(state)
}

fn loki_unavailable_message(base_url: &str) -> String {
    format!("Loki no está disponible en {base_url}")
}

fn is_valid_label_name(name: &str) -> bool {
    !name.is_empty()
        && name.len() <= 128
        && name
            .bytes()
            .all(|byte| byte.is_ascii_alphanumeric() || byte == b'_')
}

fn escape_logql_double_quoted(value: &str) -> String {
    let mut escaped = String::with_capacity(value.len());
    for ch in value.chars() {
        match ch {
            '\\' => escaped.push_str("\\\\"),
            '"' => escaped.push_str("\\\""),
            '\n' | '\r' | '\t' => escaped.push(' '),
            other => escaped.push(other),
        }
    }
    escaped
}

fn range_to_seconds(range: Option<&str>) -> u64 {
    match range.map(str::trim) {
        Some("15m") => 15 * 60,
        Some("6h") => 6 * 60 * 60,
        Some("24h") => 24 * 60 * 60,
        _ => 60 * 60,
    }
}

fn build_logql(params: &LogsQueryParams) -> String {
    if let Some(raw) = params.logql.as_deref().map(str::trim)
        && !raw.is_empty()
    {
        return raw.to_owned();
    }

    let mut query = match params
        .service
        .as_deref()
        .map(str::trim)
        .filter(|value| !value.is_empty() && !value.eq_ignore_ascii_case("ALL"))
    {
        Some(service) => format!("{{service=\"{}\"}}", escape_logql_double_quoted(service)),
        None => "{job=~\".+\",service!=\"healops-server\"}".to_owned(),
    };

    if let Some(level) = params.level.as_deref().map(str::trim) {
        let level_filter = match level.to_ascii_lowercase().as_str() {
            "error" => Some(" |~ \"(?i)\\\\b(error|err|fatal|critical)\\\\b\""),
            "warn" | "warning" => Some(" |~ \"(?i)\\\\b(warn|warning)\\\\b\""),
            "info" => Some(" |~ \"(?i)\\\\binfo\\\\b\""),
            "debug" => Some(" |~ \"(?i)\\\\b(debug|trace)\\\\b\""),
            _ => None,
        };
        if let Some(filter) = level_filter {
            query.push_str(filter);
        }
    }

    if let Some(search) = params
        .q
        .as_deref()
        .map(str::trim)
        .filter(|value| !value.is_empty())
    {
        query.push_str(" |= \"");
        query.push_str(&escape_logql_double_quoted(search));
        query.push('"');
    }

    query
}

fn normalize_level(raw: &str) -> Option<&'static str> {
    let lower = raw.trim().to_ascii_lowercase();
    if lower.contains("err")
        || lower.contains("fatal")
        || lower.contains("crit")
        || lower.contains("panic")
    {
        Some("error")
    } else if lower.contains("warn") {
        Some("warn")
    } else if lower.contains("debug") || lower.contains("trace") {
        Some("debug")
    } else if lower.contains("info") {
        Some("info")
    } else {
        None
    }
}

fn detect_level(
    stream: &HashMap<String, String>,
    structured: Option<&serde_json::Value>,
    line: &str,
) -> String {
    if let Some(value) = stream
        .get("level")
        .or_else(|| stream.get("severity"))
        .or_else(|| stream.get("lvl"))
        && let Some(normalized) = normalize_level(value)
    {
        return normalized.to_owned();
    }

    if let Some(obj) = structured.and_then(serde_json::Value::as_object) {
        for key in ["level", "severity", "lvl"] {
            if let Some(value) = obj.get(key).and_then(serde_json::Value::as_str)
                && let Some(normalized) = normalize_level(value)
            {
                return normalized.to_owned();
            }
        }
    }

    let upper = line.to_ascii_uppercase();
    if upper.contains("ERROR") || upper.contains("FATAL") || upper.contains("PANIC") {
        "error".to_owned()
    } else if upper.contains("WARN") {
        "warn".to_owned()
    } else if upper.contains("DEBUG") || upper.contains("TRACE") {
        "debug".to_owned()
    } else {
        "info".to_owned()
    }
}

fn detect_service(
    stream: &HashMap<String, String>,
    structured: Option<&serde_json::Value>,
) -> String {
    for key in ["service", "service_name", "app", "container", "job"] {
        if let Some(value) = stream.get(key)
            && !value.trim().is_empty()
        {
            return value.trim().to_owned();
        }
    }

    if let Some(obj) = structured.and_then(serde_json::Value::as_object) {
        for key in ["service", "service_name", "app", "logger"] {
            if let Some(value) = obj.get(key).and_then(serde_json::Value::as_str)
                && !value.trim().is_empty()
            {
                return value.trim().to_owned();
            }
        }
    }

    "unknown".to_owned()
}

fn format_timestamp_ns(ts_ns: &str) -> (i64, String) {
    if let Ok(nanos) = ts_ns.parse::<i64>() {
        let dt = DateTime::<Utc>::from_timestamp_nanos(nanos);
        return (nanos, dt.to_rfc3339_opts(SecondsFormat::Millis, true));
    }
    let now = Utc::now();
    (
        now.timestamp_nanos_opt().unwrap_or_default(),
        now.to_rfc3339_opts(SecondsFormat::Millis, true),
    )
}

async fn list_labels(State(state): State<LogsState>) -> Response {
    let url = format!("{}/loki/api/v1/labels", state.base_url);
    match state.client.get(&url).send().await {
        Ok(resp) if resp.status().is_success() => match resp.json::<LokiStringsEnvelope>().await {
            Ok(envelope) => (
                StatusCode::OK,
                Json(LabelsResponse {
                    connected: true,
                    labels: envelope.data,
                    error: None,
                }),
            )
                .into_response(),
            Err(error) => {
                tracing::warn!(error = %error, "Failed to parse Loki labels response");
                (
                    StatusCode::OK,
                    Json(LabelsResponse {
                        connected: false,
                        labels: Vec::new(),
                        error: Some(loki_unavailable_message(&state.base_url)),
                    }),
                )
                    .into_response()
            }
        },
        Ok(resp) => {
            tracing::warn!(status = %resp.status(), "Loki labels endpoint returned non-success");
            (
                StatusCode::OK,
                Json(LabelsResponse {
                    connected: false,
                    labels: Vec::new(),
                    error: Some(loki_unavailable_message(&state.base_url)),
                }),
            )
                .into_response()
        }
        Err(error) => {
            tracing::debug!(error = %error, "Loki unavailable on labels request");
            (
                StatusCode::OK,
                Json(LabelsResponse {
                    connected: false,
                    labels: Vec::new(),
                    error: Some(loki_unavailable_message(&state.base_url)),
                }),
            )
                .into_response()
        }
    }
}

async fn list_label_values(State(state): State<LogsState>, Path(name): Path<String>) -> Response {
    if !is_valid_label_name(&name) {
        return (
            StatusCode::BAD_REQUEST,
            Json(LogsError {
                code: "INVALID_LABEL_NAME",
                message: "El nombre de etiqueta solo puede contener letras, números y guiones bajos.",
            }),
        )
            .into_response();
    }

    let url = format!("{}/loki/api/v1/label/{name}/values", state.base_url);
    match state.client.get(&url).send().await {
        Ok(resp) if resp.status().is_success() => match resp.json::<LokiStringsEnvelope>().await {
            Ok(envelope) => {
                let values = if name.eq_ignore_ascii_case("service") {
                    envelope
                        .data
                        .into_iter()
                        .filter(|v| {
                            !matches!(
                                v.trim().to_ascii_lowercase().as_str(),
                                "healops-server" | "aiops-app" | "prometheus" | "loki"
                            )
                        })
                        .collect()
                } else {
                    envelope.data
                };
                (
                    StatusCode::OK,
                    Json(LabelValuesResponse {
                        connected: true,
                        values,
                        error: None,
                    }),
                )
                    .into_response()
            }
            Err(error) => {
                tracing::warn!(error = %error, "Failed to parse Loki label values response");
                (
                    StatusCode::OK,
                    Json(LabelValuesResponse {
                        connected: false,
                        values: Vec::new(),
                        error: Some(loki_unavailable_message(&state.base_url)),
                    }),
                )
                    .into_response()
            }
        },
        Ok(resp) => {
            tracing::warn!(status = %resp.status(), "Loki label values endpoint returned non-success");
            (
                StatusCode::OK,
                Json(LabelValuesResponse {
                    connected: false,
                    values: Vec::new(),
                    error: Some(loki_unavailable_message(&state.base_url)),
                }),
            )
                .into_response()
        }
        Err(error) => {
            tracing::debug!(error = %error, "Loki unavailable on label values request");
            (
                StatusCode::OK,
                Json(LabelValuesResponse {
                    connected: false,
                    values: Vec::new(),
                    error: Some(loki_unavailable_message(&state.base_url)),
                }),
            )
                .into_response()
        }
    }
}

async fn query_logs(
    State(state): State<LogsState>,
    Query(params): Query<LogsQueryParams>,
) -> Response {
    let query = build_logql(&params);
    let limit = params.limit.unwrap_or(DEFAULT_LIMIT).clamp(1, MAX_LIMIT);
    let range_secs = range_to_seconds(params.range.as_deref());

    let end_ns = SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .unwrap_or_default()
        .as_nanos();
    let start_ns = end_ns.saturating_sub(u128::from(range_secs) * 1_000_000_000);

    let url = format!("{}/loki/api/v1/query_range", state.base_url);
    let start_str = start_ns.to_string();
    let end_str = end_ns.to_string();
    let limit_str = limit.to_string();
    let request_url = match reqwest::Url::parse_with_params(
        &url,
        &[
            ("query", query.as_str()),
            ("start", start_str.as_str()),
            ("end", end_str.as_str()),
            ("limit", limit_str.as_str()),
            ("direction", "BACKWARD"),
        ],
    ) {
        Ok(parsed) => parsed,
        Err(error) => {
            tracing::warn!(error = %error, "Failed to build Loki query_range URL");
            return (
                StatusCode::OK,
                Json(LogsQueryResponse {
                    connected: false,
                    query,
                    entries: Vec::new(),
                    error: Some(loki_unavailable_message(&state.base_url)),
                }),
            )
                .into_response();
        }
    };

    let response = state.client.get(request_url).send().await;

    match response {
        Ok(resp) if resp.status().is_success() => {
            match resp.json::<LokiQueryRangeEnvelope>().await {
                Ok(envelope) => {
                    let mut keyed_entries: Vec<(i64, LogEntry)> = Vec::new();
                    let streams = envelope.data.map(|data| data.result).unwrap_or_default();

                    for (stream_idx, stream_result) in streams.into_iter().enumerate() {
                        for (entry_idx, (ts_ns, line)) in
                            stream_result.values.into_iter().enumerate()
                        {
                            let (sort_ns, timestamp) = format_timestamp_ns(&ts_ns);
                            let trimmed = line.trim();
                            let structured_json =
                                if trimmed.starts_with('{') && trimmed.ends_with('}') {
                                    serde_json::from_str::<serde_json::Value>(trimmed).ok()
                                } else {
                                    None
                                };
                            let level = detect_level(
                                &stream_result.stream,
                                structured_json.as_ref(),
                                &line,
                            );
                            let service =
                                detect_service(&stream_result.stream, structured_json.as_ref());

                            keyed_entries.push((
                                sort_ns,
                                LogEntry {
                                    id: format!("{ts_ns}-{stream_idx}-{entry_idx}"),
                                    timestamp,
                                    level,
                                    service,
                                    message: line,
                                    labels: stream_result.stream.clone(),
                                    structured_json,
                                },
                            ));
                        }
                    }

                    keyed_entries.sort_by_key(|a| std::cmp::Reverse(a.0));
                    let entries = keyed_entries.into_iter().map(|(_, entry)| entry).collect();

                    (
                        StatusCode::OK,
                        Json(LogsQueryResponse {
                            connected: true,
                            query,
                            entries,
                            error: None,
                        }),
                    )
                        .into_response()
                }
                Err(error) => {
                    tracing::warn!(error = %error, "Failed to parse Loki query_range response");
                    (
                        StatusCode::OK,
                        Json(LogsQueryResponse {
                            connected: false,
                            query,
                            entries: Vec::new(),
                            error: Some(loki_unavailable_message(&state.base_url)),
                        }),
                    )
                        .into_response()
                }
            }
        }
        Ok(resp) => {
            let status = resp.status();
            let detail = resp.text().await.unwrap_or_default();
            tracing::warn!(status = %status, detail = %detail, "Loki query_range failed");
            (
                StatusCode::OK,
                Json(LogsQueryResponse {
                    connected: false,
                    query,
                    entries: Vec::new(),
                    error: Some(if status.is_client_error() && !detail.trim().is_empty() {
                        format!("Error en consulta LogQL: {}", detail.trim())
                    } else {
                        loki_unavailable_message(&state.base_url)
                    }),
                }),
            )
                .into_response()
        }
        Err(error) => {
            tracing::debug!(error = %error, "Loki unavailable on query_range request");
            (
                StatusCode::OK,
                Json(LogsQueryResponse {
                    connected: false,
                    query,
                    entries: Vec::new(),
                    error: Some(loki_unavailable_message(&state.base_url)),
                }),
            )
                .into_response()
        }
    }
}
