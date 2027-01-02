use chrono::{DateTime, SecondsFormat, Utc};
use deadpool_postgres::{Pool, tokio_postgres::error::SqlState};
use uuid::Uuid;

use crate::features::workspaces::{
    domain::{
        OnboardingStateResponse, OnboardingStatus, PlanTier, WorkspaceError,
        generate_workspace_slug, slug_with_suffix, validate_workspace_name,
    },
    quota::resolve_effective_plan_tier,
};

#[derive(Clone)]
pub struct PostgresWorkspaceRepository {
    pool: Pool,
}

impl PostgresWorkspaceRepository {
    pub fn new(pool: Pool) -> Self {
        Self { pool }
    }

    pub async fn get_onboarding_state(
        &self,
        user_id: Uuid,
    ) -> Result<OnboardingStateResponse, WorkspaceError> {
        let client = self
            .pool
            .get()
            .await
            .map_err(|err| WorkspaceError::Storage(err.to_string()))?;

        let row = client
            .query_opt(
                "SELECT
                    u.id AS user_id,
                    u.username,
                    u.first_names,
                    u.last_names,
                    u.email,
                    u.email_verified,
                    u.avatar_url,
                    u.onboarding_status,
                    w.id AS workspace_id,
                    w.name AS workspace_name,
                    w.slug AS workspace_slug,
                    COALESCE(s.plan_tier, w.plan_tier, 'FREE') AS stored_plan_tier,
                    COALESCE(s.status, 'ACTIVE') AS subscription_status,
                    COALESCE(s.cancel_at_period_end, FALSE) AS cancel_at_period_end,
                    s.current_period_end,
                    s.grace_until
                 FROM aiops.aiops_users AS u
                 LEFT JOIN LATERAL (
                    SELECT wm.workspace_id
                    FROM aiops.workspace_members AS wm
                    WHERE wm.user_id = u.id
                    ORDER BY wm.joined_at ASC
                    LIMIT 1
                 ) AS membership ON TRUE
                 LEFT JOIN aiops.workspaces AS w ON w.id = membership.workspace_id
                 LEFT JOIN aiops.subscriptions AS s ON s.workspace_id = w.id
                 WHERE u.id = $1",
                &[&user_id],
            )
            .await
            .map_err(|err| WorkspaceError::Storage(err.to_string()))?
            .ok_or(WorkspaceError::UserNotFound)?;

        let username: String = row.get("username");
        let first_names: String = row.get("first_names");
        let last_names: String = row.get("last_names");
        let email: String = row.get("email");
        let email_verified: bool = row.get("email_verified");
        let avatar_url: String = row.get("avatar_url");
        let onboarding_raw: String = row.get("onboarding_status");
        let workspace_id: Option<Uuid> = row.get("workspace_id");
        let workspace_name: Option<String> = row.get("workspace_name");
        let workspace_slug: Option<String> = row.get("workspace_slug");
        let stored_plan_raw: String = row.get("stored_plan_tier");
        let subscription_status: String = row.get("subscription_status");
        let cancel_at_period_end: bool = row.get("cancel_at_period_end");
        let current_period_end: Option<DateTime<Utc>> = row.get("current_period_end");
        let grace_until: Option<DateTime<Utc>> = row.get("grace_until");

        let display_name = build_display_name(&first_names, &last_names);
        let plan_tier = resolve_effective_plan_tier(
            PlanTier::parse(&stored_plan_raw),
            &subscription_status,
            cancel_at_period_end,
            current_period_end,
            grace_until,
            Utc::now(),
        );
        let current_period_end =
            current_period_end.map(|dt| dt.to_rfc3339_opts(SecondsFormat::Millis, true));

        Ok(OnboardingStateResponse {
            user_id,
            username,
            display_name,
            email,
            email_verified,
            avatar_url,
            onboarding_status: OnboardingStatus::parse(&onboarding_raw),
            workspace_id,
            workspace_name,
            workspace_slug,
            plan_tier,
            subscription_status,
            cancel_at_period_end,
            current_period_end,
        })
    }

    pub async fn create_onboarding_workspace(
        &self,
        user_id: Uuid,
        name: &str,
        accept_legal: bool,
    ) -> Result<OnboardingStateResponse, WorkspaceError> {
        if !accept_legal {
            return Err(WorkspaceError::LegalNotAccepted);
        }
        let validated_name = validate_workspace_name(name)?;
        let base_slug = generate_workspace_slug(&validated_name);

        let mut client = self
            .pool
            .get()
            .await
            .map_err(|err| WorkspaceError::Storage(err.to_string()))?;
        let tx = client
            .transaction()
            .await
            .map_err(|err| WorkspaceError::Storage(err.to_string()))?;

        let user_row = tx
            .query_opt(
                "SELECT id FROM aiops.aiops_users WHERE id = $1 FOR UPDATE",
                &[&user_id],
            )
            .await
            .map_err(|err| WorkspaceError::Storage(err.to_string()))?;
        if user_row.is_none() {
            return Err(WorkspaceError::UserNotFound);
        }

        let existing_membership = tx
            .query_opt(
                "SELECT workspace_id FROM aiops.workspace_members WHERE user_id = $1 LIMIT 1",
                &[&user_id],
            )
            .await
            .map_err(|err| WorkspaceError::Storage(err.to_string()))?;
        if existing_membership.is_some() {
            return Err(WorkspaceError::WorkspaceAlreadyExists);
        }

        let workspace_id = Uuid::new_v4();
        let subscription_id = Uuid::new_v4();
        let mut candidate_slug = base_slug.clone();
        let mut inserted = false;

        for attempt in 0..8_u8 {
            if attempt > 0 {
                let raw_suffix = Uuid::new_v4().simple().to_string();
                candidate_slug = slug_with_suffix(&base_slug, &raw_suffix[..6]);
            }

            let exists = tx
                .query_opt(
                    "SELECT 1 FROM aiops.workspaces WHERE slug = $1",
                    &[&candidate_slug],
                )
                .await
                .map_err(|err| WorkspaceError::Storage(err.to_string()))?;
            if exists.is_some() {
                continue;
            }

            let insert_result = tx
                .execute(
                    "INSERT INTO aiops.workspaces (
                        id,
                        slug,
                        name,
                        owner_user_id,
                        plan_tier,
                        legal_accepted_at,
                        created_at,
                        updated_at
                     ) VALUES (
                        $1,
                        $2,
                        $3,
                        $4,
                        'FREE',
                        statement_timestamp(),
                        statement_timestamp(),
                        statement_timestamp()
                     )",
                    &[&workspace_id, &candidate_slug, &validated_name, &user_id],
                )
                .await;

            match insert_result {
                Ok(_) => {
                    inserted = true;
                    break;
                }
                Err(err) if err.code() == Some(&SqlState::UNIQUE_VIOLATION) => {
                    return Err(WorkspaceError::WorkspaceAlreadyExists);
                }
                Err(err) => return Err(WorkspaceError::Storage(err.to_string())),
            }
        }

        if !inserted {
            return Err(WorkspaceError::WorkspaceAlreadyExists);
        }

        tx.execute(
            "INSERT INTO aiops.workspace_members (workspace_id, user_id, role, joined_at)
             VALUES ($1, $2, 'ADMIN', statement_timestamp())",
            &[&workspace_id, &user_id],
        )
        .await
        .map_err(|err| WorkspaceError::Storage(err.to_string()))?;

        tx.execute(
            "INSERT INTO aiops.subscriptions (
                id,
                workspace_id,
                provider,
                plan_tier,
                status,
                created_at,
                updated_at
             ) VALUES (
                $1,
                $2,
                'none',
                'FREE',
                'ACTIVE',
                statement_timestamp(),
                statement_timestamp()
             )",
            &[&subscription_id, &workspace_id],
        )
        .await
        .map_err(|err| WorkspaceError::Storage(err.to_string()))?;

        tx.execute(
            "UPDATE aiops.aiops_users
             SET onboarding_status = 'PENDING_PLAN'
             WHERE id = $1",
            &[&user_id],
        )
        .await
        .map_err(|err| WorkspaceError::Storage(err.to_string()))?;

        tx.commit()
            .await
            .map_err(|err| WorkspaceError::Storage(err.to_string()))?;

        self.get_onboarding_state(user_id).await
    }

    pub async fn select_free_plan(
        &self,
        user_id: Uuid,
    ) -> Result<OnboardingStateResponse, WorkspaceError> {
        let mut client = self
            .pool
            .get()
            .await
            .map_err(|err| WorkspaceError::Storage(err.to_string()))?;
        let tx = client
            .transaction()
            .await
            .map_err(|err| WorkspaceError::Storage(err.to_string()))?;

        let user_row = tx
            .query_opt(
                "SELECT id FROM aiops.aiops_users WHERE id = $1 FOR UPDATE",
                &[&user_id],
            )
            .await
            .map_err(|err| WorkspaceError::Storage(err.to_string()))?;
        if user_row.is_none() {
            return Err(WorkspaceError::UserNotFound);
        }

        let workspace_row = tx
            .query_opt(
                "SELECT workspace_id
                 FROM aiops.workspace_members
                 WHERE user_id = $1
                 ORDER BY joined_at ASC
                 LIMIT 1",
                &[&user_id],
            )
            .await
            .map_err(|err| WorkspaceError::Storage(err.to_string()))?
            .ok_or(WorkspaceError::WorkspaceNotFound)?;

        let workspace_id: Uuid = workspace_row.get("workspace_id");

        tx.execute(
            "UPDATE aiops.workspaces
             SET plan_tier = 'FREE',
                 onboarding_completed_at = COALESCE(onboarding_completed_at, statement_timestamp()),
                 updated_at = statement_timestamp()
             WHERE id = $1",
            &[&workspace_id],
        )
        .await
        .map_err(|err| WorkspaceError::Storage(err.to_string()))?;

        let subscription_id = Uuid::new_v4();
        tx.execute(
            "INSERT INTO aiops.subscriptions (
                id,
                workspace_id,
                provider,
                plan_tier,
                status,
                created_at,
                updated_at
             ) VALUES (
                $1,
                $2,
                'none',
                'FREE',
                'ACTIVE',
                statement_timestamp(),
                statement_timestamp()
             )
             ON CONFLICT (workspace_id) DO UPDATE
             SET plan_tier = 'FREE',
                 status = 'ACTIVE',
                 cancel_at_period_end = FALSE,
                 updated_at = statement_timestamp()",
            &[&subscription_id, &workspace_id],
        )
        .await
        .map_err(|err| WorkspaceError::Storage(err.to_string()))?;

        tx.execute(
            "UPDATE aiops.aiops_users
             SET onboarding_status = 'ACTIVE'
             WHERE id = $1",
            &[&user_id],
        )
        .await
        .map_err(|err| WorkspaceError::Storage(err.to_string()))?;

        tx.commit()
            .await
            .map_err(|err| WorkspaceError::Storage(err.to_string()))?;

        self.get_onboarding_state(user_id).await
    }
}

fn build_display_name(first_names: &str, last_names: &str) -> Option<String> {
    let first = first_names.trim();
    let last = last_names.trim();
    match (first.is_empty(), last.is_empty()) {
        (true, true) => None,
        (false, true) => Some(first.to_owned()),
        (true, false) => Some(last.to_owned()),
        (false, false) => Some(format!("{first} {last}")),
    }
}
