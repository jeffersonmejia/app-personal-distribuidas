use std::{
    collections::HashMap,
    net::IpAddr,
    sync::{Mutex, OnceLock},
    time::{Duration, Instant},
};

use axum::http::{HeaderMap, header};
use serde::Deserialize;

#[derive(Clone, Debug, Default)]
pub(super) struct ResolvedNetworkInfo {
    pub(super) public_ip: Option<String>,
    pub(super) isp: Option<String>,
    pub(super) location_label: Option<String>,
}

#[derive(Deserialize)]
struct IpWhoConnection {
    isp: Option<String>,
    org: Option<String>,
}

#[derive(Deserialize)]
struct IpWhoResponse {
    success: Option<bool>,
    ip: Option<String>,
    city: Option<String>,
    region: Option<String>,
    country: Option<String>,
    connection: Option<IpWhoConnection>,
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
    token.parse::<IpAddr>().ok().map(|ip| ip.to_string())
}

pub(super) fn extract_client_ip(headers: &HeaderMap) -> Option<String> {
    if !trust_proxy_enabled() {
        return None;
    }
    if let Some(xff) = headers.get("x-forwarded-for").and_then(|v| v.to_str().ok()) {
        for part in xff.split(',') {
            if let Some(valid_ip) = parse_forwarded_ip_token(part) {
                return Some(valid_ip);
            }
        }
    }
    if let Some(real_ip) = headers.get("x-real-ip").and_then(|v| v.to_str().ok())
        && let Some(valid_ip) = parse_forwarded_ip_token(real_ip)
    {
        return Some(valid_ip);
    }
    if let Some(forwarded) = headers.get(header::FORWARDED).and_then(|v| v.to_str().ok()) {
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

pub(super) async fn resolve_network_info(raw_ip: Option<&str>) -> ResolvedNetworkInfo {
    const CACHE_TTL: Duration = Duration::from_secs(900);
    static CACHE: OnceLock<Mutex<HashMap<String, (Instant, ResolvedNetworkInfo)>>> =
        OnceLock::new();

    let raw_trimmed = raw_ip.map(str::trim).filter(|s| !s.is_empty());
    let is_local = raw_trimmed.is_none_or(is_local_or_private_ip);
    let cache_key = if is_local {
        "__self__".to_owned()
    } else {
        raw_trimmed.unwrap_or("__self__").to_owned()
    };

    let cache = CACHE.get_or_init(|| Mutex::new(HashMap::new()));
    if let Ok(guard) = cache.lock()
        && let Some((ts, cached)) = guard.get(&cache_key)
        && ts.elapsed() < CACHE_TTL
    {
        return cached.clone();
    }

    let url = if is_local {
        "https://ipwho.is/?lang=es".to_owned()
    } else {
        format!("https://ipwho.is/{}?lang=es", cache_key)
    };

    let fallback = ResolvedNetworkInfo {
        public_ip: raw_trimmed.map(str::to_owned),
        isp: None,
        location_label: None,
    };

    let client = match reqwest::Client::builder()
        .timeout(Duration::from_secs(3))
        .build()
    {
        Ok(c) => c,
        Err(_) => return fallback,
    };

    let resolved = match client.get(&url).send().await {
        Ok(resp) if resp.status().is_success() => match resp.json::<IpWhoResponse>().await {
            Ok(data) if data.success != Some(false) => {
                let public_ip = data
                    .ip
                    .as_deref()
                    .map(str::trim)
                    .filter(|s| !s.is_empty())
                    .map(str::to_owned)
                    .or_else(|| raw_trimmed.map(str::to_owned));
                let isp = data
                    .connection
                    .as_ref()
                    .and_then(|c| c.isp.as_deref().or(c.org.as_deref()))
                    .map(str::trim)
                    .filter(|s| !s.is_empty())
                    .map(|s| s.chars().take(80).collect::<String>());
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
                        Some(format!("{place}, {c}"))
                    }
                    (Some(place), _) => Some(place.to_owned()),
                    (None, Some(c)) => Some(c.to_owned()),
                    (None, None) => None,
                };
                ResolvedNetworkInfo {
                    public_ip,
                    isp,
                    location_label,
                }
            }
            _ => fallback.clone(),
        },
        _ => fallback.clone(),
    };

    if let Ok(mut guard) = cache.lock() {
        guard.insert(cache_key, (Instant::now(), resolved.clone()));
    }
    resolved
}
