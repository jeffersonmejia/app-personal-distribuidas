use axum::{
    Json,
    extract::State,
    http::{HeaderMap, StatusCode, header},
    response::{IntoResponse, Response},
};
use uuid::Uuid;

use crate::features::auth::domain::AuthenticatedUser;

use super::{
    AuthHttpState,
    errors::ApiError,
    helpers::{correlation_id, json_with_correlation, set_header, validate_csrf},
    types::{
        CreateUserRequest, ManagedUserListResponse, ManagedUserResponse,
        RolePermissionsListResponse, RolePermissionsResponse, SetUserActiveRequest,
        UpdateUserPermissionsRequest, UpdateUserRoleRequest, parse_role, valid_username,
    },
};

pub(super) async fn list_users(State(state): State<AuthHttpState>, headers: HeaderMap) -> Response {
    let id = match correlation_id(&headers) {
        Ok(id) => id,
        Err(error) => return error.into_response(),
    };
    match state.api.list_users().await {
        Ok(users) => {
            let items = users.into_iter().map(ManagedUserResponse::from).collect();
            json_with_correlation(StatusCode::OK, ManagedUserListResponse { items }, id)
        }
        Err(error) => ApiError::from_auth(error, id).into_response(),
    }
}

pub(super) async fn create_user(
    State(state): State<AuthHttpState>,
    headers: HeaderMap,
    axum::Extension(actor): axum::Extension<AuthenticatedUser>,
    request: Result<Json<CreateUserRequest>, axum::extract::rejection::JsonRejection>,
) -> Response {
    let id = match correlation_id(&headers) {
        Ok(id) => id,
        Err(error) => return error.into_response(),
    };
    if let Err(error) = validate_csrf(&headers, id) {
        return error.into_response();
    }
    let Json(request) = match request {
        Ok(request) => request,
        Err(_) => return ApiError::bad_request(id).into_response(),
    };
    let Some(role) = parse_role(&request.role) else {
        return ApiError::bad_request(id).into_response();
    };
    if !valid_username(&request.username) || !(14..=72).contains(&request.password.len()) {
        return ApiError::bad_request(id).into_response();
    }
    match state
        .api
        .create_user(&request.username, &request.password, role, actor.id, id)
        .await
    {
        Ok(user) => {
            let response_body = ManagedUserResponse::from(user);
            let user_id = response_body.id;
            let mut response = json_with_correlation(StatusCode::CREATED, response_body, id);
            set_header(
                &mut response,
                header::LOCATION.as_str(),
                &format!("/api/v1/auth/users/{user_id}"),
            );
            response
        }
        Err(error) => ApiError::from_auth(error, id).into_response(),
    }
}

pub(super) async fn deactivate_user(
    State(state): State<AuthHttpState>,
    headers: HeaderMap,
    axum::Extension(actor): axum::Extension<AuthenticatedUser>,
    user_id: Result<axum::extract::Path<Uuid>, axum::extract::rejection::PathRejection>,
) -> Response {
    let id = match correlation_id(&headers) {
        Ok(id) => id,
        Err(error) => return error.into_response(),
    };
    if let Err(error) = validate_csrf(&headers, id) {
        return error.into_response();
    }
    let axum::extract::Path(user_id) = match user_id {
        Ok(user_id) => user_id,
        Err(_) => return ApiError::bad_request(id).into_response(),
    };
    match state.api.deactivate_user(user_id, actor.id, id).await {
        Ok(user) => json_with_correlation(StatusCode::OK, ManagedUserResponse::from(user), id),
        Err(error) => ApiError::from_auth(error, id).into_response(),
    }
}

pub(super) async fn update_user_role(
    State(state): State<AuthHttpState>,
    headers: HeaderMap,
    axum::Extension(actor): axum::Extension<AuthenticatedUser>,
    user_id: Result<axum::extract::Path<Uuid>, axum::extract::rejection::PathRejection>,
    request: Result<Json<UpdateUserRoleRequest>, axum::extract::rejection::JsonRejection>,
) -> Response {
    let id = match correlation_id(&headers) {
        Ok(id) => id,
        Err(error) => return error.into_response(),
    };
    if let Err(error) = validate_csrf(&headers, id) {
        return error.into_response();
    }
    let axum::extract::Path(user_id) = match user_id {
        Ok(user_id) => user_id,
        Err(_) => return ApiError::bad_request(id).into_response(),
    };
    let Json(request) = match request {
        Ok(request) => request,
        Err(_) => return ApiError::bad_request(id).into_response(),
    };
    let Some(role) = parse_role(&request.role) else {
        return ApiError::bad_request(id).into_response();
    };
    match state
        .api
        .update_user_role(user_id, role, actor.id, id)
        .await
    {
        Ok(user) => json_with_correlation(StatusCode::OK, ManagedUserResponse::from(user), id),
        Err(error) => ApiError::from_auth(error, id).into_response(),
    }
}

pub(super) async fn set_user_active(
    State(state): State<AuthHttpState>,
    headers: HeaderMap,
    axum::Extension(actor): axum::Extension<AuthenticatedUser>,
    user_id: Result<axum::extract::Path<Uuid>, axum::extract::rejection::PathRejection>,
    request: Result<Json<SetUserActiveRequest>, axum::extract::rejection::JsonRejection>,
) -> Response {
    let id = match correlation_id(&headers) {
        Ok(id) => id,
        Err(error) => return error.into_response(),
    };
    if let Err(error) = validate_csrf(&headers, id) {
        return error.into_response();
    }
    let axum::extract::Path(user_id) = match user_id {
        Ok(user_id) => user_id,
        Err(_) => return ApiError::bad_request(id).into_response(),
    };
    let Json(request) = match request {
        Ok(request) => request,
        Err(_) => return ApiError::bad_request(id).into_response(),
    };
    match state
        .api
        .set_user_active(user_id, request.active, actor.id, id)
        .await
    {
        Ok(user) => json_with_correlation(StatusCode::OK, ManagedUserResponse::from(user), id),
        Err(error) => ApiError::from_auth(error, id).into_response(),
    }
}

pub(super) async fn update_user_permissions(
    State(state): State<AuthHttpState>,
    headers: HeaderMap,
    axum::Extension(actor): axum::Extension<AuthenticatedUser>,
    user_id: Result<axum::extract::Path<Uuid>, axum::extract::rejection::PathRejection>,
    request: Result<Json<UpdateUserPermissionsRequest>, axum::extract::rejection::JsonRejection>,
) -> Response {
    let id = match correlation_id(&headers) {
        Ok(id) => id,
        Err(error) => return error.into_response(),
    };
    if let Err(error) = validate_csrf(&headers, id) {
        return error.into_response();
    }
    let axum::extract::Path(user_id) = match user_id {
        Ok(user_id) => user_id,
        Err(_) => return ApiError::bad_request(id).into_response(),
    };
    let Json(request) = match request {
        Ok(request) => request,
        Err(_) => return ApiError::bad_request(id).into_response(),
    };
    match state
        .api
        .update_user_permissions(user_id, request.module_permissions, &actor, id)
        .await
    {
        Ok(user) => json_with_correlation(StatusCode::OK, ManagedUserResponse::from(user), id),
        Err(error) => ApiError::from_auth(error, id).into_response(),
    }
}

pub(super) async fn list_role_permissions(
    State(state): State<AuthHttpState>,
    headers: HeaderMap,
) -> Response {
    let id = match correlation_id(&headers) {
        Ok(id) => id,
        Err(error) => return error.into_response(),
    };
    match state.api.list_role_permissions().await {
        Ok(roles) => {
            let items = roles
                .into_iter()
                .map(RolePermissionsResponse::from)
                .collect();
            json_with_correlation(StatusCode::OK, RolePermissionsListResponse { items }, id)
        }
        Err(error) => ApiError::from_auth(error, id).into_response(),
    }
}

pub(super) async fn update_role_permissions(
    State(state): State<AuthHttpState>,
    headers: HeaderMap,
    axum::Extension(actor): axum::Extension<AuthenticatedUser>,
    role: Result<axum::extract::Path<String>, axum::extract::rejection::PathRejection>,
    request: Result<Json<UpdateUserPermissionsRequest>, axum::extract::rejection::JsonRejection>,
) -> Response {
    let id = match correlation_id(&headers) {
        Ok(id) => id,
        Err(error) => return error.into_response(),
    };
    if let Err(error) = validate_csrf(&headers, id) {
        return error.into_response();
    }
    let axum::extract::Path(raw_role) = match role {
        Ok(role) => role,
        Err(_) => return ApiError::bad_request(id).into_response(),
    };
    let Some(role) = parse_role(&raw_role.to_ascii_uppercase()) else {
        return ApiError::bad_request(id).into_response();
    };
    let Json(request) = match request {
        Ok(request) => request,
        Err(_) => return ApiError::bad_request(id).into_response(),
    };
    match state
        .api
        .update_role_permissions(role, request.module_permissions, &actor, id)
        .await
    {
        Ok(updated) => {
            json_with_correlation(StatusCode::OK, RolePermissionsResponse::from(updated), id)
        }
        Err(error) => ApiError::from_auth(error, id).into_response(),
    }
}
