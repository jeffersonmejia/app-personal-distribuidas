use chrono::{DateTime, Utc};
use deadpool_postgres::Pool;
use uuid::Uuid;

use crate::features::auth::domain::PlanTier;

use super::{BillingError, BillingTransactionRecord, SubscriptionRecord};

#[derive(Clone)]
pub struct PostgresBillingRepository {
    pool: Pool,
}

impl PostgresBillingRepository {
    pub fn new(pool: Pool) -> Self {
        Self { pool }
    }

    pub async fn find_user_workspace_id(
        &self,
        user_id: Uuid,
    ) -> Result<Option<Uuid>, BillingError> {
        let client = self
            .pool
            .get()
            .await
            .map_err(|err| BillingError::Database(err.to_string()))?;
        let row = client
            .query_opt(
                "SELECT workspace_id
                 FROM aiops.workspace_members
                 WHERE user_id = $1
                 ORDER BY joined_at ASC
                 LIMIT 1",
                &[&user_id],
            )
            .await
            .map_err(|err| BillingError::Database(err.to_string()))?;
        Ok(row.map(|r| r.get("workspace_id")))
    }

    pub async fn get_subscription_by_workspace(
        &self,
        workspace_id: Uuid,
    ) -> Result<Option<SubscriptionRecord>, BillingError> {
        let client = self
            .pool
            .get()
            .await
            .map_err(|err| BillingError::Database(err.to_string()))?;
        let row = client
            .query_opt(
                "SELECT id, workspace_id, provider, provider_subscription_id, provider_plan_id,
                        plan_tier, status, current_period_start, current_period_end,
                        cancel_at_period_end, grace_until, updated_at
                 FROM aiops.subscriptions
                 WHERE workspace_id = $1",
                &[&workspace_id],
            )
            .await
            .map_err(|err| BillingError::Database(err.to_string()))?;
        Ok(row.map(map_subscription_row))
    }

    pub async fn get_subscription_by_provider_id(
        &self,
        provider_subscription_id: &str,
    ) -> Result<Option<SubscriptionRecord>, BillingError> {
        let client = self
            .pool
            .get()
            .await
            .map_err(|err| BillingError::Database(err.to_string()))?;
        let row = client
            .query_opt(
                "SELECT id, workspace_id, provider, provider_subscription_id, provider_plan_id,
                        plan_tier, status, current_period_start, current_period_end,
                        cancel_at_period_end, grace_until, updated_at
                 FROM aiops.subscriptions
                 WHERE provider_subscription_id = $1",
                &[&provider_subscription_id],
            )
            .await
            .map_err(|err| BillingError::Database(err.to_string()))?;
        Ok(row.map(map_subscription_row))
    }

    pub async fn upsert_pending_pro_subscription(
        &self,
        workspace_id: Uuid,
        provider_subscription_id: &str,
        provider_plan_id: &str,
    ) -> Result<SubscriptionRecord, BillingError> {
        let client = self
            .pool
            .get()
            .await
            .map_err(|err| BillingError::Database(err.to_string()))?;
        let row = client
            .query_one(
                "INSERT INTO aiops.subscriptions (
                    id, workspace_id, provider, provider_subscription_id, provider_plan_id,
                    plan_tier, status, cancel_at_period_end, updated_at
                 ) VALUES (
                    $1, $2, 'paypal', $3, $4, 'FREE', 'APPROVAL_PENDING', FALSE, statement_timestamp()
                 )
                 ON CONFLICT (workspace_id) DO UPDATE SET
                    provider = 'paypal',
                    provider_subscription_id = EXCLUDED.provider_subscription_id,
                    provider_plan_id = EXCLUDED.provider_plan_id,
                    status = 'APPROVAL_PENDING',
                    cancel_at_period_end = FALSE,
                    grace_until = NULL,
                    updated_at = statement_timestamp()
                 RETURNING id, workspace_id, provider, provider_subscription_id, provider_plan_id,
                           plan_tier, status, current_period_start, current_period_end,
                           cancel_at_period_end, grace_until, updated_at",
                &[
                    &Uuid::new_v4(),
                    &workspace_id,
                    &provider_subscription_id,
                    &provider_plan_id,
                ],
            )
            .await
            .map_err(|err| BillingError::Database(err.to_string()))?;
        Ok(map_subscription_row(row))
    }

    pub async fn activate_pro_subscription(
        &self,
        workspace_id: Uuid,
        provider_subscription_id: &str,
        provider_plan_id: Option<&str>,
        period_start: Option<DateTime<Utc>>,
        period_end: Option<DateTime<Utc>>,
    ) -> Result<SubscriptionRecord, BillingError> {
        let mut client = self
            .pool
            .get()
            .await
            .map_err(|err| BillingError::Database(err.to_string()))?;
        let tx = client
            .transaction()
            .await
            .map_err(|err| BillingError::Database(err.to_string()))?;

        let row = tx
            .query_one(
                "INSERT INTO aiops.subscriptions (
                    id, workspace_id, provider, provider_subscription_id, provider_plan_id,
                    plan_tier, status, current_period_start, current_period_end,
                    cancel_at_period_end, grace_until, updated_at
                 ) VALUES (
                    $1, $2, 'paypal', $3, $4, 'PRO', 'ACTIVE',
                    COALESCE($5, statement_timestamp()), $6, FALSE, NULL, statement_timestamp()
                 )
                 ON CONFLICT (workspace_id) DO UPDATE SET
                    provider = 'paypal',
                    provider_subscription_id = EXCLUDED.provider_subscription_id,
                    provider_plan_id = COALESCE(EXCLUDED.provider_plan_id, aiops.subscriptions.provider_plan_id),
                    plan_tier = 'PRO',
                    status = 'ACTIVE',
                    current_period_start = COALESCE(EXCLUDED.current_period_start, aiops.subscriptions.current_period_start, statement_timestamp()),
                    current_period_end = COALESCE(EXCLUDED.current_period_end, aiops.subscriptions.current_period_end),
                    cancel_at_period_end = FALSE,
                    grace_until = NULL,
                    updated_at = statement_timestamp()
                 RETURNING id, workspace_id, provider, provider_subscription_id, provider_plan_id,
                           plan_tier, status, current_period_start, current_period_end,
                           cancel_at_period_end, grace_until, updated_at",
                &[
                    &Uuid::new_v4(),
                    &workspace_id,
                    &provider_subscription_id,
                    &provider_plan_id,
                    &period_start,
                    &period_end,
                ],
            )
            .await
            .map_err(|err| BillingError::Database(err.to_string()))?;

        tx.execute(
            "UPDATE aiops.workspaces
             SET plan_tier = 'PRO',
                 onboarding_completed_at = COALESCE(onboarding_completed_at, statement_timestamp()),
                 updated_at = statement_timestamp()
             WHERE id = $1",
            &[&workspace_id],
        )
        .await
        .map_err(|err| BillingError::Database(err.to_string()))?;

        tx.execute(
            "UPDATE aiops.aiops_users
             SET onboarding_status = 'ACTIVE'
             WHERE id IN (
                 SELECT user_id FROM aiops.workspace_members WHERE workspace_id = $1
             )
               AND onboarding_status <> 'ACTIVE'",
            &[&workspace_id],
        )
        .await
        .map_err(|err| BillingError::Database(err.to_string()))?;

        tx.commit()
            .await
            .map_err(|err| BillingError::Database(err.to_string()))?;

        Ok(map_subscription_row(row))
    }

    pub async fn mark_cancel_at_period_end(
        &self,
        workspace_id: Uuid,
    ) -> Result<SubscriptionRecord, BillingError> {
        let client = self
            .pool
            .get()
            .await
            .map_err(|err| BillingError::Database(err.to_string()))?;
        let row = client
            .query_opt(
                "UPDATE aiops.subscriptions
                 SET cancel_at_period_end = TRUE,
                     updated_at = statement_timestamp()
                 WHERE workspace_id = $1
                 RETURNING id, workspace_id, provider, provider_subscription_id, provider_plan_id,
                           plan_tier, status, current_period_start, current_period_end,
                           cancel_at_period_end, grace_until, updated_at",
                &[&workspace_id],
            )
            .await
            .map_err(|err| BillingError::Database(err.to_string()))?
            .ok_or(BillingError::SubscriptionNotFound)?;
        Ok(map_subscription_row(row))
    }

    pub async fn mark_past_due(
        &self,
        workspace_id: Uuid,
        grace_until: DateTime<Utc>,
    ) -> Result<(), BillingError> {
        let client = self
            .pool
            .get()
            .await
            .map_err(|err| BillingError::Database(err.to_string()))?;
        client
            .execute(
                "UPDATE aiops.subscriptions
                 SET status = 'PAST_DUE',
                     grace_until = $2,
                     updated_at = statement_timestamp()
                 WHERE workspace_id = $1",
                &[&workspace_id, &grace_until],
            )
            .await
            .map_err(|err| BillingError::Database(err.to_string()))?;
        Ok(())
    }

    pub async fn downgrade_to_free(
        &self,
        workspace_id: Uuid,
        status: &str,
    ) -> Result<(), BillingError> {
        let mut client = self
            .pool
            .get()
            .await
            .map_err(|err| BillingError::Database(err.to_string()))?;
        let tx = client
            .transaction()
            .await
            .map_err(|err| BillingError::Database(err.to_string()))?;

        tx.execute(
            "UPDATE aiops.subscriptions
             SET plan_tier = 'FREE',
                 status = $2,
                 cancel_at_period_end = FALSE,
                 grace_until = NULL,
                 updated_at = statement_timestamp()
             WHERE workspace_id = $1",
            &[&workspace_id, &status],
        )
        .await
        .map_err(|err| BillingError::Database(err.to_string()))?;

        tx.execute(
            "UPDATE aiops.workspaces
             SET plan_tier = 'FREE',
                 updated_at = statement_timestamp()
             WHERE id = $1",
            &[&workspace_id],
        )
        .await
        .map_err(|err| BillingError::Database(err.to_string()))?;

        tx.commit()
            .await
            .map_err(|err| BillingError::Database(err.to_string()))?;
        Ok(())
    }

    pub async fn record_transaction(
        &self,
        subscription_id: Uuid,
        provider_sale_id: &str,
        amount_cents: i64,
        currency: &str,
        status: &str,
        paid_at: DateTime<Utc>,
    ) -> Result<(), BillingError> {
        let client = self
            .pool
            .get()
            .await
            .map_err(|err| BillingError::Database(err.to_string()))?;
        client
            .execute(
                "INSERT INTO aiops.billing_transactions (
                    id, subscription_id, provider_sale_id, amount_cents, currency, status, paid_at
                 ) VALUES ($1, $2, $3, $4, $5, $6, $7)
                 ON CONFLICT (provider_sale_id) DO NOTHING",
                &[
                    &Uuid::new_v4(),
                    &subscription_id,
                    &provider_sale_id,
                    &amount_cents.max(0),
                    &currency,
                    &status,
                    &paid_at,
                ],
            )
            .await
            .map_err(|err| BillingError::Database(err.to_string()))?;
        Ok(())
    }

    pub async fn list_transactions(
        &self,
        subscription_id: Uuid,
        limit: i64,
    ) -> Result<Vec<BillingTransactionRecord>, BillingError> {
        let client = self
            .pool
            .get()
            .await
            .map_err(|err| BillingError::Database(err.to_string()))?;
        let rows = client
            .query(
                "SELECT id, subscription_id, provider_sale_id, amount_cents, currency, status, paid_at
                 FROM aiops.billing_transactions
                 WHERE subscription_id = $1
                 ORDER BY paid_at DESC
                 LIMIT $2",
                &[&subscription_id, &limit],
            )
            .await
            .map_err(|err| BillingError::Database(err.to_string()))?;

        Ok(rows
            .into_iter()
            .map(|r| BillingTransactionRecord {
                id: r.get("id"),
                subscription_id: r.get("subscription_id"),
                provider_sale_id: r.get("provider_sale_id"),
                amount_cents: r.get("amount_cents"),
                currency: r.get("currency"),
                status: r.get("status"),
                paid_at: r.get("paid_at"),
            })
            .collect())
    }

    /// Registers a webhook event idempotently by `(provider, event_id)`.
    /// Returns `Ok(true)` if newly inserted, `Ok(false)` if already seen.
    pub async fn try_register_webhook_event(
        &self,
        provider: &str,
        event_id: &str,
        event_type: &str,
        resource_id: Option<&str>,
        payload: &serde_json::Value,
    ) -> Result<bool, BillingError> {
        let client = self
            .pool
            .get()
            .await
            .map_err(|err| BillingError::Database(err.to_string()))?;
        let affected = client
            .execute(
                "INSERT INTO aiops.billing_webhook_events (
                    provider, event_id, event_type, resource_id, payload_json, status
                 ) VALUES ($1, $2, $3, $4, $5, 'RECEIVED')
                 ON CONFLICT (provider, event_id) DO NOTHING",
                &[&provider, &event_id, &event_type, &resource_id, payload],
            )
            .await
            .map_err(|err| BillingError::Database(err.to_string()))?;
        Ok(affected == 1)
    }

    pub async fn update_webhook_event_status(
        &self,
        provider: &str,
        event_id: &str,
        status: &str,
    ) -> Result<(), BillingError> {
        let client = self
            .pool
            .get()
            .await
            .map_err(|err| BillingError::Database(err.to_string()))?;
        client
            .execute(
                "UPDATE aiops.billing_webhook_events
                 SET status = $3,
                     processed_at = statement_timestamp()
                 WHERE provider = $1 AND event_id = $2",
                &[&provider, &event_id, &status],
            )
            .await
            .map_err(|err| BillingError::Database(err.to_string()))?;
        Ok(())
    }
}

fn map_subscription_row(row: deadpool_postgres::tokio_postgres::Row) -> SubscriptionRecord {
    let plan_raw: String = row.get("plan_tier");
    SubscriptionRecord {
        id: row.get("id"),
        workspace_id: row.get("workspace_id"),
        provider: row.get("provider"),
        provider_subscription_id: row.get("provider_subscription_id"),
        provider_plan_id: row.get("provider_plan_id"),
        plan_tier: PlanTier::parse(&plan_raw),
        status: row.get("status"),
        current_period_start: row.get("current_period_start"),
        current_period_end: row.get("current_period_end"),
        cancel_at_period_end: row.get("cancel_at_period_end"),
        grace_until: row.get("grace_until"),
        updated_at: row.get("updated_at"),
    }
}
