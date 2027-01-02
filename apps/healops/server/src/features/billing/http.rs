use std::sync::Arc;

use axum::{
    Extension, Json, Router,
    extract::{Query, State},
    http::{HeaderMap, StatusCode},
    response::{IntoResponse, Response},
    routing::{get, post},
};
use chrono::{Duration as ChronoDuration, Utc};
use serde::{Deserialize, Serialize};
use uuid::Uuid;

use crate::features::auth::domain::AuthenticatedUser;

use super::{
    BillingError, BillingState, BillingTransactionRecord, SubscriptionRecord,
    paypal::PayPalWebhookHeaders,
};

/// Authenticated billing routes (mount behind `require_authenticated` middleware, e.g. `/api/v1/billing`).
pub fn billing_router(state: Arc<BillingState>) -> Router {
    Router::new()
        .route("/subscription", get(get_subscription))
        .route("/subscriptions/checkout", post(checkout_pro_subscription))
        .route("/subscriptions/verify", get(verify_subscription))
        .route("/subscriptions/cancel", post(cancel_subscription))
        .with_state(state)
}

/// Public PayPal webhook route (NO JWT, NO CSRF; mount e.g. at `/api/v1/billing` or root `/api/v1/billing/webhooks/paypal`).
pub fn billing_webhook_router(state: Arc<BillingState>) -> Router {
    Router::new()
        .route("/webhooks/paypal", post(handle_paypal_webhook))
        .with_state(state)
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
struct SubscriptionOverviewResponse {
    subscription: Option<SubscriptionRecord>,
    transactions: Vec<BillingTransactionRecord>,
}

async fn get_subscription(
    State(state): State<Arc<BillingState>>,
    Extension(user): Extension<AuthenticatedUser>,
) -> Response {
    let workspace_id = match state.repo.find_user_workspace_id(user.id).await {
        Ok(Some(id)) => id,
        Ok(None) => return billing_error_response(BillingError::WorkspaceNotFound),
        Err(err) => return billing_error_response(err),
    };

    let subscription = match state.repo.get_subscription_by_workspace(workspace_id).await {
        Ok(sub) => sub,
        Err(err) => return billing_error_response(err),
    };

    let transactions = match &subscription {
        Some(sub) => state
            .repo
            .list_transactions(sub.id, 20)
            .await
            .unwrap_or_default(),
        None => Vec::new(),
    };

    Json(SubscriptionOverviewResponse {
        subscription,
        transactions,
    })
    .into_response()
}

#[derive(Deserialize, Default)]
#[serde(rename_all = "camelCase")]
struct CheckoutRequest {
    return_url: Option<String>,
    cancel_url: Option<String>,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
struct CheckoutResponse {
    subscription_id: String,
    approve_url: String,
    plan_tier: &'static str,
    status: String,
}

async fn checkout_pro_subscription(
    State(state): State<Arc<BillingState>>,
    Extension(user): Extension<AuthenticatedUser>,
    payload: Option<Json<CheckoutRequest>>,
) -> Response {
    let workspace_id = match state.repo.find_user_workspace_id(user.id).await {
        Ok(Some(id)) => id,
        Ok(None) => return billing_error_response(BillingError::WorkspaceNotFound),
        Err(err) => return billing_error_response(err),
    };

    let req = payload.map(|Json(v)| v).unwrap_or_default();
    let frontend = state
        .secrets
        .get("FRONTEND_PUBLIC_URL")
        .or_else(|| std::env::var("FRONTEND_PUBLIC_URL").ok())
        .map(|v| v.trim().trim_end_matches('/').to_owned())
        .filter(|v| !v.is_empty())
        .unwrap_or_else(|| "http://localhost:5173".to_owned());

    let return_url = req
        .return_url
        .or_else(|| state.secrets.get("PAYPAL_RETURN_URL"))
        .unwrap_or_else(|| format!("{frontend}/billing/return"));
    let cancel_url = req
        .cancel_url
        .or_else(|| state.secrets.get("PAYPAL_CANCEL_URL"))
        .unwrap_or_else(|| format!("{frontend}/onboarding/plan?cancelled=1"));

    let created = match state
        .paypal
        .create_pro_subscription(workspace_id, &return_url, &cancel_url)
        .await
    {
        Ok(c) => c,
        Err(err) => return billing_error_response(err),
    };

    if let Err(err) = state
        .repo
        .upsert_pending_pro_subscription(workspace_id, &created.subscription_id, &created.plan_id)
        .await
    {
        return billing_error_response(err);
    }

    (
        StatusCode::CREATED,
        Json(CheckoutResponse {
            subscription_id: created.subscription_id,
            approve_url: created.approve_url,
            plan_tier: "PRO",
            status: created.status,
        }),
    )
        .into_response()
}

#[derive(Deserialize)]
struct VerifyQuery {
    subscription_id: Option<String>,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
struct VerifyResponse {
    verified: bool,
    reconciled_with_paypal: bool,
    subscription: SubscriptionRecord,
}

async fn verify_subscription(
    State(state): State<Arc<BillingState>>,
    Extension(user): Extension<AuthenticatedUser>,
    Query(query): Query<VerifyQuery>,
) -> Response {
    let workspace_id = match state.repo.find_user_workspace_id(user.id).await {
        Ok(Some(id)) => id,
        Ok(None) => return billing_error_response(BillingError::WorkspaceNotFound),
        Err(err) => return billing_error_response(err),
    };

    let current = match state.repo.get_subscription_by_workspace(workspace_id).await {
        Ok(Some(sub)) => sub,
        Ok(None) => return billing_error_response(BillingError::SubscriptionNotFound),
        Err(err) => return billing_error_response(err),
    };

    if current.status == "ACTIVE" && current.plan_tier.as_str() == "PRO" {
        return Json(VerifyResponse {
            verified: true,
            reconciled_with_paypal: false,
            subscription: current,
        })
        .into_response();
    }

    let provider_sub_id = query
        .subscription_id
        .filter(|s| !s.trim().is_empty())
        .or_else(|| current.provider_subscription_id.clone());

    let Some(provider_sub_id) = provider_sub_id else {
        return Json(VerifyResponse {
            verified: false,
            reconciled_with_paypal: false,
            subscription: current,
        })
        .into_response();
    };

    // Reconcile server-to-server with PayPal GET /v1/billing/subscriptions/{id}
    let remote = match state.paypal.get_subscription(&provider_sub_id).await {
        Ok(details) => details,
        Err(err) => return billing_error_response(err),
    };

    if remote.status.eq_ignore_ascii_case("ACTIVE") {
        match state
            .repo
            .activate_pro_subscription(
                workspace_id,
                &remote.id,
                remote.plan_id.as_deref(),
                remote.start_time,
                remote.next_billing_time,
            )
            .await
        {
            Ok(updated) => Json(VerifyResponse {
                verified: true,
                reconciled_with_paypal: true,
                subscription: updated,
            })
            .into_response(),
            Err(err) => billing_error_response(err),
        }
    } else {
        Json(VerifyResponse {
            verified: false,
            reconciled_with_paypal: true,
            subscription: current,
        })
        .into_response()
    }
}

#[derive(Deserialize, Default)]
struct CancelRequest {
    reason: Option<String>,
}

async fn cancel_subscription(
    State(state): State<Arc<BillingState>>,
    Extension(user): Extension<AuthenticatedUser>,
    payload: Option<Json<CancelRequest>>,
) -> Response {
    let workspace_id = match state.repo.find_user_workspace_id(user.id).await {
        Ok(Some(id)) => id,
        Ok(None) => return billing_error_response(BillingError::WorkspaceNotFound),
        Err(err) => return billing_error_response(err),
    };

    let current = match state.repo.get_subscription_by_workspace(workspace_id).await {
        Ok(Some(sub)) => sub,
        Ok(None) => return billing_error_response(BillingError::SubscriptionNotFound),
        Err(err) => return billing_error_response(err),
    };

    let Some(provider_sub_id) = current.provider_subscription_id.as_deref() else {
        return billing_error_response(BillingError::InvalidState(
            "no active PayPal subscription to cancel".to_owned(),
        ));
    };

    let reason = payload
        .and_then(|Json(r)| r.reason)
        .filter(|s| !s.trim().is_empty())
        .unwrap_or_else(|| "Cancelled by workspace administrator".to_owned());

    if let Err(err) = state
        .paypal
        .cancel_subscription(provider_sub_id, &reason)
        .await
    {
        return billing_error_response(err);
    }

    match state.repo.mark_cancel_at_period_end(workspace_id).await {
        Ok(updated) => Json(serde_json::json!({
            "cancelled": true,
            "subscription": updated,
        }))
        .into_response(),
        Err(err) => billing_error_response(err),
    }
}

async fn handle_paypal_webhook(
    State(state): State<Arc<BillingState>>,
    headers: HeaderMap,
    payload: Result<Json<serde_json::Value>, axum::extract::rejection::JsonRejection>,
) -> Response {
    let Json(event) = match payload {
        Ok(v) => v,
        Err(_) => {
            return (
                StatusCode::BAD_REQUEST,
                Json(serde_json::json!({ "error": "invalid webhook JSON payload" })),
            )
                .into_response();
        }
    };

    let Some(webhook_headers) = extract_paypal_webhook_headers(&headers) else {
        return billing_error_response(BillingError::WebhookVerificationFailed);
    };

    match state
        .paypal
        .verify_webhook_signature(&webhook_headers, &event)
        .await
    {
        Ok(true) => {}
        Ok(false) => return billing_error_response(BillingError::WebhookVerificationFailed),
        Err(err) => return billing_error_response(err),
    }

    let event_id = event
        .get("id")
        .and_then(|v| v.as_str())
        .unwrap_or("")
        .trim();
    let event_type = event
        .get("event_type")
        .and_then(|v| v.as_str())
        .unwrap_or("")
        .trim();

    if event_id.is_empty() || event_type.is_empty() {
        return (
            StatusCode::BAD_REQUEST,
            Json(serde_json::json!({ "error": "missing event id or event_type" })),
        )
            .into_response();
    }

    let resource = event
        .get("resource")
        .cloned()
        .unwrap_or(serde_json::Value::Null);
    let resource_id = resource
        .get("id")
        .and_then(|v| v.as_str())
        .map(str::to_owned);

    let inserted = match state
        .repo
        .try_register_webhook_event(
            "paypal",
            event_id,
            event_type,
            resource_id.as_deref(),
            &event,
        )
        .await
    {
        Ok(v) => v,
        Err(err) => return billing_error_response(err),
    };

    if !inserted {
        return (
            StatusCode::OK,
            Json(serde_json::json!({ "status": "duplicate", "eventId": event_id })),
        )
            .into_response();
    }

    let outcome = process_paypal_webhook_event(&state, event_type, &resource).await;
    match outcome {
        Ok(status_label) => {
            let _ = state
                .repo
                .update_webhook_event_status("paypal", event_id, status_label)
                .await;
            (
                StatusCode::OK,
                Json(serde_json::json!({
                    "status": status_label.to_ascii_lowercase(),
                    "eventId": event_id,
                    "eventType": event_type,
                })),
            )
                .into_response()
        }
        Err(err) => {
            let _ = state
                .repo
                .update_webhook_event_status("paypal", event_id, "FAILED")
                .await;
            billing_error_response(err)
        }
    }
}

async fn process_paypal_webhook_event(
    state: &BillingState,
    event_type: &str,
    resource: &serde_json::Value,
) -> Result<&'static str, BillingError> {
    match event_type {
        "BILLING.SUBSCRIPTION.ACTIVATED" => {
            let provider_sub_id = resource
                .get("id")
                .and_then(|v| v.as_str())
                .ok_or_else(|| BillingError::InvalidState("missing resource.id".to_owned()))?;
            let workspace_id = resolve_workspace_id(state, resource, provider_sub_id).await?;
            let plan_id = resource.get("plan_id").and_then(|v| v.as_str());
            let period_start = resource
                .get("start_time")
                .and_then(|v| v.as_str())
                .and_then(|s| chrono::DateTime::parse_from_rfc3339(s).ok())
                .map(|dt| dt.with_timezone(&Utc));
            let period_end = resource
                .pointer("/billing_info/next_billing_time")
                .and_then(|v| v.as_str())
                .and_then(|s| chrono::DateTime::parse_from_rfc3339(s).ok())
                .map(|dt| dt.with_timezone(&Utc));

            state
                .repo
                .activate_pro_subscription(
                    workspace_id,
                    provider_sub_id,
                    plan_id,
                    period_start,
                    period_end,
                )
                .await?;
            Ok("PROCESSED")
        }
        "PAYMENT.SALE.COMPLETED" => {
            let sale_id = resource
                .get("id")
                .and_then(|v| v.as_str())
                .ok_or_else(|| BillingError::InvalidState("missing sale id".to_owned()))?;
            let billing_agreement_id = resource
                .get("billing_agreement_id")
                .and_then(|v| v.as_str());

            let Some(provider_sub_id) = billing_agreement_id else {
                return Ok("IGNORED");
            };
            let Some(sub) = state
                .repo
                .get_subscription_by_provider_id(provider_sub_id)
                .await?
            else {
                return Ok("IGNORED");
            };

            let amount_cents = parse_amount_cents(
                resource
                    .pointer("/amount/total")
                    .and_then(|v| v.as_str())
                    .unwrap_or("0"),
            );
            let currency = resource
                .pointer("/amount/currency")
                .and_then(|v| v.as_str())
                .unwrap_or("USD");
            let paid_at = resource
                .get("create_time")
                .and_then(|v| v.as_str())
                .and_then(|s| chrono::DateTime::parse_from_rfc3339(s).ok())
                .map(|dt| dt.with_timezone(&Utc))
                .unwrap_or_else(Utc::now);

            state
                .repo
                .record_transaction(
                    sub.id,
                    sale_id,
                    amount_cents,
                    currency,
                    "COMPLETED",
                    paid_at,
                )
                .await?;
            state
                .repo
                .activate_pro_subscription(
                    sub.workspace_id,
                    provider_sub_id,
                    sub.provider_plan_id.as_deref(),
                    sub.current_period_start,
                    sub.current_period_end,
                )
                .await?;
            Ok("PROCESSED")
        }
        "PAYMENT.SALE.DENIED" | "BILLING.SUBSCRIPTION.PAYMENT.FAILED" => {
            let provider_sub_id = resource
                .get("billing_agreement_id")
                .or_else(|| resource.get("id"))
                .and_then(|v| v.as_str());
            let Some(provider_sub_id) = provider_sub_id else {
                return Ok("IGNORED");
            };
            if let Ok(workspace_id) = resolve_workspace_id(state, resource, provider_sub_id).await {
                let grace_until = Utc::now() + ChronoDuration::days(3);
                state.repo.mark_past_due(workspace_id, grace_until).await?;
                Ok("PROCESSED")
            } else {
                Ok("IGNORED")
            }
        }
        "BILLING.SUBSCRIPTION.CANCELLED" => {
            let Some(provider_sub_id) = resource.get("id").and_then(|v| v.as_str()) else {
                return Ok("IGNORED");
            };
            if let Ok(workspace_id) = resolve_workspace_id(state, resource, provider_sub_id).await {
                let sub = state
                    .repo
                    .get_subscription_by_workspace(workspace_id)
                    .await?;
                let period_ended = sub
                    .as_ref()
                    .and_then(|s| s.current_period_end)
                    .map(|end| end <= Utc::now())
                    .unwrap_or(true);
                if period_ended {
                    state
                        .repo
                        .downgrade_to_free(workspace_id, "CANCELLED")
                        .await?;
                } else {
                    state.repo.mark_cancel_at_period_end(workspace_id).await?;
                }
                Ok("PROCESSED")
            } else {
                Ok("IGNORED")
            }
        }
        "BILLING.SUBSCRIPTION.SUSPENDED" => {
            let Some(provider_sub_id) = resource.get("id").and_then(|v| v.as_str()) else {
                return Ok("IGNORED");
            };
            if let Ok(workspace_id) = resolve_workspace_id(state, resource, provider_sub_id).await {
                state
                    .repo
                    .downgrade_to_free(workspace_id, "SUSPENDED")
                    .await?;
                Ok("PROCESSED")
            } else {
                Ok("IGNORED")
            }
        }
        "BILLING.SUBSCRIPTION.EXPIRED" => {
            let Some(provider_sub_id) = resource.get("id").and_then(|v| v.as_str()) else {
                return Ok("IGNORED");
            };
            if let Ok(workspace_id) = resolve_workspace_id(state, resource, provider_sub_id).await {
                state
                    .repo
                    .downgrade_to_free(workspace_id, "EXPIRED")
                    .await?;
                Ok("PROCESSED")
            } else {
                Ok("IGNORED")
            }
        }
        _ => Ok("IGNORED"),
    }
}

async fn resolve_workspace_id(
    state: &BillingState,
    resource: &serde_json::Value,
    provider_sub_id: &str,
) -> Result<Uuid, BillingError> {
    if let Some(custom_id) = resource.get("custom_id").and_then(|v| v.as_str())
        && let Ok(ws_id) = Uuid::parse_str(custom_id)
    {
        return Ok(ws_id);
    }
    if let Some(sub) = state
        .repo
        .get_subscription_by_provider_id(provider_sub_id)
        .await?
    {
        return Ok(sub.workspace_id);
    }
    Err(BillingError::SubscriptionNotFound)
}

fn extract_paypal_webhook_headers(headers: &HeaderMap) -> Option<PayPalWebhookHeaders> {
    let get_h = |name: &str| {
        headers
            .get(name)
            .and_then(|v| v.to_str().ok())
            .map(str::trim)
            .filter(|s| !s.is_empty())
            .map(str::to_owned)
    };
    Some(PayPalWebhookHeaders {
        auth_algo: get_h("paypal-auth-algo")?,
        cert_url: get_h("paypal-cert-url")?,
        transmission_id: get_h("paypal-transmission-id")?,
        transmission_sig: get_h("paypal-transmission-sig")?,
        transmission_time: get_h("paypal-transmission-time")?,
    })
}

fn parse_amount_cents(raw: &str) -> i64 {
    let trimmed = raw.trim();
    let mut parts = trimmed.split('.');
    let whole: i64 = parts.next().and_then(|p| p.parse().ok()).unwrap_or(0);
    let frac_digits: String = parts
        .next()
        .unwrap_or("00")
        .chars()
        .filter(char::is_ascii_digit)
        .take(2)
        .collect();
    let padded = match frac_digits.len() {
        0 => "00".to_owned(),
        1 => format!("{frac_digits}0"),
        _ => frac_digits,
    };
    let cents: i64 = padded.parse().unwrap_or(0);
    whole.saturating_mul(100).saturating_add(cents)
}

fn billing_error_response(err: BillingError) -> Response {
    let status = match &err {
        BillingError::NotConfigured(_) => StatusCode::SERVICE_UNAVAILABLE,
        BillingError::WorkspaceNotFound | BillingError::SubscriptionNotFound => {
            StatusCode::NOT_FOUND
        }
        BillingError::WebhookVerificationFailed => StatusCode::UNAUTHORIZED,
        BillingError::Forbidden => StatusCode::FORBIDDEN,
        BillingError::InvalidState(_) => StatusCode::BAD_REQUEST,
        BillingError::PayPalApi(_) => StatusCode::BAD_GATEWAY,
        BillingError::Database(_) => StatusCode::INTERNAL_SERVER_ERROR,
    };
    (
        status,
        Json(serde_json::json!({
            "error": err.to_string(),
        })),
    )
        .into_response()
}
