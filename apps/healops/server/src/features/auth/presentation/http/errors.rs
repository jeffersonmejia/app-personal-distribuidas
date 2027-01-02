use axum::{
    Json,
    http::{StatusCode, header},
    response::{IntoResponse, Response},
};
use serde::Serialize;
use uuid::Uuid;

use crate::features::auth::domain::AuthError;

use super::helpers::{AUTH_PATH, CORRELATION_HEADER, set_header};

#[derive(Serialize)]
struct ApiProblem {
    #[serde(rename = "type")]
    problem_type: &'static str,
    title: &'static str,
    status: u16,
    code: &'static str,
    detail: &'static str,
    instance: String,
    #[serde(rename = "correlationId")]
    correlation_id: Uuid,
}

#[derive(Clone, Copy)]
pub(super) struct ApiError {
    status: StatusCode,
    code: &'static str,
    title: &'static str,
    detail: &'static str,
    correlation_id: Uuid,
}

impl ApiError {
    pub(super) fn bad_request(correlation_id: Uuid) -> Self {
        Self::new(
            StatusCode::BAD_REQUEST,
            "INVALID_REQUEST",
            "Invalid request",
            "The request does not satisfy the required input constraints.",
            correlation_id,
        )
    }

    pub(super) fn authentication_required(correlation_id: Uuid) -> Self {
        Self::new(
            StatusCode::UNAUTHORIZED,
            "AUTHENTICATION_REQUIRED",
            "Authentication required",
            "A valid access token is required.",
            correlation_id,
        )
    }

    pub(super) fn invalid_authentication(correlation_id: Uuid) -> Self {
        Self::new(
            StatusCode::UNAUTHORIZED,
            "INVALID_AUTHENTICATION",
            "Authentication failed",
            "The supplied credentials or refresh token are invalid.",
            correlation_id,
        )
    }

    pub(super) fn forbidden(correlation_id: Uuid) -> Self {
        Self::new(
            StatusCode::FORBIDDEN,
            "ACCESS_DENIED",
            "Access denied",
            "The actor is not allowed to perform this operation.",
            correlation_id,
        )
    }

    pub(super) fn not_found(correlation_id: Uuid) -> Self {
        Self::new(
            StatusCode::NOT_FOUND,
            "NOT_FOUND",
            "Not found",
            "The requested resource was not found.",
            correlation_id,
        )
    }

    pub(super) fn from_auth(error: AuthError, correlation_id: Uuid) -> Self {
        match error {
            AuthError::BootstrapRejected => Self::new(
                StatusCode::FORBIDDEN,
                "BOOTSTRAP_REJECTED",
                "Bootstrap rejected",
                "The bootstrap authorization was rejected.",
                correlation_id,
            ),
            AuthError::InvalidCredentials | AuthError::InvalidRefreshToken => {
                Self::invalid_authentication(correlation_id)
            }
            AuthError::BootstrapAlreadyUsed => Self::new(
                StatusCode::CONFLICT,
                "BOOTSTRAP_ALREADY_USED",
                "Bootstrap already used",
                "The initial administrator has already been created.",
                correlation_id,
            ),
            AuthError::UserAlreadyExists => Self::new(
                StatusCode::CONFLICT,
                "USERNAME_ALREADY_EXISTS",
                "Username already exists",
                "A user with the supplied username already exists.",
                correlation_id,
            ),
            AuthError::LastActiveAdministrator => Self::new(
                StatusCode::CONFLICT,
                "LAST_ADMINISTRATOR_PROTECTED",
                "Last administrator is protected",
                "The last active administrator cannot be deactivated.",
                correlation_id,
            ),
            AuthError::LastActiveDeveloper => Self::new(
                StatusCode::CONFLICT,
                "LAST_DEVELOPER_PROTECTED",
                "Last developer is protected",
                "The last active developer cannot be demoted or deactivated.",
                correlation_id,
            ),
            AuthError::CannotDeactivateSelf => Self::new(
                StatusCode::CONFLICT,
                "CANNOT_DEACTIVATE_SELF",
                "Cannot deactivate own account",
                "You cannot deactivate your own active account.",
                correlation_id,
            ),
            AuthError::CannotRemoveOwnManagement => Self::new(
                StatusCode::CONFLICT,
                "CANNOT_REMOVE_OWN_MANAGEMENT",
                "Cannot remove own management permission",
                "You cannot remove the management module from your own account.",
                correlation_id,
            ),
            AuthError::CannotModifyDeveloperRole => Self::new(
                StatusCode::CONFLICT,
                "CANNOT_MODIFY_DEVELOPER_ROLE",
                "Developer role is protected",
                "The developer role always retains full platform access.",
                correlation_id,
            ),
            AuthError::InvalidModulePermissions => Self::new(
                StatusCode::BAD_REQUEST,
                "INVALID_MODULE_PERMISSIONS",
                "Invalid module permissions",
                "One or more module keys are invalid.",
                correlation_id,
            ),
            AuthError::InvalidPassword | AuthError::InvalidUsername => {
                Self::bad_request(correlation_id)
            }
            AuthError::BootstrapUnavailable => Self::new(
                StatusCode::SERVICE_UNAVAILABLE,
                "BOOTSTRAP_UNAVAILABLE",
                "Bootstrap unavailable",
                "Bootstrap authorization is not configured.",
                correlation_id,
            ),
            AuthError::UserNotFound => Self::new(
                StatusCode::NOT_FOUND,
                "USER_NOT_FOUND",
                "User not found",
                "The requested user does not exist.",
                correlation_id,
            ),
            AuthError::Storage => Self::new(
                StatusCode::SERVICE_UNAVAILABLE,
                "SERVICE_UNAVAILABLE",
                "Service unavailable",
                "The request could not be completed.",
                correlation_id,
            ),
            AuthError::Token => Self::new(
                StatusCode::INTERNAL_SERVER_ERROR,
                "INTERNAL_ERROR",
                "Internal server error",
                "The request could not be completed.",
                correlation_id,
            ),
        }
    }

    pub(super) fn from_auth_middleware(error: AuthError, correlation_id: Uuid) -> Self {
        if error == AuthError::Storage {
            Self::from_auth(error, correlation_id)
        } else {
            Self::authentication_required(correlation_id)
        }
    }

    fn new(
        status: StatusCode,
        code: &'static str,
        title: &'static str,
        detail: &'static str,
        correlation_id: Uuid,
    ) -> Self {
        Self {
            status,
            code,
            title,
            detail,
            correlation_id,
        }
    }
}

impl IntoResponse for ApiError {
    fn into_response(self) -> Response {
        let status = self.status;
        let body = ApiProblem {
            problem_type: "about:blank",
            title: self.title,
            status: status.as_u16(),
            code: self.code,
            detail: self.detail,
            instance: AUTH_PATH.to_owned(),
            correlation_id: self.correlation_id,
        };
        let mut response = (
            status,
            [(header::CONTENT_TYPE, "application/problem+json")],
            Json(body),
        )
            .into_response();
        set_header(
            &mut response,
            CORRELATION_HEADER,
            &self.correlation_id.to_string(),
        );
        response
    }
}
