use std::sync::Arc;

use axum::{
    Extension, Json, Router,
    extract::{
        Path, State,
        rejection::{JsonRejection, PathRejection},
    },
    http::{HeaderMap, HeaderName, HeaderValue, StatusCode, header},
    response::{IntoResponse, Response},
    routing::{get, put},
};
use serde::Serialize;
use uuid::Uuid;

use crate::features::{
    applications::{
        application::{ApplicationStoreError, ApplicationsRepository},
        domain::{
            ApplicationSecretList, SupervisedApplicationList, UpdateApplicationAccentColorRequest,
            UpdateApplicationRefreshIntervalRequest, UpsertApplicationSecretRequest,
            UpsertSupervisedApplicationRequest, validate_accent_color, validate_secret_request,
            validate_upsert_request,
        },
    },
    auth::domain::AuthenticatedUser,
};

const CORRELATION_HEADER: &str = "x-correlation-id";

#[derive(Clone)]
pub struct ApplicationsHttpState {
    repository: Arc<dyn ApplicationsRepository>,
}

impl ApplicationsHttpState {
    pub fn new(repository: Arc<dyn ApplicationsRepository>) -> Self {
        Self { repository }
    }
}

pub fn router(state: ApplicationsHttpState) -> Router {
    Router::new()
        .route(
            "/api/v1/applications",
            get(list_applications).post(create_application),
        )
        .route(
            "/api/v1/applications/{application_id}",
            get(get_application)
                .put(update_application)
                .delete(delete_application),
        )
        .route(
            "/api/v1/applications/{application_id}/accent-color",
            put(update_application_accent_color),
        )
        .route(
            "/api/v1/applications/{application_id}/refresh-interval",
            put(update_application_refresh_interval),
        )
        .route(
            "/api/v1/applications/{application_id}/secrets",
            get(list_secrets),
        )
        .route(
            "/api/v1/applications/{application_id}/secrets/{secret_key}",
            put(upsert_secret).delete(delete_secret),
        )
        .with_state(state)
}

async fn list_applications(
    State(state): State<ApplicationsHttpState>,
    Extension(_user): Extension<AuthenticatedUser>,
    headers: HeaderMap,
) -> Result<Response, ApiError> {
    let correlation_id = correlation_id(&headers);
    let items = state
        .repository
        .list()
        .await
        .map_err(|err| map_store_error(err, correlation_id))?;
    Ok(json_response(
        StatusCode::OK,
        SupervisedApplicationList { items },
        correlation_id,
        None,
    ))
}

async fn get_application(
    State(state): State<ApplicationsHttpState>,
    Extension(_user): Extension<AuthenticatedUser>,
    headers: HeaderMap,
    application_id: Result<Path<Uuid>, PathRejection>,
) -> Result<Response, ApiError> {
    let correlation_id = correlation_id(&headers);
    let Path(application_id) = application_id
        .map_err(|_| ApiError::bad_request("INVALID_APPLICATION_ID", correlation_id))?;
    let detail = state
        .repository
        .get(application_id)
        .await
        .map_err(|err| map_store_error(err, correlation_id))?
        .ok_or_else(|| ApiError::not_found("APPLICATION_NOT_FOUND", correlation_id))?;
    Ok(json_response(StatusCode::OK, detail, correlation_id, None))
}

async fn create_application(
    State(state): State<ApplicationsHttpState>,
    Extension(user): Extension<AuthenticatedUser>,
    headers: HeaderMap,
    body: Result<Json<UpsertSupervisedApplicationRequest>, JsonRejection>,
) -> Result<Response, ApiError> {
    let correlation_id = correlation_id(&headers);
    require_admin(&user, correlation_id)?;
    let Json(mut request) =
        body.map_err(|_| ApiError::bad_request("INVALID_REQUEST", correlation_id))?;
    validate_upsert_request(&mut request)
        .map_err(|_| ApiError::bad_request("INVALID_APPLICATION_CONFIG", correlation_id))?;
    let created = state
        .repository
        .create(&request)
        .await
        .map_err(|err| map_store_error(err, correlation_id))?;
    let location = format!("/api/v1/applications/{}", created.id);
    Ok(json_response(
        StatusCode::CREATED,
        created,
        correlation_id,
        Some(&location),
    ))
}

async fn update_application(
    State(state): State<ApplicationsHttpState>,
    Extension(user): Extension<AuthenticatedUser>,
    headers: HeaderMap,
    application_id: Result<Path<Uuid>, PathRejection>,
    body: Result<Json<UpsertSupervisedApplicationRequest>, JsonRejection>,
) -> Result<Response, ApiError> {
    let correlation_id = correlation_id(&headers);
    require_admin(&user, correlation_id)?;
    let Path(application_id) = application_id
        .map_err(|_| ApiError::bad_request("INVALID_APPLICATION_ID", correlation_id))?;
    let Json(mut request) =
        body.map_err(|_| ApiError::bad_request("INVALID_REQUEST", correlation_id))?;
    validate_upsert_request(&mut request)
        .map_err(|_| ApiError::bad_request("INVALID_APPLICATION_CONFIG", correlation_id))?;
    let updated = state
        .repository
        .update(application_id, &request)
        .await
        .map_err(|err| map_store_error(err, correlation_id))?
        .ok_or_else(|| ApiError::not_found("APPLICATION_NOT_FOUND", correlation_id))?;
    Ok(json_response(StatusCode::OK, updated, correlation_id, None))
}

async fn update_application_accent_color(
    State(state): State<ApplicationsHttpState>,
    Extension(user): Extension<AuthenticatedUser>,
    headers: HeaderMap,
    application_id: Result<Path<Uuid>, PathRejection>,
    body: Result<Json<UpdateApplicationAccentColorRequest>, JsonRejection>,
) -> Result<Response, ApiError> {
    let correlation_id = correlation_id(&headers);
    require_admin(&user, correlation_id)?;
    let Path(application_id) = application_id
        .map_err(|_| ApiError::bad_request("INVALID_APPLICATION_ID", correlation_id))?;
    let Json(request) =
        body.map_err(|_| ApiError::bad_request("INVALID_REQUEST", correlation_id))?;
    let accent_color = validate_accent_color(&request.accent_color)
        .map_err(|_| ApiError::bad_request("INVALID_ACCENT_COLOR", correlation_id))?;
    let updated = state
        .repository
        .update_accent_color(application_id, &accent_color)
        .await
        .map_err(|err| map_store_error(err, correlation_id))?
        .ok_or_else(|| ApiError::not_found("APPLICATION_NOT_FOUND", correlation_id))?;
    Ok(json_response(StatusCode::OK, updated, correlation_id, None))
}

async fn update_application_refresh_interval(
    State(state): State<ApplicationsHttpState>,
    Extension(user): Extension<AuthenticatedUser>,
    headers: HeaderMap,
    application_id: Result<Path<Uuid>, PathRejection>,
    body: Result<Json<UpdateApplicationRefreshIntervalRequest>, JsonRejection>,
) -> Result<Response, ApiError> {
    let correlation_id = correlation_id(&headers);
    require_admin(&user, correlation_id)?;
    let Path(application_id) = application_id
        .map_err(|_| ApiError::bad_request("INVALID_APPLICATION_ID", correlation_id))?;
    let Json(request) =
        body.map_err(|_| ApiError::bad_request("INVALID_REQUEST", correlation_id))?;
    if !(1..=3600).contains(&request.scrape_interval_seconds) {
        return Err(ApiError::bad_request(
            "INVALID_SCRAPE_INTERVAL",
            correlation_id,
        ));
    }
    let updated = state
        .repository
        .update_refresh_interval(application_id, request.scrape_interval_seconds)
        .await
        .map_err(|err| map_store_error(err, correlation_id))?
        .ok_or_else(|| ApiError::not_found("APPLICATION_NOT_FOUND", correlation_id))?;
    Ok(json_response(StatusCode::OK, updated, correlation_id, None))
}

async fn delete_application(
    State(state): State<ApplicationsHttpState>,
    Extension(user): Extension<AuthenticatedUser>,
    headers: HeaderMap,
    application_id: Result<Path<Uuid>, PathRejection>,
) -> Result<Response, ApiError> {
    let correlation_id = correlation_id(&headers);
    require_admin(&user, correlation_id)?;
    let Path(application_id) = application_id
        .map_err(|_| ApiError::bad_request("INVALID_APPLICATION_ID", correlation_id))?;
    let deleted = state
        .repository
        .delete(application_id)
        .await
        .map_err(|err| map_store_error(err, correlation_id))?;
    if !deleted {
        return Err(ApiError::not_found("APPLICATION_NOT_FOUND", correlation_id));
    }
    Ok(empty_response(StatusCode::NO_CONTENT, correlation_id))
}

async fn list_secrets(
    State(state): State<ApplicationsHttpState>,
    Extension(_user): Extension<AuthenticatedUser>,
    headers: HeaderMap,
    application_id: Result<Path<Uuid>, PathRejection>,
) -> Result<Response, ApiError> {
    let correlation_id = correlation_id(&headers);
    let Path(application_id) = application_id
        .map_err(|_| ApiError::bad_request("INVALID_APPLICATION_ID", correlation_id))?;
    let items = state
        .repository
        .list_secrets(application_id)
        .await
        .map_err(|err| map_store_error(err, correlation_id))?
        .ok_or_else(|| ApiError::not_found("APPLICATION_NOT_FOUND", correlation_id))?;
    Ok(json_response(
        StatusCode::OK,
        ApplicationSecretList { items },
        correlation_id,
        None,
    ))
}

async fn upsert_secret(
    State(state): State<ApplicationsHttpState>,
    Extension(user): Extension<AuthenticatedUser>,
    headers: HeaderMap,
    path: Result<Path<(Uuid, String)>, PathRejection>,
    body: Result<Json<UpsertApplicationSecretRequest>, JsonRejection>,
) -> Result<Response, ApiError> {
    let correlation_id = correlation_id(&headers);
    require_admin(&user, correlation_id)?;
    let Path((application_id, secret_key)) =
        path.map_err(|_| ApiError::bad_request("INVALID_SECRET_PATH", correlation_id))?;
    let Json(mut request) =
        body.map_err(|_| ApiError::bad_request("INVALID_REQUEST", correlation_id))?;
    validate_secret_request(&secret_key, &mut request)
        .map_err(|_| ApiError::bad_request("INVALID_SECRET_REQUEST", correlation_id))?;
    let metadata = state
        .repository
        .upsert_secret(application_id, &secret_key, &request)
        .await
        .map_err(|err| map_store_error(err, correlation_id))?
        .ok_or_else(|| ApiError::not_found("APPLICATION_NOT_FOUND", correlation_id))?;
    Ok(json_response(
        StatusCode::OK,
        metadata,
        correlation_id,
        None,
    ))
}

async fn delete_secret(
    State(state): State<ApplicationsHttpState>,
    Extension(user): Extension<AuthenticatedUser>,
    headers: HeaderMap,
    path: Result<Path<(Uuid, String)>, PathRejection>,
) -> Result<Response, ApiError> {
    let correlation_id = correlation_id(&headers);
    require_admin(&user, correlation_id)?;
    let Path((application_id, secret_key)) =
        path.map_err(|_| ApiError::bad_request("INVALID_SECRET_PATH", correlation_id))?;
    let deleted = state
        .repository
        .delete_secret(application_id, &secret_key)
        .await
        .map_err(|err| map_store_error(err, correlation_id))?;
    if !deleted {
        return Err(ApiError::not_found("SECRET_NOT_FOUND", correlation_id));
    }
    Ok(empty_response(StatusCode::NO_CONTENT, correlation_id))
}

fn require_admin(user: &AuthenticatedUser, correlation_id: Uuid) -> Result<(), ApiError> {
    if !user.role.is_admin_or_dev() {
        return Err(ApiError::forbidden(correlation_id));
    }
    Ok(())
}

fn map_store_error(error: ApplicationStoreError, correlation_id: Uuid) -> ApiError {
    match error {
        ApplicationStoreError::SlugAlreadyExists => ApiError::new(
            StatusCode::CONFLICT,
            "APPLICATION_SLUG_EXISTS",
            "Application slug already exists",
            "A supervised application with this slug already exists.",
            correlation_id,
        ),
        ApplicationStoreError::Unavailable | ApplicationStoreError::Crypto => ApiError::new(
            StatusCode::SERVICE_UNAVAILABLE,
            "APPLICATION_STORE_UNAVAILABLE",
            "Service unavailable",
            "The application configuration store is currently unavailable.",
            correlation_id,
        ),
    }
}

fn correlation_id(headers: &HeaderMap) -> Uuid {
    headers
        .get(CORRELATION_HEADER)
        .and_then(|value| value.to_str().ok())
        .and_then(|value| Uuid::parse_str(value).ok())
        .filter(|id| !id.is_nil())
        .unwrap_or_else(Uuid::new_v4)
}

fn json_response<T: Serialize>(
    status: StatusCode,
    body: T,
    correlation_id: Uuid,
    location: Option<&str>,
) -> Response {
    let mut response = (status, Json(body)).into_response();
    set_header(
        &mut response,
        CORRELATION_HEADER,
        &correlation_id.to_string(),
    );
    if let Some(location) = location {
        set_header(&mut response, header::LOCATION.as_str(), location);
    }
    response
}

fn empty_response(status: StatusCode, correlation_id: Uuid) -> Response {
    let mut response = status.into_response();
    set_header(
        &mut response,
        CORRELATION_HEADER,
        &correlation_id.to_string(),
    );
    response
}

fn set_header(response: &mut Response, name: &str, value: &str) {
    if let (Ok(name), Ok(value)) = (
        HeaderName::from_bytes(name.as_bytes()),
        HeaderValue::try_from(value),
    ) {
        response.headers_mut().insert(name, value);
    }
}

#[derive(Serialize)]
struct ApiProblem {
    #[serde(rename = "type")]
    problem_type: &'static str,
    title: &'static str,
    status: u16,
    code: &'static str,
    detail: &'static str,
    #[serde(rename = "correlationId")]
    correlation_id: Uuid,
}

#[derive(Debug)]
struct ApiError {
    status: StatusCode,
    code: &'static str,
    title: &'static str,
    detail: &'static str,
    correlation_id: Uuid,
}

impl ApiError {
    const fn new(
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

    const fn bad_request(code: &'static str, correlation_id: Uuid) -> Self {
        Self::new(
            StatusCode::BAD_REQUEST,
            code,
            "Invalid request",
            "The request payload or parameters failed validation.",
            correlation_id,
        )
    }

    const fn forbidden(correlation_id: Uuid) -> Self {
        Self::new(
            StatusCode::FORBIDDEN,
            "ACCESS_DENIED",
            "Access denied",
            "Administrator privileges are required for this operation.",
            correlation_id,
        )
    }

    const fn not_found(code: &'static str, correlation_id: Uuid) -> Self {
        Self::new(
            StatusCode::NOT_FOUND,
            code,
            "Not found",
            "The requested resource was not found.",
            correlation_id,
        )
    }
}

impl IntoResponse for ApiError {
    fn into_response(self) -> Response {
        let mut response = (
            self.status,
            [(header::CONTENT_TYPE, "application/problem+json")],
            Json(ApiProblem {
                problem_type: "about:blank",
                title: self.title,
                status: self.status.as_u16(),
                code: self.code,
                detail: self.detail,
                correlation_id: self.correlation_id,
            }),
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

#[cfg(test)]
mod tests {
    use std::sync::Arc;

    use axum::{
        Extension, Json,
        extract::{Path, State},
        http::{HeaderMap, StatusCode},
        response::IntoResponse,
    };
    use uuid::Uuid;

    use crate::features::{
        applications::{
            application::{ApplicationStoreError, ApplicationsRepository},
            domain::{
                ApplicationEnvironment, ApplicationSecretMetadata, SupervisedApplicationDetail,
                SupervisedApplicationSummary, SupervisedServiceInput, SupervisedServiceKind,
                UpsertApplicationSecretRequest, UpsertSupervisedApplicationRequest,
            },
        },
        auth::domain::{AioPsRole, AuthenticatedUser},
        rules::domain::RuleThresholds,
    };

    use super::{
        ApplicationsHttpState, create_application, delete_application, delete_secret,
        list_applications, upsert_secret,
    };

    struct StubApplicationsRepo;

    #[async_trait::async_trait]
    impl ApplicationsRepository for StubApplicationsRepo {
        async fn list(&self) -> Result<Vec<SupervisedApplicationSummary>, ApplicationStoreError> {
            Ok(Vec::new())
        }
        async fn get(
            &self,
            _id: Uuid,
        ) -> Result<Option<SupervisedApplicationDetail>, ApplicationStoreError> {
            Ok(None)
        }
        async fn create(
            &self,
            req: &UpsertSupervisedApplicationRequest,
        ) -> Result<SupervisedApplicationDetail, ApplicationStoreError> {
            Ok(SupervisedApplicationDetail {
                id: Uuid::new_v4(),
                slug: req.slug.clone(),
                name: req.name.clone(),
                description: req.description.clone(),
                environment: req.environment,
                enabled: req.enabled,
                accent_color: req.accent_color.clone(),
                prometheus_base_url: req.prometheus_base_url.clone(),
                scrape_interval_seconds: req.scrape_interval_seconds,
                service_count: req.services.len(),
                secret_count: 0,
                thresholds: req.thresholds.clone(),
                services: Vec::new(),
                secrets: Vec::new(),
                created_at: "2026-12-24T00:00:00Z".to_owned(),
                updated_at: "2026-12-24T00:00:00Z".to_owned(),
            })
        }
        async fn update(
            &self,
            _id: Uuid,
            _req: &UpsertSupervisedApplicationRequest,
        ) -> Result<Option<SupervisedApplicationDetail>, ApplicationStoreError> {
            Ok(None)
        }
        async fn update_accent_color(
            &self,
            _id: Uuid,
            _accent_color: &str,
        ) -> Result<Option<SupervisedApplicationSummary>, ApplicationStoreError> {
            Ok(None)
        }
        async fn update_refresh_interval(
            &self,
            _id: Uuid,
            _scrape_interval_seconds: i32,
        ) -> Result<Option<SupervisedApplicationSummary>, ApplicationStoreError> {
            Ok(None)
        }
        async fn delete(&self, _id: Uuid) -> Result<bool, ApplicationStoreError> {
            Ok(true)
        }
        async fn list_secrets(
            &self,
            _application_id: Uuid,
        ) -> Result<Option<Vec<ApplicationSecretMetadata>>, ApplicationStoreError> {
            Ok(Some(Vec::new()))
        }
        async fn upsert_secret(
            &self,
            _application_id: Uuid,
            secret_key: &str,
            _req: &UpsertApplicationSecretRequest,
        ) -> Result<Option<ApplicationSecretMetadata>, ApplicationStoreError> {
            Ok(Some(ApplicationSecretMetadata {
                id: Uuid::new_v4(),
                secret_key: secret_key.to_owned(),
                description: None,
                masked_preview: "••••1234".to_owned(),
                key_version: 1,
                created_at: "2026-12-24T00:00:00Z".to_owned(),
                updated_at: "2026-12-24T00:00:00Z".to_owned(),
            }))
        }
        async fn delete_secret(
            &self,
            _application_id: Uuid,
            _secret_key: &str,
        ) -> Result<bool, ApplicationStoreError> {
            Ok(true)
        }
    }

    fn user(role: AioPsRole) -> AuthenticatedUser {
        AuthenticatedUser {
            id: Uuid::new_v4(),
            username: "tester".to_owned(),
            role,
            module_permissions: None,
        }
    }

    fn sample_app_request() -> UpsertSupervisedApplicationRequest {
        UpsertSupervisedApplicationRequest {
            slug: "billing-app".to_owned(),
            name: "Billing".to_owned(),
            description: None,
            environment: ApplicationEnvironment::Local,
            enabled: true,
            accent_color: "#007AFF".to_owned(),
            prometheus_base_url: "http://127.0.0.1:9090".to_owned(),
            scrape_interval_seconds: 5,
            thresholds: RuleThresholds::default(),
            services: vec![SupervisedServiceInput {
                service_key: "billing-api".to_owned(),
                display_name: "Billing API".to_owned(),
                kind: SupervisedServiceKind::Service,
                base_url: "http://127.0.0.1:18090".to_owned(),
                health_path: "/actuator/health".to_owned(),
                metrics_path: "/actuator/prometheus".to_owned(),
                depends_on: Vec::new(),
            }],
        }
    }

    #[tokio::test]
    async fn operador_can_read_applications_but_cannot_mutate_applications_or_secrets() {
        let state = ApplicationsHttpState::new(Arc::new(StubApplicationsRepo));
        let operador = user(AioPsRole::Operador);

        let list_res = list_applications(
            State(state.clone()),
            Extension(operador.clone()),
            HeaderMap::new(),
        )
        .await
        .unwrap();
        assert_eq!(list_res.status(), StatusCode::OK);

        let create_err = create_application(
            State(state.clone()),
            Extension(operador.clone()),
            HeaderMap::new(),
            Ok(Json(sample_app_request())),
        )
        .await
        .unwrap_err()
        .into_response();
        assert_eq!(create_err.status(), StatusCode::FORBIDDEN);

        let delete_err = delete_application(
            State(state.clone()),
            Extension(operador.clone()),
            HeaderMap::new(),
            Ok(Path(Uuid::new_v4())),
        )
        .await
        .unwrap_err()
        .into_response();
        assert_eq!(delete_err.status(), StatusCode::FORBIDDEN);

        let upsert_secret_err = upsert_secret(
            State(state.clone()),
            Extension(operador.clone()),
            HeaderMap::new(),
            Ok(Path((Uuid::new_v4(), "API_TOKEN".to_owned()))),
            Ok(Json(UpsertApplicationSecretRequest {
                value: "secret-123456".to_owned(),
                description: None,
            })),
        )
        .await
        .unwrap_err()
        .into_response();
        assert_eq!(upsert_secret_err.status(), StatusCode::FORBIDDEN);

        let delete_secret_err = delete_secret(
            State(state),
            Extension(operador),
            HeaderMap::new(),
            Ok(Path((Uuid::new_v4(), "API_TOKEN".to_owned()))),
        )
        .await
        .unwrap_err()
        .into_response();
        assert_eq!(delete_secret_err.status(), StatusCode::FORBIDDEN);
    }

    #[tokio::test]
    async fn admin_create_returns_201_with_location_and_correlation_headers() {
        let state = ApplicationsHttpState::new(Arc::new(StubApplicationsRepo));
        let admin = user(AioPsRole::Admin);
        let correlation = Uuid::new_v4();
        let mut headers = HeaderMap::new();
        headers.insert("x-correlation-id", correlation.to_string().parse().unwrap());

        let response = create_application(
            State(state),
            Extension(admin),
            headers,
            Ok(Json(sample_app_request())),
        )
        .await
        .unwrap();
        assert_eq!(response.status(), StatusCode::CREATED);
        assert!(response.headers().contains_key("location"));
        assert_eq!(
            response.headers()["x-correlation-id"],
            correlation.to_string()
        );
    }
}
