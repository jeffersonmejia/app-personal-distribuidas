use std::collections::{BTreeMap, BTreeSet};

use serde::Serialize;
use uuid::Uuid;

use crate::features::agents::{
    commands::domain::RecoveryAction,
    identity::domain::{IncidentId, TargetId},
};

pub const DEFAULT_MAX_RESTARTS_PER_INCIDENT: u8 = 2;
pub const DEFAULT_MAX_RETRIES: u8 = 3;
pub const DEFAULT_COOLDOWN_SECONDS: u64 = 60;

#[derive(Clone, Copy, Debug, Eq, PartialEq, Serialize)]
pub struct PolicyLimits {
    max_restarts_per_incident: u8,
    max_retries: u8,
    cooldown_seconds: u64,
}

impl PolicyLimits {
    pub fn new(
        max_restarts_per_incident: u8,
        max_retries: u8,
        cooldown_seconds: u64,
    ) -> Result<Self, PolicyDenial> {
        if max_restarts_per_incident > DEFAULT_MAX_RESTARTS_PER_INCIDENT {
            return Err(PolicyDenial::RestartLimitExceedsMaximum);
        }
        if max_retries > DEFAULT_MAX_RETRIES {
            return Err(PolicyDenial::RetryLimitExceedsMaximum);
        }
        if cooldown_seconds == 0 {
            return Err(PolicyDenial::CooldownMustBePositive);
        }

        Ok(Self {
            max_restarts_per_incident,
            max_retries,
            cooldown_seconds,
        })
    }

    pub const fn defaults() -> Self {
        Self {
            max_restarts_per_incident: DEFAULT_MAX_RESTARTS_PER_INCIDENT,
            max_retries: DEFAULT_MAX_RETRIES,
            cooldown_seconds: DEFAULT_COOLDOWN_SECONDS,
        }
    }

    pub const fn max_restarts_per_incident(self) -> u8 {
        self.max_restarts_per_incident
    }

    pub const fn max_retries(self) -> u8 {
        self.max_retries
    }

    pub const fn cooldown_seconds(self) -> u64 {
        self.cooldown_seconds
    }
}

impl Default for PolicyLimits {
    fn default() -> Self {
        Self::defaults()
    }
}

#[derive(Clone, Debug, Eq, PartialEq, Serialize)]
pub struct HumanApproval {
    approval_id: Uuid,
    approver_id: Uuid,
    target_id: TargetId,
    incident_id: IncidentId,
    action: RecoveryAction,
    issued_at_unix_ms: u64,
    expires_at_unix_ms: u64,
}

impl HumanApproval {
    #[allow(clippy::too_many_arguments)]
    pub fn new(
        approval_id: Uuid,
        approver_id: Uuid,
        target_id: TargetId,
        incident_id: IncidentId,
        action: RecoveryAction,
        issued_at_unix_ms: u64,
        expires_at_unix_ms: u64,
    ) -> Result<Self, PolicyDenial> {
        if approval_id.is_nil()
            || approver_id.is_nil()
            || target_id.is_nil()
            || incident_id.is_nil()
        {
            return Err(PolicyDenial::InvalidApprovalIdentity);
        }
        if issued_at_unix_ms >= expires_at_unix_ms {
            return Err(PolicyDenial::InvalidApprovalWindow);
        }

        Ok(Self {
            approval_id,
            approver_id,
            target_id,
            incident_id,
            action,
            issued_at_unix_ms,
            expires_at_unix_ms,
        })
    }

    fn matches(&self, context: &ActionContext, now_unix_ms: u64) -> bool {
        self.target_id == context.target_id
            && self.incident_id == context.incident_id
            && self.action == context.action
            && self.issued_at_unix_ms <= now_unix_ms
            && now_unix_ms < self.expires_at_unix_ms
    }
}

#[derive(Clone, Copy, Debug, Eq, PartialEq)]
pub struct ActionContext {
    pub target_id: TargetId,
    pub incident_id: IncidentId,
    pub action: RecoveryAction,
    pub restarts_for_incident: u8,
    pub retries_for_action: u8,
    pub is_retry: bool,
    pub last_restart_at_unix_ms: Option<u64>,
    pub evidence_available: bool,
    pub audit_available: bool,
    pub model_required: bool,
    pub model_eligible: bool,
    pub now_unix_ms: u64,
}

#[derive(Clone, Copy, Debug, Eq, PartialEq)]
pub enum ActionDecision {
    Denied(PolicyDenial),
    RequiresHumanApproval,
    PermittedForOrchestration,
}

#[derive(Clone, Copy, Debug, Eq, PartialEq, thiserror::Error)]
pub enum PolicyDenial {
    #[error("recovery policy is disabled")]
    PolicyDisabled,
    #[error("target is not allowlisted")]
    TargetNotAllowlisted,
    #[error("action is not allowlisted for the target")]
    ActionNotAllowlisted,
    #[error("incident evidence is unavailable")]
    EvidenceUnavailable,
    #[error("required audit storage is unavailable")]
    AuditUnavailable,
    #[error("the required model is not eligible")]
    ModelNotEligible,
    #[error("restart count reached the per-incident limit")]
    RestartLimitReached,
    #[error("retry count reached the action limit")]
    RetryLimitReached,
    #[error("configured restart limit exceeds the required maximum")]
    RestartLimitExceedsMaximum,
    #[error("configured retry limit exceeds the required maximum")]
    RetryLimitExceedsMaximum,
    #[error("cooldown must be positive")]
    CooldownMustBePositive,
    #[error("restart cooldown is still active")]
    CooldownActive,
    #[error("approval identity is invalid")]
    InvalidApprovalIdentity,
    #[error("approval validity window is invalid")]
    InvalidApprovalWindow,
    #[error("approval does not match this target, incident, action, or time")]
    ApprovalDoesNotMatch,
}

#[derive(Clone, Debug, Eq, PartialEq, Serialize)]
pub struct RecoveryPolicy {
    version: u64,
    enabled: bool,
    allowed_actions: BTreeMap<TargetId, BTreeSet<RecoveryAction>>,
    human_approval_actions: BTreeSet<RecoveryAction>,
    limits: PolicyLimits,
}

impl RecoveryPolicy {
    /// Creates a closed policy. No target/action is allowed and actuation stays off.
    pub fn disabled(version: u64) -> Self {
        Self {
            version,
            enabled: false,
            allowed_actions: BTreeMap::new(),
            human_approval_actions: BTreeSet::from([RecoveryAction::RestartApprovedContainer]),
            limits: PolicyLimits::default(),
        }
    }

    pub fn configured(
        version: u64,
        enabled: bool,
        allowed_actions: BTreeMap<TargetId, BTreeSet<RecoveryAction>>,
        human_approval_actions: BTreeSet<RecoveryAction>,
        limits: PolicyLimits,
    ) -> Self {
        Self {
            version,
            enabled,
            allowed_actions,
            human_approval_actions,
            limits,
        }
    }

    pub const fn version(&self) -> u64 {
        self.version
    }

    pub const fn is_enabled(&self) -> bool {
        self.enabled
    }

    pub const fn limits(&self) -> PolicyLimits {
        self.limits
    }

    pub fn is_action_allowlisted(&self, target_id: TargetId, action: RecoveryAction) -> bool {
        self.enabled
            && self
                .allowed_actions
                .get(&target_id)
                .is_some_and(|actions| actions.contains(&action))
    }

    pub fn decide(
        &self,
        context: &ActionContext,
        approval: Option<&HumanApproval>,
    ) -> ActionDecision {
        if !self.enabled {
            return ActionDecision::Denied(PolicyDenial::PolicyDisabled);
        }
        let Some(allowed_actions) = self.allowed_actions.get(&context.target_id) else {
            return ActionDecision::Denied(PolicyDenial::TargetNotAllowlisted);
        };
        if !allowed_actions.contains(&context.action) {
            return ActionDecision::Denied(PolicyDenial::ActionNotAllowlisted);
        }
        if !context.evidence_available {
            return ActionDecision::Denied(PolicyDenial::EvidenceUnavailable);
        }
        if !context.audit_available {
            return ActionDecision::Denied(PolicyDenial::AuditUnavailable);
        }
        if context.model_required && !context.model_eligible {
            return ActionDecision::Denied(PolicyDenial::ModelNotEligible);
        }
        if context.action == RecoveryAction::RestartApprovedContainer
            && context.restarts_for_incident >= self.limits.max_restarts_per_incident
        {
            return ActionDecision::Denied(PolicyDenial::RestartLimitReached);
        }
        if context.is_retry && context.retries_for_action >= self.limits.max_retries {
            return ActionDecision::Denied(PolicyDenial::RetryLimitReached);
        }
        if context.action == RecoveryAction::RestartApprovedContainer
            && context.last_restart_at_unix_ms.is_some_and(|last_restart| {
                context.now_unix_ms.saturating_sub(last_restart)
                    < self.limits.cooldown_seconds.saturating_mul(1_000)
            })
        {
            return ActionDecision::Denied(PolicyDenial::CooldownActive);
        }
        if self.human_approval_actions.contains(&context.action) {
            let Some(approval) = approval else {
                return ActionDecision::RequiresHumanApproval;
            };
            if !approval.matches(context, context.now_unix_ms) {
                return ActionDecision::Denied(PolicyDenial::ApprovalDoesNotMatch);
            }
        }

        // This permits orchestration policy checks only; it does not execute an action.
        ActionDecision::PermittedForOrchestration
    }
}

#[cfg(test)]
mod tests {
    use std::collections::{BTreeMap, BTreeSet};

    use super::{
        ActionContext, ActionDecision, HumanApproval, PolicyDenial, PolicyLimits, RecoveryPolicy,
    };
    use crate::features::agents::{
        commands::domain::RecoveryAction,
        identity::domain::{IncidentId, TargetId},
    };
    use uuid::Uuid;

    fn ids() -> (TargetId, IncidentId) {
        (
            TargetId::from_uuid(Uuid::from_u128(1)),
            IncidentId::from_uuid(Uuid::from_u128(2)),
        )
    }

    fn context(target_id: TargetId, incident_id: IncidentId) -> ActionContext {
        ActionContext {
            target_id,
            incident_id,
            action: RecoveryAction::RestartApprovedContainer,
            restarts_for_incident: 0,
            retries_for_action: 0,
            is_retry: false,
            last_restart_at_unix_ms: None,
            evidence_available: true,
            audit_available: true,
            model_required: false,
            model_eligible: false,
            now_unix_ms: 100,
        }
    }

    fn enabled_policy(target: TargetId) -> RecoveryPolicy {
        RecoveryPolicy::configured(
            7,
            true,
            BTreeMap::from([(
                target,
                BTreeSet::from([RecoveryAction::RestartApprovedContainer]),
            )]),
            BTreeSet::from([RecoveryAction::RestartApprovedContainer]),
            PolicyLimits::default(),
        )
    }

    fn approval(target: TargetId, incident: IncidentId) -> HumanApproval {
        HumanApproval::new(
            Uuid::from_u128(3),
            Uuid::from_u128(4),
            target,
            incident,
            RecoveryAction::RestartApprovedContainer,
            90,
            200,
        )
        .expect("valid approval fixture")
    }

    #[test]
    fn disabled_policy_denies_every_action() {
        let (target, incident) = ids();
        assert_eq!(
            RecoveryPolicy::disabled(1).decide(&context(target, incident), None),
            ActionDecision::Denied(PolicyDenial::PolicyDisabled)
        );
    }

    #[test]
    fn allowlist_is_closed_by_target_and_action() {
        let (target, incident) = ids();
        let policy = enabled_policy(target);
        let mut other_target = context(TargetId::from_uuid(Uuid::from_u128(8)), incident);
        assert_eq!(
            policy.decide(&other_target, Some(&approval(target, incident))),
            ActionDecision::Denied(PolicyDenial::TargetNotAllowlisted)
        );

        other_target = context(target, incident);
        other_target.action = RecoveryAction::Inspect;
        assert_eq!(
            policy.decide(&other_target, None),
            ActionDecision::Denied(PolicyDenial::ActionNotAllowlisted)
        );
    }

    #[test]
    fn evidence_audit_and_model_eligibility_are_mandatory_when_applicable() {
        let (target, incident) = ids();
        let policy = enabled_policy(target);
        let approval = approval(target, incident);
        let mut request = context(target, incident);

        request.evidence_available = false;
        assert_eq!(
            policy.decide(&request, Some(&approval)),
            ActionDecision::Denied(PolicyDenial::EvidenceUnavailable)
        );
        request.evidence_available = true;
        request.audit_available = false;
        assert_eq!(
            policy.decide(&request, Some(&approval)),
            ActionDecision::Denied(PolicyDenial::AuditUnavailable)
        );
        request.audit_available = true;
        request.model_required = true;
        assert_eq!(
            policy.decide(&request, Some(&approval)),
            ActionDecision::Denied(PolicyDenial::ModelNotEligible)
        );
    }

    #[test]
    fn critical_action_waits_for_matching_live_human_approval() {
        let (target, incident) = ids();
        let policy = enabled_policy(target);
        let request = context(target, incident);
        assert_eq!(
            policy.decide(&request, None),
            ActionDecision::RequiresHumanApproval
        );
        assert_eq!(
            policy.decide(&request, Some(&approval(target, incident))),
            ActionDecision::PermittedForOrchestration
        );
        assert_eq!(
            policy.decide(
                &request,
                Some(&approval(target, IncidentId::from_uuid(Uuid::from_u128(9))))
            ),
            ActionDecision::Denied(PolicyDenial::ApprovalDoesNotMatch)
        );
    }

    #[test]
    fn expired_approval_and_exhausted_limits_are_denied() {
        let (target, incident) = ids();
        let policy = enabled_policy(target);
        let mut request = context(target, incident);
        request.now_unix_ms = 200;
        assert_eq!(
            policy.decide(&request, Some(&approval(target, incident))),
            ActionDecision::Denied(PolicyDenial::ApprovalDoesNotMatch)
        );

        request.now_unix_ms = 100;
        request.restarts_for_incident = 2;
        assert_eq!(
            policy.decide(&request, Some(&approval(target, incident))),
            ActionDecision::Denied(PolicyDenial::RestartLimitReached)
        );
    }

    #[test]
    fn limits_cannot_exceed_project_maxima() {
        assert_eq!(
            PolicyLimits::new(3, 1, 60),
            Err(PolicyDenial::RestartLimitExceedsMaximum)
        );
        assert_eq!(
            PolicyLimits::new(2, 4, 60),
            Err(PolicyDenial::RetryLimitExceedsMaximum)
        );
        assert_eq!(
            PolicyLimits::new(2, 3, 0),
            Err(PolicyDenial::CooldownMustBePositive)
        );
    }

    #[test]
    fn cooldown_applies_to_restarts_and_retry_limit_only_to_retries() {
        let (target, incident) = ids();
        let policy = enabled_policy(target);
        let approval = HumanApproval::new(
            Uuid::from_u128(3),
            Uuid::from_u128(4),
            target,
            incident,
            RecoveryAction::RestartApprovedContainer,
            90_000,
            200_000,
        )
        .expect("valid approval fixture");
        let mut request = context(target, incident);
        request.now_unix_ms = 100_000;
        request.last_restart_at_unix_ms = Some(50_000);
        assert_eq!(
            policy.decide(&request, Some(&approval)),
            ActionDecision::Denied(PolicyDenial::CooldownActive)
        );

        request.now_unix_ms = 110_000;
        request.is_retry = true;
        request.retries_for_action = 3;
        assert_eq!(
            policy.decide(&request, Some(&approval)),
            ActionDecision::Denied(PolicyDenial::RetryLimitReached)
        );
        request.is_retry = false;
        request.retries_for_action = 0;
        assert_eq!(
            policy.decide(&request, Some(&approval)),
            ActionDecision::PermittedForOrchestration
        );
    }
}
