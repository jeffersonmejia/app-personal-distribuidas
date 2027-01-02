use chrono::{DateTime, SecondsFormat, Utc};
use deadpool_postgres::Pool;
use uuid::Uuid;

use crate::features::workspaces::domain::{
    GatedFeature, OnboardingStatus, PlanLimits, PlanQuotaSummary, PlanTier, WorkspaceAccessState,
    WorkspaceError, WorkspaceUsage,
};

/// Evaluates the effective plan tier from persisted workspace + subscription state.
///
/// Never trusts JWT claims; degrades `PRO` subscriptions to `FREE` whenever a
/// `CANCELLED` or `PAST_DUE` subscription has passed its `current_period_end`
/// or `grace_until`, or when the subscription is `SUSPENDED`, `EXPIRED`, or
/// `APPROVAL_PENDING`.
pub fn resolve_effective_plan_tier(
    stored_plan_tier: PlanTier,
    subscription_status: &str,
    cancel_at_period_end: bool,
    current_period_end: Option<DateTime<Utc>>,
    grace_until: Option<DateTime<Utc>>,
    now: DateTime<Utc>,
) -> PlanTier {
    if stored_plan_tier == PlanTier::Free {
        return PlanTier::Free;
    }

    match subscription_status.trim().to_ascii_uppercase().as_str() {
        "ACTIVE" => {
            if cancel_at_period_end && current_period_end.is_some_and(|end| end <= now) {
                PlanTier::Free
            } else {
                PlanTier::Pro
            }
        }
        "CANCELLED" => {
            if current_period_end.is_some_and(|end| end > now) {
                PlanTier::Pro
            } else {
                PlanTier::Free
            }
        }
        "PAST_DUE" => {
            if let Some(grace) = grace_until {
                if grace > now {
                    PlanTier::Pro
                } else {
                    PlanTier::Free
                }
            } else if current_period_end.is_some_and(|end| end > now) {
                PlanTier::Pro
            } else {
                PlanTier::Free
            }
        }
        "SUSPENDED" | "EXPIRED" | "APPROVAL_PENDING" => PlanTier::Free,
        _ => PlanTier::Free,
    }
}

pub fn evaluate_application_quota(
    plan_tier: PlanTier,
    current_count: u32,
) -> Result<(), WorkspaceError> {
    let limits = PlanLimits::for_tier(plan_tier);
    if current_count >= limits.max_applications {
        return Err(WorkspaceError::QuotaExceeded {
            resource: "applications",
            limit: limits.max_applications,
            current: current_count,
            plan_tier,
        });
    }
    Ok(())
}

pub fn evaluate_service_quota(
    plan_tier: PlanTier,
    current_count: u32,
) -> Result<(), WorkspaceError> {
    let limits = PlanLimits::for_tier(plan_tier);
    if current_count >= limits.max_services {
        return Err(WorkspaceError::QuotaExceeded {
            resource: "services",
            limit: limits.max_services,
            current: current_count,
            plan_tier,
        });
    }
    Ok(())
}

pub fn evaluate_custom_rule_quota(
    plan_tier: PlanTier,
    current_count: u32,
) -> Result<(), WorkspaceError> {
    let limits = PlanLimits::for_tier(plan_tier);
    if let Some(max_rules) = limits.max_custom_rules
        && current_count >= max_rules
    {
        return Err(WorkspaceError::QuotaExceeded {
            resource: "custom_rules",
            limit: max_rules,
            current: current_count,
            plan_tier,
        });
    }
    Ok(())
}

pub fn evaluate_lab_execution(
    plan_tier: PlanTier,
    vus: u32,
    is_chaos: bool,
) -> Result<(), WorkspaceError> {
    let limits = PlanLimits::for_tier(plan_tier);
    if is_chaos && !limits.chaos_lab_enabled {
        return Err(WorkspaceError::LabQuotaExceeded {
            detail: "Chaos engineering experiments require the Pro plan.".to_owned(),
            plan_tier,
        });
    }
    if vus > limits.max_lab_vus {
        return Err(WorkspaceError::LabQuotaExceeded {
            detail: format!(
                "Requested {vus} VUs exceeds the limit of {} VUs for the {} plan.",
                limits.max_lab_vus,
                plan_tier.as_str()
            ),
            plan_tier,
        });
    }
    Ok(())
}

pub fn evaluate_feature_access(
    plan_tier: PlanTier,
    feature: GatedFeature,
) -> Result<(), WorkspaceError> {
    let limits = PlanLimits::for_tier(plan_tier);
    if !feature.is_enabled(&limits) {
        return Err(WorkspaceError::FeatureNotAvailable { feature, plan_tier });
    }
    Ok(())
}

#[derive(Clone)]
pub struct QuotaGuard {
    pool: Pool,
}

impl QuotaGuard {
    pub fn new(pool: Pool) -> Self {
        Self { pool }
    }

    pub async fn resolve_user_access(
        &self,
        user_id: Uuid,
    ) -> Result<WorkspaceAccessState, WorkspaceError> {
        let client = self
            .pool
            .get()
            .await
            .map_err(|err| WorkspaceError::Storage(err.to_string()))?;

        let row = client
            .query_opt(
                "SELECT
                    u.id AS user_id,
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

        let onboarding_raw: String = row.get("onboarding_status");
        let workspace_id: Option<Uuid> = row.get("workspace_id");
        let workspace_name: Option<String> = row.get("workspace_name");
        let workspace_slug: Option<String> = row.get("workspace_slug");
        let stored_plan_raw: String = row.get("stored_plan_tier");
        let subscription_status: String = row.get("subscription_status");
        let cancel_at_period_end: bool = row.get("cancel_at_period_end");
        let current_period_end: Option<DateTime<Utc>> = row.get("current_period_end");
        let grace_until: Option<DateTime<Utc>> = row.get("grace_until");

        let effective_plan = resolve_effective_plan_tier(
            PlanTier::parse(&stored_plan_raw),
            &subscription_status,
            cancel_at_period_end,
            current_period_end,
            grace_until,
            Utc::now(),
        );

        let current_period_end_unix_ms =
            current_period_end.and_then(|dt| u64::try_from(dt.timestamp_millis()).ok());

        Ok(WorkspaceAccessState {
            user_id,
            workspace_id,
            workspace_name,
            workspace_slug,
            onboarding_status: OnboardingStatus::parse(&onboarding_raw),
            plan_tier: effective_plan,
            subscription_status,
            cancel_at_period_end,
            current_period_end_unix_ms,
        })
    }

    pub async fn require_active_dashboard_access(
        &self,
        user_id: Uuid,
    ) -> Result<WorkspaceAccessState, WorkspaceError> {
        let access = self.resolve_user_access(user_id).await?;
        if access.onboarding_status != OnboardingStatus::Active {
            return Err(WorkspaceError::OnboardingIncomplete {
                current_status: access.onboarding_status,
            });
        }
        Ok(access)
    }

    pub async fn resolve_workspace_plan(
        &self,
        workspace_id: Uuid,
    ) -> Result<PlanTier, WorkspaceError> {
        let client = self
            .pool
            .get()
            .await
            .map_err(|err| WorkspaceError::Storage(err.to_string()))?;

        let row = client
            .query_opt(
                "SELECT
                    COALESCE(s.plan_tier, w.plan_tier, 'FREE') AS stored_plan_tier,
                    COALESCE(s.status, 'ACTIVE') AS subscription_status,
                    COALESCE(s.cancel_at_period_end, FALSE) AS cancel_at_period_end,
                    s.current_period_end,
                    s.grace_until
                 FROM aiops.workspaces AS w
                 LEFT JOIN aiops.subscriptions AS s ON s.workspace_id = w.id
                 WHERE w.id = $1",
                &[&workspace_id],
            )
            .await
            .map_err(|err| WorkspaceError::Storage(err.to_string()))?
            .ok_or(WorkspaceError::WorkspaceNotFound)?;

        let stored_plan_raw: String = row.get("stored_plan_tier");
        let subscription_status: String = row.get("subscription_status");
        let cancel_at_period_end: bool = row.get("cancel_at_period_end");
        let current_period_end: Option<DateTime<Utc>> = row.get("current_period_end");
        let grace_until: Option<DateTime<Utc>> = row.get("grace_until");

        Ok(resolve_effective_plan_tier(
            PlanTier::parse(&stored_plan_raw),
            &subscription_status,
            cancel_at_period_end,
            current_period_end,
            grace_until,
            Utc::now(),
        ))
    }

    pub async fn check_can_create_application(
        &self,
        workspace_id: Uuid,
    ) -> Result<(), WorkspaceError> {
        let plan_tier = self.resolve_workspace_plan(workspace_id).await?;
        let client = self
            .pool
            .get()
            .await
            .map_err(|err| WorkspaceError::Storage(err.to_string()))?;

        let count: i64 = client
            .query_one(
                "SELECT COUNT(*)::BIGINT AS total
                 FROM aiops.supervised_applications
                 WHERE workspace_id = $1",
                &[&workspace_id],
            )
            .await
            .map_err(|err| WorkspaceError::Storage(err.to_string()))?
            .get("total");

        let current = u32::try_from(count.max(0)).unwrap_or(u32::MAX);
        evaluate_application_quota(plan_tier, current)
    }

    pub async fn check_can_create_service(&self, workspace_id: Uuid) -> Result<(), WorkspaceError> {
        let plan_tier = self.resolve_workspace_plan(workspace_id).await?;
        let client = self
            .pool
            .get()
            .await
            .map_err(|err| WorkspaceError::Storage(err.to_string()))?;

        let count: i64 = client
            .query_one(
                "SELECT COUNT(*)::BIGINT AS total
                 FROM aiops.supervised_application_services AS svc
                 INNER JOIN aiops.supervised_applications AS app
                    ON app.id = svc.application_id
                 WHERE app.workspace_id = $1",
                &[&workspace_id],
            )
            .await
            .map_err(|err| WorkspaceError::Storage(err.to_string()))?
            .get("total");

        let current = u32::try_from(count.max(0)).unwrap_or(u32::MAX);
        evaluate_service_quota(plan_tier, current)
    }

    pub async fn check_can_create_custom_rule(
        &self,
        workspace_id: Uuid,
    ) -> Result<(), WorkspaceError> {
        let plan_tier = self.resolve_workspace_plan(workspace_id).await?;
        let client = self
            .pool
            .get()
            .await
            .map_err(|err| WorkspaceError::Storage(err.to_string()))?;

        let count: i64 = client
            .query_one(
                "SELECT COUNT(*)::BIGINT AS total
                 FROM aiops.custom_rules
                 WHERE workspace_id = $1",
                &[&workspace_id],
            )
            .await
            .map_err(|err| WorkspaceError::Storage(err.to_string()))?
            .get("total");

        let current = u32::try_from(count.max(0)).unwrap_or(u32::MAX);
        evaluate_custom_rule_quota(plan_tier, current)
    }

    pub async fn check_lab_execution(
        &self,
        workspace_id: Uuid,
        vus: u32,
        is_chaos: bool,
    ) -> Result<(), WorkspaceError> {
        let plan_tier = self.resolve_workspace_plan(workspace_id).await?;
        evaluate_lab_execution(plan_tier, vus, is_chaos)
    }

    pub async fn check_feature_enabled(
        &self,
        workspace_id: Uuid,
        feature: GatedFeature,
    ) -> Result<(), WorkspaceError> {
        let plan_tier = self.resolve_workspace_plan(workspace_id).await?;
        evaluate_feature_access(plan_tier, feature)
    }

    pub async fn get_user_quota_summary(
        &self,
        user_id: Uuid,
    ) -> Result<PlanQuotaSummary, WorkspaceError> {
        let access = self.resolve_user_access(user_id).await?;
        let workspace_id = access
            .workspace_id
            .ok_or(WorkspaceError::WorkspaceNotFound)?;
        let workspace_name = access
            .workspace_name
            .unwrap_or_else(|| "Workspace".to_owned());
        let workspace_slug = access
            .workspace_slug
            .unwrap_or_else(|| "workspace".to_owned());

        let client = self
            .pool
            .get()
            .await
            .map_err(|err| WorkspaceError::Storage(err.to_string()))?;

        let row = client
            .query_one(
                "SELECT
                    (SELECT COUNT(*)::BIGINT FROM aiops.supervised_applications WHERE workspace_id = $1) AS apps_count,
                    (SELECT COUNT(*)::BIGINT
                     FROM aiops.supervised_application_services AS svc
                     INNER JOIN aiops.supervised_applications AS app ON app.id = svc.application_id
                     WHERE app.workspace_id = $1) AS services_count,
                    (SELECT COUNT(*)::BIGINT FROM aiops.custom_rules WHERE workspace_id = $1) AS rules_count",
                &[&workspace_id],
            )
            .await
            .map_err(|err| WorkspaceError::Storage(err.to_string()))?;

        let apps_count: i64 = row.get("apps_count");
        let services_count: i64 = row.get("services_count");
        let rules_count: i64 = row.get("rules_count");

        let current_period_end = access
            .current_period_end_unix_ms
            .and_then(|ms| i64::try_from(ms).ok())
            .and_then(DateTime::<Utc>::from_timestamp_millis)
            .map(|dt| dt.to_rfc3339_opts(SecondsFormat::Millis, true));

        Ok(PlanQuotaSummary {
            workspace_id,
            workspace_name,
            workspace_slug,
            plan_tier: access.plan_tier,
            subscription_status: access.subscription_status,
            cancel_at_period_end: access.cancel_at_period_end,
            current_period_end,
            limits: PlanLimits::for_tier(access.plan_tier),
            usage: WorkspaceUsage {
                applications_count: u32::try_from(apps_count.max(0)).unwrap_or(u32::MAX),
                services_count: u32::try_from(services_count.max(0)).unwrap_or(u32::MAX),
                custom_rules_count: u32::try_from(rules_count.max(0)).unwrap_or(u32::MAX),
            },
        })
    }
}

#[cfg(test)]
mod tests {
    use chrono::Duration;

    use super::*;

    #[test]
    fn free_plan_enforces_exact_resource_and_feature_limits() {
        assert!(evaluate_application_quota(PlanTier::Free, 0).is_ok());
        assert_eq!(
            evaluate_application_quota(PlanTier::Free, 1),
            Err(WorkspaceError::QuotaExceeded {
                resource: "applications",
                limit: 1,
                current: 1,
                plan_tier: PlanTier::Free,
            })
        );

        assert!(evaluate_service_quota(PlanTier::Free, 2).is_ok());
        assert_eq!(
            evaluate_service_quota(PlanTier::Free, 3),
            Err(WorkspaceError::QuotaExceeded {
                resource: "services",
                limit: 3,
                current: 3,
                plan_tier: PlanTier::Free,
            })
        );

        assert!(evaluate_custom_rule_quota(PlanTier::Free, 4).is_ok());
        assert_eq!(
            evaluate_custom_rule_quota(PlanTier::Free, 5),
            Err(WorkspaceError::QuotaExceeded {
                resource: "custom_rules",
                limit: 5,
                current: 5,
                plan_tier: PlanTier::Free,
            })
        );

        assert!(evaluate_lab_execution(PlanTier::Free, 50, false).is_ok());
        assert!(matches!(
            evaluate_lab_execution(PlanTier::Free, 51, false),
            Err(WorkspaceError::LabQuotaExceeded {
                plan_tier: PlanTier::Free,
                ..
            })
        ));
        assert!(matches!(
            evaluate_lab_execution(PlanTier::Free, 10, true),
            Err(WorkspaceError::LabQuotaExceeded {
                plan_tier: PlanTier::Free,
                ..
            })
        ));

        for feature in [
            GatedFeature::MlDiagnosis,
            GatedFeature::AutoRemediation,
            GatedFeature::TelegramAlerts,
        ] {
            assert_eq!(
                evaluate_feature_access(PlanTier::Free, feature),
                Err(WorkspaceError::FeatureNotAvailable {
                    feature,
                    plan_tier: PlanTier::Free,
                })
            );
        }
    }

    #[test]
    fn pro_plan_enforces_higher_limits_and_unlocks_gated_features() {
        assert!(evaluate_application_quota(PlanTier::Pro, 9).is_ok());
        assert_eq!(
            evaluate_application_quota(PlanTier::Pro, 10),
            Err(WorkspaceError::QuotaExceeded {
                resource: "applications",
                limit: 10,
                current: 10,
                plan_tier: PlanTier::Pro,
            })
        );

        assert!(evaluate_service_quota(PlanTier::Pro, 49).is_ok());
        assert_eq!(
            evaluate_service_quota(PlanTier::Pro, 50),
            Err(WorkspaceError::QuotaExceeded {
                resource: "services",
                limit: 50,
                current: 50,
                plan_tier: PlanTier::Pro,
            })
        );

        assert!(evaluate_custom_rule_quota(PlanTier::Pro, 10_000).is_ok());

        assert!(evaluate_lab_execution(PlanTier::Pro, 2_000, true).is_ok());
        assert!(matches!(
            evaluate_lab_execution(PlanTier::Pro, 2_001, false),
            Err(WorkspaceError::LabQuotaExceeded {
                plan_tier: PlanTier::Pro,
                ..
            })
        ));

        for feature in [
            GatedFeature::MlDiagnosis,
            GatedFeature::AutoRemediation,
            GatedFeature::TelegramAlerts,
        ] {
            assert!(evaluate_feature_access(PlanTier::Pro, feature).is_ok());
        }
    }

    #[test]
    fn expired_cancelled_or_past_due_subscriptions_degrade_to_free() {
        let now = Utc::now();
        let future = now + Duration::days(3);
        let past = now - Duration::minutes(1);

        assert_eq!(
            resolve_effective_plan_tier(PlanTier::Pro, "ACTIVE", false, None, None, now),
            PlanTier::Pro
        );
        assert_eq!(
            resolve_effective_plan_tier(PlanTier::Pro, "ACTIVE", true, Some(past), None, now),
            PlanTier::Free
        );
        assert_eq!(
            resolve_effective_plan_tier(PlanTier::Pro, "CANCELLED", true, Some(future), None, now),
            PlanTier::Pro
        );
        assert_eq!(
            resolve_effective_plan_tier(PlanTier::Pro, "CANCELLED", true, Some(past), None, now),
            PlanTier::Free
        );
        assert_eq!(
            resolve_effective_plan_tier(PlanTier::Pro, "CANCELLED", true, None, None, now),
            PlanTier::Free
        );
        assert_eq!(
            resolve_effective_plan_tier(
                PlanTier::Pro,
                "PAST_DUE",
                false,
                Some(past),
                Some(future),
                now
            ),
            PlanTier::Pro
        );
        assert_eq!(
            resolve_effective_plan_tier(
                PlanTier::Pro,
                "PAST_DUE",
                false,
                Some(future),
                Some(past),
                now
            ),
            PlanTier::Free
        );
        assert_eq!(
            resolve_effective_plan_tier(PlanTier::Pro, "PAST_DUE", false, Some(past), None, now),
            PlanTier::Free
        );
        assert_eq!(
            resolve_effective_plan_tier(PlanTier::Pro, "SUSPENDED", false, Some(future), None, now),
            PlanTier::Free
        );
        assert_eq!(
            resolve_effective_plan_tier(PlanTier::Pro, "EXPIRED", false, Some(future), None, now),
            PlanTier::Free
        );
        assert_eq!(
            resolve_effective_plan_tier(
                PlanTier::Pro,
                "APPROVAL_PENDING",
                false,
                Some(future),
                None,
                now
            ),
            PlanTier::Free
        );
        assert_eq!(
            resolve_effective_plan_tier(PlanTier::Free, "ACTIVE", false, Some(future), None, now),
            PlanTier::Free
        );
    }
}
