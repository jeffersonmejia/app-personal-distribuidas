use std::{
    collections::HashMap,
    net::IpAddr,
    sync::{Arc, Mutex, OnceLock},
    time::{Duration, Instant},
};

use axum::{
    Json, Router,
    body::Body,
    extract::{Query, Request, State},
    http::{HeaderMap, Method, StatusCode, header},
    middleware::{self, Next},
    response::{IntoResponse, Response},
    routing::get,
};
use chrono::{DateTime, SecondsFormat, Utc};
use deadpool_postgres::{Pool, tokio_postgres::Row};
use serde::{Deserialize, Serialize};
use uuid::Uuid;

use crate::features::auth::presentation::{AccessTokenVerifier, AuthHttpState, require_admin};

const DEFAULT_AUDIT_LIMIT: i64 = 200;
const MAX_AUDIT_LIMIT: i64 = 500;
const IP_CACHE_TTL: Duration = Duration::from_secs(900);

#[derive(Clone)]
struct AuditHttpState {
    pool: Pool,
}

#[derive(Clone)]
pub struct AuditMiddlewareState {
    pool: Pool,
    verifier: Arc<dyn AccessTokenVerifier>,
}

impl AuditMiddlewareState {
    pub fn new(pool: Pool, verifier: Arc<dyn AccessTokenVerifier>) -> Self {
        Self { pool, verifier }
    }
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct AuditLogItem {
    id: Uuid,
    actor_id: Option<Uuid>,
    actor_name: Option<String>,
    actor_username: String,
    actor_role: String,
    action: String,
    resource: String,
    details: Option<String>,
    client_ip: Option<String>,
    location_label: Option<String>,
    created_at: String,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
struct AuditListResponse {
    items: Vec<AuditLogItem>,
    actors: Vec<String>,
    actions: Vec<String>,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
struct AuditError {
    code: &'static str,
    message: &'static str,
}

#[derive(Deserialize)]
struct AuditQueryParams {
    q: Option<String>,
    actor: Option<String>,
    role: Option<String>,
    module: Option<String>,
    action: Option<String>,
    from: Option<String>,
    to: Option<String>,
    limit: Option<i64>,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct LoginAuditPayload {
    user_id: Option<Uuid>,
    username: Option<String>,
    role: Option<String>,
}

#[derive(Clone, Debug, Default)]
struct ResolvedAuditNetwork {
    public_ip: Option<String>,
    location_label: Option<String>,
}

#[derive(Deserialize)]
struct IpWhoAuditResponse {
    success: Option<bool>,
    ip: Option<String>,
    city: Option<String>,
    region: Option<String>,
    country: Option<String>,
}

pub fn router(pool: Pool, auth_state: AuthHttpState) -> Router {
    Router::new()
        .route("/api/v1/audit", get(list_audit_logs))
        .route_layer(middleware::from_fn_with_state(auth_state, require_admin))
        .with_state(AuditHttpState { pool })
}

fn truncate_chars(value: &str, max: usize) -> String {
    value.trim().chars().take(max).collect()
}

fn trust_proxy_enabled() -> bool {
    std::env::var("HEALOPS_TRUST_PROXY")
        .ok()
        .map(|v| {
            let norm = v.trim().to_ascii_lowercase();
            !matches!(norm.as_str(), "0" | "false" | "no" | "off")
        })
        .unwrap_or(true)
}

fn parse_forwarded_ip_token(raw: &str) -> Option<String> {
    let mut token = raw.trim().trim_matches('"').trim();
    if token.is_empty() || token.eq_ignore_ascii_case("unknown") {
        return None;
    }
    if let Some(rest) = token.strip_prefix('[') {
        if let Some((ipv6, _)) = rest.split_once(']') {
            token = ipv6;
        }
    } else if token.matches(':').count() == 1
        && let Some((ipv4, port)) = token.split_once(':')
        && port.chars().all(|c| c.is_ascii_digit())
    {
        token = ipv4;
    }
    token
        .parse::<IpAddr>()
        .ok()
        .map(|ip| truncate_chars(&ip.to_string(), 64))
}

pub fn extract_client_ip(headers: &HeaderMap) -> Option<String> {
    if !trust_proxy_enabled() {
        return None;
    }
    if let Some(forwarded) = headers
        .get("x-forwarded-for")
        .and_then(|value| value.to_str().ok())
    {
        for part in forwarded.split(',') {
            if let Some(valid_ip) = parse_forwarded_ip_token(part) {
                return Some(valid_ip);
            }
        }
    }
    if let Some(real_ip) = headers
        .get("x-real-ip")
        .and_then(|value| value.to_str().ok())
        && let Some(valid_ip) = parse_forwarded_ip_token(real_ip)
    {
        return Some(valid_ip);
    }
    if let Some(forwarded) = headers
        .get(header::FORWARDED)
        .and_then(|value| value.to_str().ok())
    {
        for entry in forwarded.split(',') {
            for param in entry.split(';') {
                if let Some(val) = param
                    .trim()
                    .strip_prefix("for=")
                    .or_else(|| param.trim().strip_prefix("FOR="))
                    && let Some(valid_ip) = parse_forwarded_ip_token(val)
                {
                    return Some(valid_ip);
                }
            }
        }
    }
    None
}

fn is_local_or_private_ip(raw: &str) -> bool {
    let trimmed = raw.trim();
    if trimmed.is_empty() || trimmed.eq_ignore_ascii_case("localhost") {
        return true;
    }
    match trimmed.parse::<IpAddr>() {
        Ok(IpAddr::V4(v4)) => {
            v4.is_loopback() || v4.is_private() || v4.is_link_local() || v4.is_unspecified()
        }
        Ok(IpAddr::V6(v6)) => {
            v6.is_loopback()
                || v6.is_unspecified()
                || v6.is_unique_local()
                || v6.is_unicast_link_local()
        }
        Err(_) => true,
    }
}

fn network_cache() -> &'static Mutex<HashMap<String, (Instant, ResolvedAuditNetwork)>> {
    static CACHE: OnceLock<Mutex<HashMap<String, (Instant, ResolvedAuditNetwork)>>> =
        OnceLock::new();
    CACHE.get_or_init(|| Mutex::new(HashMap::new()))
}

fn lookup_cached_network(cache_key: &str) -> Option<ResolvedAuditNetwork> {
    let guard = network_cache().lock().ok()?;
    let (ts, cached) = guard.get(cache_key)?;
    if ts.elapsed() < IP_CACHE_TTL {
        Some(cached.clone())
    } else {
        None
    }
}

async fn fetch_and_cache_network(raw_ip: Option<String>) -> ResolvedAuditNetwork {
    let raw_trimmed = raw_ip
        .as_deref()
        .map(str::trim)
        .filter(|value| !value.is_empty());
    let is_local = raw_trimmed.is_none_or(is_local_or_private_ip);
    let cache_key = if is_local {
        "__self__".to_owned()
    } else {
        raw_trimmed.unwrap_or("__self__").to_owned()
    };

    if let Some(cached) = lookup_cached_network(&cache_key) {
        return cached;
    }

    let url = if is_local {
        "https://ipwho.is/?lang=es".to_owned()
    } else {
        format!("https://ipwho.is/{}?lang=es", cache_key)
    };

    let fallback = ResolvedAuditNetwork {
        public_ip: raw_trimmed.map(|s| truncate_chars(s, 64)),
        location_label: None,
    };

    let client = match reqwest::Client::builder()
        .timeout(Duration::from_secs(3))
        .build()
    {
        Ok(client) => client,
        Err(_) => return fallback,
    };

    let resolved = match client.get(&url).send().await {
        Ok(resp) if resp.status().is_success() => match resp.json::<IpWhoAuditResponse>().await {
            Ok(data) if data.success != Some(false) => {
                let public_ip = data
                    .ip
                    .as_deref()
                    .map(str::trim)
                    .filter(|s| !s.is_empty())
                    .map(|s| truncate_chars(s, 64))
                    .or_else(|| raw_trimmed.map(|s| truncate_chars(s, 64)));
                let city = data
                    .city
                    .as_deref()
                    .map(str::trim)
                    .filter(|s| !s.is_empty());
                let region = data
                    .region
                    .as_deref()
                    .map(str::trim)
                    .filter(|s| !s.is_empty());
                let country = data
                    .country
                    .as_deref()
                    .map(str::trim)
                    .filter(|s| !s.is_empty());
                let location_label = match (city.or(region), country) {
                    (Some(place), Some(c)) if !place.eq_ignore_ascii_case(c) => {
                        Some(truncate_chars(&format!("{place}, {c}"), 240))
                    }
                    (Some(place), _) => Some(truncate_chars(place, 240)),
                    (None, Some(c)) => Some(truncate_chars(c, 240)),
                    (None, None) => None,
                };
                ResolvedAuditNetwork {
                    public_ip,
                    location_label,
                }
            }
            _ => fallback,
        },
        _ => fallback,
    };

    if let Ok(mut guard) = network_cache().lock() {
        guard.insert(cache_key, (Instant::now(), resolved.clone()));
    }
    resolved
}

#[allow(clippy::too_many_arguments)]
pub async fn record_audit_event(
    pool: &Pool,
    actor_id: Option<Uuid>,
    actor_username: &str,
    actor_role: &str,
    action: &str,
    resource: &str,
    details: Option<&str>,
    client_ip: Option<&str>,
    location_label: Option<&str>,
) {
    let client = match pool.get().await {
        Ok(client) => client,
        Err(error) => {
            tracing::warn!(error = %error, action, "Audit log skipped: database pool unavailable");
            return;
        }
    };

    let id = Uuid::new_v4();
    let actor_username = truncate_chars(actor_username, 120);
    let actor_role = truncate_chars(actor_role, 32);
    let action = truncate_chars(action, 80);
    let resource = truncate_chars(resource, 180);
    let details = details
        .map(str::trim)
        .filter(|value| !value.is_empty())
        .map(|value| truncate_chars(value, 2_000));

    let raw_ip = client_ip
        .map(|value| truncate_chars(value, 64))
        .filter(|value| !value.is_empty());
    let mut effective_ip = raw_ip.clone();
    let mut effective_location = location_label
        .map(|value| truncate_chars(value, 240))
        .filter(|value| !value.is_empty());

    let needs_network_enrichment =
        effective_ip.as_deref().is_none_or(is_local_or_private_ip) || effective_location.is_none();
    let mut spawn_enrichment = false;

    if needs_network_enrichment {
        let is_local = raw_ip.as_deref().is_none_or(is_local_or_private_ip);
        let cache_key = if is_local {
            "__self__"
        } else {
            raw_ip.as_deref().unwrap_or("__self__")
        };
        if let Some(cached) = lookup_cached_network(cache_key) {
            if effective_ip.as_deref().is_none_or(is_local_or_private_ip) {
                effective_ip = cached.public_ip.or(effective_ip);
            }
            if effective_location.is_none() {
                effective_location = cached.location_label;
            }
        } else {
            spawn_enrichment = true;
        }
    }

    if let Err(error) = client
        .execute(
            "INSERT INTO aiops.audit_logs (
                id, actor_id, actor_username, actor_role, action, resource,
                details, client_ip, location_label
            ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9)",
            &[
                &id,
                &actor_id,
                &actor_username,
                &actor_role,
                &action,
                &resource,
                &details,
                &effective_ip,
                &effective_location,
            ],
        )
        .await
    {
        tracing::warn!(error = %error, action, "Failed to insert audit log event");
    } else {
        let summary = serde_json::json!({
            "service": "healops-server",
            "level": "info",
            "event": "audit",
            "actor": actor_username,
            "role": actor_role,
            "action": action,
            "resource": resource,
            "details": details,
        })
        .to_string();
        super::logs::push_log_event("healops-server", "info", "audit", summary);

        if spawn_enrichment {
            let pool_clone = pool.clone();
            let raw_ip_clone = raw_ip.clone();
            let has_explicit_location = effective_location.is_some();
            tokio::spawn(async move {
                let resolved = fetch_and_cache_network(raw_ip_clone).await;
                if resolved.public_ip.is_none() && resolved.location_label.is_none() {
                    return;
                }
                let next_location = if has_explicit_location {
                    None
                } else {
                    resolved.location_label
                };
                if let Ok(db) = pool_clone.get().await {
                    let _ = db
                        .execute(
                            "UPDATE aiops.audit_logs
                             SET client_ip = COALESCE($1, client_ip),
                                 location_label = COALESCE($2, location_label)
                             WHERE id = $3",
                            &[&resolved.public_ip, &next_location, &id],
                        )
                        .await;
                }
            });
        }
    }
}

fn classify_audited_route(method: &Method, path: &str) -> Option<&'static str> {
    match (method, path) {
        (&Method::POST, "/api/v1/auth/login") => Some("AUTH_LOGIN"),
        (&Method::POST, "/api/v1/auth/logout") => Some("AUTH_LOGOUT"),
        (&Method::PUT, "/api/v1/auth/profile") => Some("AUTH_PROFILE_UPDATED"),
        (&Method::PUT, "/api/v1/auth/profile/avatar") => Some("AUTH_AVATAR_UPDATED"),
        (&Method::DELETE, "/api/v1/auth/profile/avatar") => Some("AUTH_AVATAR_DELETED"),
        (&Method::DELETE, p) if p.starts_with("/api/v1/auth/sessions/") => {
            Some("AUTH_SESSION_REVOKED")
        }
        (&Method::POST, "/api/v1/auth/users") => Some("USER_CREATED"),
        (&Method::PATCH, p) if p.starts_with("/api/v1/auth/users/") && p.ends_with("/role") => {
            Some("USER_ROLE_UPDATED")
        }
        (&Method::PATCH, p) if p.starts_with("/api/v1/auth/users/") && p.ends_with("/active") => {
            Some("USER_STATUS_UPDATED")
        }
        (&Method::DELETE, p) if p.starts_with("/api/v1/auth/users/") => Some("USER_DEACTIVATED"),
        (&Method::POST, "/api/v1/applications") => Some("APPLICATION_CREATED"),
        (&Method::PUT | &Method::PATCH, p)
            if p.starts_with("/api/v1/applications/") && p.ends_with("/accent-color") =>
        {
            Some("APPLICATION_ACCENT_UPDATED")
        }
        (&Method::PUT | &Method::PATCH, p)
            if p.starts_with("/api/v1/applications/") && p.ends_with("/refresh-interval") =>
        {
            Some("APPLICATION_INTERVAL_UPDATED")
        }
        (&Method::PUT | &Method::PATCH, p)
            if p.starts_with("/api/v1/applications/") && p.contains("/secrets") =>
        {
            Some("APPLICATION_SECRET_UPDATED")
        }
        (&Method::DELETE, p)
            if p.starts_with("/api/v1/applications/") && p.contains("/secrets") =>
        {
            Some("APPLICATION_SECRET_DELETED")
        }
        (&Method::PUT | &Method::PATCH, p) if p.starts_with("/api/v1/applications/") => {
            Some("APPLICATION_UPDATED")
        }
        (&Method::DELETE, p) if p.starts_with("/api/v1/applications/") => {
            Some("APPLICATION_DELETED")
        }
        (&Method::POST, "/api/v1/rules") => Some("RULE_CREATED"),
        (&Method::POST, "/api/v1/rules/fire-test") => Some("RULE_FIRE_TEST_EXECUTED"),
        (&Method::PUT | &Method::PATCH, p) if p.starts_with("/api/v1/rules/") => {
            Some("RULE_UPDATED")
        }
        (&Method::DELETE, p) if p.starts_with("/api/v1/rules/") => Some("RULE_DELETED"),
        (&Method::POST, p) if p.starts_with("/api/v1/services/") && p.ends_with("/actions") => {
            Some("SERVICE_ACTION_EXECUTED")
        }
        (&Method::POST, p) if p.starts_with("/api/v1/services/") && p.ends_with("/probe") => {
            Some("SERVICE_PROBED")
        }
        (&Method::POST, p)
            if p.starts_with("/api/v1/container-recovery/")
                || p.starts_with("/api/v1/recovery/") =>
        {
            Some("RECOVERY_ACTION_EXECUTED")
        }
        _ => None,
    }
}

fn build_structured_details(
    method: &Method,
    path: &str,
    status: StatusCode,
    user_agent: Option<&str>,
    summary: Option<&str>,
) -> String {
    let mut payload = serde_json::Map::new();
    payload.insert(
        "method".to_owned(),
        serde_json::Value::String(method.as_str().to_owned()),
    );
    payload.insert(
        "path".to_owned(),
        serde_json::Value::String(path.to_owned()),
    );
    payload.insert(
        "status".to_owned(),
        serde_json::Value::Number(serde_json::Number::from(status.as_u16())),
    );
    if let Some(ua) = user_agent.map(str::trim).filter(|value| !value.is_empty()) {
        payload.insert(
            "userAgent".to_owned(),
            serde_json::Value::String(truncate_chars(ua, 320)),
        );
    }
    if let Some(text) = summary.map(str::trim).filter(|value| !value.is_empty()) {
        payload.insert(
            "summary".to_owned(),
            serde_json::Value::String(truncate_chars(text, 240)),
        );
    }
    serde_json::Value::Object(payload).to_string()
}

fn percent_decode_utf8(input: &str) -> String {
    let bytes = input.as_bytes();
    let mut out = Vec::with_capacity(bytes.len());
    let mut i = 0;
    while i < bytes.len() {
        if bytes[i] == b'%'
            && i + 2 < bytes.len()
            && let (Some(hi), Some(lo)) = (
                (bytes[i + 1] as char).to_digit(16),
                (bytes[i + 2] as char).to_digit(16),
            )
        {
            out.push(((hi << 4) | lo) as u8);
            i += 3;
            continue;
        }
        out.push(bytes[i]);
        i += 1;
    }
    String::from_utf8(out).unwrap_or_else(|_| input.to_owned())
}

fn extract_client_location(headers: &HeaderMap) -> Option<String> {
    let raw = headers
        .get("x-healops-location")
        .and_then(|value| value.to_str().ok())?;
    let decoded = percent_decode_utf8(raw);
    let trimmed = decoded.trim();
    if trimmed.is_empty() {
        None
    } else {
        Some(truncate_chars(trimmed, 240))
    }
}

pub async fn audit_middleware(
    State(state): State<AuditMiddlewareState>,
    request: Request,
    next: Next,
) -> Response {
    let method = request.method().clone();
    let path = request.uri().path().to_owned();
    let Some(action) = classify_audited_route(&method, &path) else {
        return next.run(request).await;
    };

    let client_ip = extract_client_ip(request.headers());
    let client_location = extract_client_location(request.headers());
    let user_agent = request
        .headers()
        .get(header::USER_AGENT)
        .and_then(|value| value.to_str().ok())
        .map(str::to_owned);
    let actor = request
        .headers()
        .get(header::AUTHORIZATION)
        .and_then(|value| value.to_str().ok())
        .and_then(|value| value.strip_prefix("Bearer "))
        .and_then(|token| state.verifier.verify(token).ok());

    let response = next.run(request).await;
    let status = response.status();
    if !status.is_success() {
        return response;
    }

    if action == "AUTH_LOGIN" {
        let (parts, body) = response.into_parts();
        let bytes = axum::body::to_bytes(body, 64 * 1024)
            .await
            .unwrap_or_default();
        if let Ok(parsed) = serde_json::from_slice::<LoginAuditPayload>(&bytes) {
            let username = parsed.username.as_deref().unwrap_or("unknown");
            let role = parsed.role.as_deref().unwrap_or("UNKNOWN");
            let details = build_structured_details(
                &method,
                &path,
                status,
                user_agent.as_deref(),
                Some("Inicio de sesión exitoso"),
            );
            record_audit_event(
                &state.pool,
                parsed.user_id,
                username,
                role,
                action,
                &path,
                Some(&details),
                client_ip.as_deref(),
                client_location.as_deref(),
            )
            .await;
        }
        return Response::from_parts(parts, Body::from(bytes));
    }

    let (actor_id, actor_username, actor_role) = match actor {
        Some(user) => (Some(user.id), user.username, user.role.as_str().to_owned()),
        None => (None, "system".to_owned(), "SYSTEM".to_owned()),
    };

    let details = build_structured_details(&method, &path, status, user_agent.as_deref(), None);

    record_audit_event(
        &state.pool,
        actor_id,
        &actor_username,
        &actor_role,
        action,
        &path,
        Some(&details),
        client_ip.as_deref(),
        client_location.as_deref(),
    )
    .await;

    response
}

fn row_to_audit_item(row: &Row) -> AuditLogItem {
    let created_at: DateTime<Utc> = row.get("created_at");
    AuditLogItem {
        id: row.get("id"),
        actor_id: row.get("actor_id"),
        actor_name: row.get("actor_name"),
        actor_username: row.get("actor_username"),
        actor_role: row.get("actor_role"),
        action: row.get("action"),
        resource: row.get("resource"),
        details: row.get("details"),
        client_ip: row.get("client_ip"),
        location_label: row.get("location_label"),
        created_at: created_at.to_rfc3339_opts(SecondsFormat::Secs, true),
    }
}

fn parse_rfc3339_param(raw: Option<&str>) -> Option<DateTime<Utc>> {
    raw.map(str::trim)
        .filter(|value| !value.is_empty())
        .and_then(|value| DateTime::parse_from_rfc3339(value).ok())
        .map(|dt| dt.with_timezone(&Utc))
}

fn normalize_filter_upper(raw: Option<&str>) -> Option<String> {
    raw.map(str::trim)
        .filter(|value| !value.is_empty() && !value.eq_ignore_ascii_case("ALL"))
        .map(|value| value.to_ascii_uppercase())
}

async fn list_audit_logs(
    State(state): State<AuditHttpState>,
    Query(query): Query<AuditQueryParams>,
) -> Response {
    let client = match state.pool.get().await {
        Ok(client) => client,
        Err(error) => {
            tracing::warn!(error = %error, "Database pool unavailable while listing audit logs");
            return (
                StatusCode::SERVICE_UNAVAILABLE,
                Json(AuditError {
                    code: "DATABASE_UNAVAILABLE",
                    message: "Base de datos no disponible en este momento.",
                }),
            )
                .into_response();
        }
    };

    let search = query
        .q
        .as_deref()
        .map(str::trim)
        .filter(|value| !value.is_empty())
        .map(|value| format!("%{value}%"));
    let actor = query
        .actor
        .as_deref()
        .map(str::trim)
        .filter(|value| !value.is_empty() && !value.eq_ignore_ascii_case("ALL"))
        .map(str::to_owned);
    let role = normalize_filter_upper(query.role.as_deref());
    let module = normalize_filter_upper(query.module.as_deref());
    let action = query
        .action
        .as_deref()
        .map(str::trim)
        .filter(|value| !value.is_empty() && !value.eq_ignore_ascii_case("ALL"))
        .map(str::to_owned);
    let from_ts = parse_rfc3339_param(query.from.as_deref());
    let to_ts = parse_rfc3339_param(query.to.as_deref());
    let limit = query
        .limit
        .unwrap_or(DEFAULT_AUDIT_LIMIT)
        .clamp(1, MAX_AUDIT_LIMIT);

    let rows = match client
        .query(
            "SELECT a.id,
                    a.actor_id,
                    COALESCE(
                        NULLIF(TRIM(CONCAT(COALESCE(u.first_names, ''), ' ', COALESCE(u.last_names, ''))), ''),
                        a.actor_username
                    ) AS actor_name,
                    a.actor_username,
                    a.actor_role,
                    a.action,
                    a.resource,
                    a.details,
                    a.client_ip,
                    a.location_label,
                    a.created_at
             FROM aiops.audit_logs a
             LEFT JOIN aiops.aiops_users u ON u.id = a.actor_id
             WHERE ($1::TEXT IS NULL OR a.actor_username = $1)
               AND ($2::TEXT IS NULL OR UPPER(a.actor_role) = $2)
               AND (
                   $3::TEXT IS NULL
                   OR ($3 = 'AUTH' AND a.action LIKE 'AUTH_%')
                   OR ($3 = 'APPLICATIONS' AND a.action LIKE 'APPLICATION_%')
                   OR ($3 = 'RULES' AND a.action LIKE 'RULE_%')
                   OR ($3 = 'USERS' AND a.action LIKE 'USER_%')
                   OR ($3 = 'FEEDBACK' AND a.action LIKE 'FEEDBACK_%')
                   OR ($3 = 'SERVICES' AND (a.action LIKE 'SERVICE_%' OR a.action LIKE 'RECOVERY_%'))
               )
               AND ($4::TEXT IS NULL OR a.action = $4)
               AND ($5::TIMESTAMPTZ IS NULL OR a.created_at >= $5)
               AND ($6::TIMESTAMPTZ IS NULL OR a.created_at <= $6)
               AND (
                   $7::TEXT IS NULL
                   OR a.actor_username ILIKE $7
                   OR COALESCE(u.first_names, '') ILIKE $7
                   OR COALESCE(u.last_names, '') ILIKE $7
                   OR a.action ILIKE $7
                   OR a.resource ILIKE $7
                   OR COALESCE(a.details, '') ILIKE $7
                   OR COALESCE(a.client_ip, '') ILIKE $7
                   OR COALESCE(a.location_label, '') ILIKE $7
               )
             ORDER BY a.created_at DESC
             LIMIT $8",
            &[
                &actor,
                &role,
                &module,
                &action,
                &from_ts,
                &to_ts,
                &search,
                &limit,
            ],
        )
        .await
    {
        Ok(rows) => rows,
        Err(error) => {
            tracing::warn!(error = %error, "Failed to query aiops.audit_logs");
            return (
                StatusCode::INTERNAL_SERVER_ERROR,
                Json(AuditError {
                    code: "AUDIT_LIST_FAILED",
                    message: "No se pudo consultar el registro de auditoría.",
                }),
            )
                .into_response();
        }
    };

    let actors = client
        .query(
            "SELECT DISTINCT actor_username FROM aiops.audit_logs ORDER BY actor_username ASC",
            &[],
        )
        .await
        .map(|rows| {
            rows.into_iter()
                .map(|row| row.get::<_, String>(0))
                .collect()
        })
        .unwrap_or_default();

    let actions = client
        .query(
            "SELECT DISTINCT action FROM aiops.audit_logs ORDER BY action ASC",
            &[],
        )
        .await
        .map(|rows| {
            rows.into_iter()
                .map(|row| row.get::<_, String>(0))
                .collect()
        })
        .unwrap_or_default();

    let mut items: Vec<AuditLogItem> = rows.iter().map(row_to_audit_item).collect();
    let missing_ids: Vec<Uuid> = items
        .iter()
        .filter(|item| item.client_ip.is_none() || item.location_label.is_none())
        .map(|item| item.id)
        .collect();
    if !missing_ids.is_empty() {
        let resolved = fetch_and_cache_network(None).await;
        if resolved.public_ip.is_some() || resolved.location_label.is_some() {
            for item in &mut items {
                if item.client_ip.is_none() {
                    item.client_ip = resolved.public_ip.clone();
                }
                if item.location_label.is_none() {
                    item.location_label = resolved.location_label.clone();
                }
            }
            let pool_clone = state.pool.clone();
            let backfill_ip = resolved.public_ip;
            let backfill_loc = resolved.location_label;
            tokio::spawn(async move {
                if let Ok(db) = pool_clone.get().await {
                    let _ = db
                        .execute(
                            "UPDATE aiops.audit_logs
                             SET client_ip = COALESCE(NULLIF(client_ip, ''), $1),
                                 location_label = COALESCE(NULLIF(location_label, ''), $2)
                             WHERE id = ANY($3)",
                            &[&backfill_ip, &backfill_loc, &missing_ids],
                        )
                        .await;
                }
            });
        }
    }
    (
        StatusCode::OK,
        Json(AuditListResponse {
            items,
            actors,
            actions,
        }),
    )
        .into_response()
}
