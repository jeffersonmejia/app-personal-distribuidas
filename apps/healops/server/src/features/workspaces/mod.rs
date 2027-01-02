pub mod domain;
pub mod postgres;
pub mod presentation;
pub mod quota;

pub use domain::{
    CreateWorkspaceRequest, GatedFeature, OnboardingStateResponse, PlanLimits, PlanQuotaSummary,
    WorkspaceError, WorkspaceUsage, generate_workspace_slug, is_valid_workspace_slug,
    slug_with_suffix, validate_workspace_name,
};
pub use postgres::PostgresWorkspaceRepository;
pub use presentation::{WorkspacesHttpState, router};
pub use quota::{
    QuotaGuard, evaluate_application_quota, evaluate_custom_rule_quota, evaluate_feature_access,
    evaluate_lab_execution, evaluate_service_quota, resolve_effective_plan_tier,
};
