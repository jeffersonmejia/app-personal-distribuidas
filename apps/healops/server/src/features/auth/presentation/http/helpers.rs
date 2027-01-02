use axum::{
    Json,
    body::Body,
    extract::Request,
    http::{HeaderMap, HeaderName, HeaderValue, StatusCode, header},
    response::{IntoResponse, Response},
};
use serde::Serialize;
use uuid::Uuid;

use super::errors::ApiError;

pub(super) const AUTH_PATH: &str = "/api/v1/auth";
pub(super) const REFRESH_COOKIE: &str = "aiops_refresh";
pub(super) const CSRF_COOKIE: &str = "XSRF-TOKEN";
pub(super) const REFRESH_MAX_AGE_SECONDS: u64 = 7 * 24 * 60 * 60;
pub(super) const REFRESH_PATH: &str = "/api/v1/auth";
pub(super) const CSRF_HEADER: &str = "x-csrf-token";
pub(super) const CORRELATION_HEADER: &str = "x-correlation-id";

pub(super) fn correlation_id(headers: &HeaderMap) -> Result<Uuid, ApiError> {
    match headers.get(CORRELATION_HEADER) {
        None => Ok(Uuid::new_v4()),
        Some(value) => value
            .to_str()
            .ok()
            .and_then(|value| Uuid::parse_str(value).ok())
            .filter(|id| !id.is_nil())
            .ok_or_else(|| ApiError::bad_request(Uuid::new_v4())),
    }
}

pub(super) fn correlation_from_request(request: &Request<Body>) -> Uuid {
    request
        .headers()
        .get(CORRELATION_HEADER)
        .and_then(|value| value.to_str().ok())
        .and_then(|value| Uuid::parse_str(value).ok())
        .unwrap_or_else(Uuid::new_v4)
}

pub(super) fn validate_csrf(headers: &HeaderMap, id: Uuid) -> Result<(), ApiError> {
    let Some(header_token) = headers
        .get(CSRF_HEADER)
        .and_then(|value| value.to_str().ok())
    else {
        return Err(ApiError::forbidden(id));
    };
    let Some(cookie) = cookie_value(headers, CSRF_COOKIE) else {
        return Err(ApiError::forbidden(id));
    };
    let (Some(masked), Some(secret)) =
        (base64_url_decode(header_token), base64_url_decode(&cookie))
    else {
        return Err(ApiError::forbidden(id));
    };
    if masked.len() != 64 || secret.len() != 32 {
        return Err(ApiError::forbidden(id));
    }
    let (mask, masked_secret) = masked.split_at(32);
    let decoded: Vec<u8> = mask
        .iter()
        .zip(masked_secret.iter())
        .map(|(a, b)| a ^ b)
        .collect();
    if constant_time_eq(&decoded, &secret) {
        Ok(())
    } else {
        Err(ApiError::forbidden(id))
    }
}

pub(super) fn cookie_value(headers: &HeaderMap, name: &str) -> Option<String> {
    headers
        .get_all(header::COOKIE)
        .iter()
        .filter_map(|value| value.to_str().ok())
        .flat_map(|value| value.split(';'))
        .filter_map(|cookie| cookie.trim().split_once('='))
        .find_map(|(cookie_name, value)| (cookie_name == name).then(|| value.to_owned()))
}

pub(super) fn refresh_cookie(value: &str, max_age: u64) -> String {
    format!(
        "{REFRESH_COOKIE}={value}; Path={REFRESH_PATH}; Max-Age={max_age}; HttpOnly; Secure; SameSite=Strict"
    )
}

pub(super) fn json_with_correlation<T: Serialize>(
    status: StatusCode,
    body: T,
    id: Uuid,
) -> Response {
    let mut response = (status, Json(body)).into_response();
    set_header(&mut response, CORRELATION_HEADER, &id.to_string());
    response
}

pub(super) fn json_with_correlation_and_cookie<T: Serialize>(
    status: StatusCode,
    body: T,
    id: Uuid,
    cookie: &str,
) -> Response {
    let mut response = json_with_correlation(status, body, id);
    set_header(&mut response, header::SET_COOKIE.as_str(), cookie);
    response
}

pub(super) fn set_header(response: &mut Response, name: &str, value: &str) {
    if let (Ok(name), Ok(value)) = (
        HeaderName::from_bytes(name.as_bytes()),
        HeaderValue::try_from(value),
    ) {
        response.headers_mut().append(name, value);
    }
}

pub(super) fn random_32() -> [u8; 32] {
    let mut bytes = [0_u8; 32];
    bytes[..16].copy_from_slice(Uuid::new_v4().as_bytes());
    bytes[16..].copy_from_slice(Uuid::new_v4().as_bytes());
    bytes
}

fn constant_time_eq(left: &[u8], right: &[u8]) -> bool {
    let mut diff = left.len() ^ right.len();
    for index in 0..left.len().max(right.len()) {
        diff |= usize::from(
            left.get(index).copied().unwrap_or(0) ^ right.get(index).copied().unwrap_or(0),
        );
    }
    diff == 0
}

pub(super) fn base64_url_no_pad(bytes: &[u8]) -> String {
    const TABLE: &[u8; 64] = b"ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-_";
    let mut result = String::with_capacity((bytes.len() * 4).div_ceil(3));
    for chunk in bytes.chunks(3) {
        let value = (u32::from(chunk[0]) << 16)
            | (u32::from(*chunk.get(1).unwrap_or(&0)) << 8)
            | u32::from(*chunk.get(2).unwrap_or(&0));
        result.push(TABLE[((value >> 18) & 63) as usize] as char);
        result.push(TABLE[((value >> 12) & 63) as usize] as char);
        if chunk.len() > 1 {
            result.push(TABLE[((value >> 6) & 63) as usize] as char);
        }
        if chunk.len() > 2 {
            result.push(TABLE[(value & 63) as usize] as char);
        }
    }
    result
}

fn base64_url_decode(value: &str) -> Option<Vec<u8>> {
    fn decode_byte(value: u8) -> Option<u8> {
        match value {
            b'A'..=b'Z' => Some(value - b'A'),
            b'a'..=b'z' => Some(value - b'a' + 26),
            b'0'..=b'9' => Some(value - b'0' + 52),
            b'-' => Some(62),
            b'_' => Some(63),
            _ => None,
        }
    }
    if value.len() % 4 == 1 {
        return None;
    }
    let mut result = Vec::with_capacity(value.len() * 3 / 4);
    let mut bits = 0_u32;
    let mut count = 0_u8;
    for byte in value.bytes() {
        bits = (bits << 6) | u32::from(decode_byte(byte)?);
        count += 6;
        if count >= 8 {
            count -= 8;
            result.push((bits >> count) as u8);
        }
    }
    Some(result)
}
