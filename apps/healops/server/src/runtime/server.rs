use std::{
    collections::HashSet,
    env,
    net::{IpAddr, Ipv4Addr, SocketAddr},
    sync::Arc,
    time::{Duration, SystemTime, UNIX_EPOCH},
};

use axum::{
    Json, Router,
    extract::{Request, State},
    http::{HeaderMap, HeaderName, HeaderValue, StatusCode, header},
    middleware::{self, Next},
    response::{IntoResponse, Response},
};
use chrono::{DateTime, SecondsFormat, Utc};
use deadpool_postgres::{Config as PgPoolConfig, PoolConfig, Runtime};
use uuid::Uuid;

use crate::features::{
    applications::{
        infrastructure::{crypto::SecretCipher, postgres::PostgresApplicationsRepository},
        presentation::{ApplicationsHttpState, router as applications_router},
    },
    auth::{
        application::ports::{Clock, RefreshTokenValueGenerator},
        infrastructure::{
            adapters::{
                BcryptPasswordHasher, FileBootstrapSecretVerifier, Hs256AccessTokenIssuer,
                SecureRefreshTokenValueGenerator,
            },
            postgres::PostgresAuthRepository,
        },
        presentation::{
            AuthApplicationDependencies, AuthApplicationHttpAdapter, AuthHttpState,
            Hs256TokenVerifier, auth_router, require_authenticated, require_csrf,
        },
    },
    incidents::{
        application::{
            ports::SecureTicketTokenGenerator,
            services::{EventTicketService, IncidentMonitor},
        },
        domain::{ObservationState as IncidentObservationState, ServiceObservation},
        infrastructure::{
            InMemoryEventTicketGrantStore, PostgresIncidentObservationStore,
            PostgresIncidentReader, PostgresNotificationReader,
        },
        presentation::{
            IncidentHttpState, router as incident_router,
            websocket::{
                BroadcastIncidentEventPublisher, IncidentWebSocketState, router as websocket_router,
            },
        },
    },
    observability::{
        domain::ObservationState,
        infrastructure::{
            collector::{PrometheusHttpAdapter, PrometheusHttpConfig},
            exporter::{PrometheusMetrics, observe_request, router as prometheus_exporter_router},
            prometheus::PrometheusEndpoint,
        },
        presentation::router_with_pool as observability_router,
    },
    rules::{
        domain::RuleThresholds,
        infrastructure::{
            postgres_diagnosis::PostgresDiagnosisEvidenceWriter,
            postgres_diagnosis_context::PostgresDiagnosisContextSource,
        },
        presentation::{
            ApplicationThresholdsSource, RulesHttpState, ThresholdsLookupError,
            router as rules_router,
        },
    },
};

const DEFAULT_BIND: SocketAddr = SocketAddr::new(IpAddr::V4(Ipv4Addr::LOCALHOST), 8080);

struct RepoThresholdsAdapter {
    repository: Arc<PostgresApplicationsRepository>,
}

#[async_trait::async_trait]
impl ApplicationThresholdsSource for RepoThresholdsAdapter {
    async fn thresholds_for_application(
        &self,
        application_id: Uuid,
    ) -> Result<Option<RuleThresholds>, ThresholdsLookupError> {
        self.repository
            .get_thresholds(application_id)
            .await
            .map_err(|_| ThresholdsLookupError::Unavailable)
    }

    async fn default_lab_thresholds(&self) -> Option<RuleThresholds> {
        self.repository
            .get_thresholds_by_slug("microservices-lab")
            .await
            .ok()
            .flatten()
    }
}

fn observed_at_rfc3339(timestamp_unix_ms: Option<i64>) -> Option<String> {
    timestamp_unix_ms
        .and_then(DateTime::<Utc>::from_timestamp_millis)
        .map(|value| value.to_rfc3339_opts(SecondsFormat::AutoSi, true))
}

#[derive(Clone, Copy)]
struct SystemClock;

impl Clock for SystemClock {
    fn now_unix_ms(&self) -> Result<u64, crate::features::auth::domain::AuthError> {
        let millis = SystemTime::now()
            .duration_since(UNIX_EPOCH)
            .map_err(|_| crate::features::auth::domain::AuthError::Token)?
            .as_millis();
        u64::try_from(millis).map_err(|_| crate::features::auth::domain::AuthError::Token)
    }
}

#[derive(Clone, Copy, Default)]
struct RandomTicketTokens;

impl SecureTicketTokenGenerator for RandomTicketTokens {
    fn generate(
        &self,
    ) -> Result<String, crate::features::incidents::application::ports::TicketStoreError> {
        SecureRefreshTokenValueGenerator
            .generate()
            .map_err(|_| crate::features::incidents::application::ports::TicketStoreError)
    }
}

pub async fn run() -> Result<(), Box<dyn std::error::Error>> {
    let bind_ip = env::var("AIOPS_SERVER_ADDRESS")
        .ok()
        .map(|address| address.parse::<IpAddr>())
        .transpose()?
        .unwrap_or(DEFAULT_BIND.ip());
    let port = env_u16("AIOPS_SERVER_PORT", DEFAULT_BIND.port())?;
    if port == 0 {
        return Err("AIOps HTTP port must be nonzero".into());
    }
    let bind = SocketAddr::new(bind_ip, port);
    if !bind.ip().is_loopback() {
        return Err("AIOps HTTP bind address must be loopback".into());
    }

    let database_url = env::var("AIOPS_DATABASE_URL")
        .map_err(|_| "AIOPS_DATABASE_URL must contain the local PostgreSQL connection URL")?;
    let pool = create_local_pool(&database_url)?;
    crate::runtime::migrations::apply(&pool).await?;

    #[cfg(feature = "agent-grpc")]
    let recovery_runtime = super::recovery_runtime::configured(pool.clone()).await?;
    #[cfg(not(feature = "agent-grpc"))]
    match env::var("AIOPS_RECOVERY_ENABLED") {
        Ok(value) if value.eq_ignore_ascii_case("true") => {
            return Err("AIOPS_RECOVERY_ENABLED requires the agent-grpc feature".into());
        }
        Ok(value) if value.eq_ignore_ascii_case("false") => {}
        Err(env::VarError::NotPresent) => {}
        _ => return Err("AIOPS_RECOVERY_ENABLED must be true or false".into()),
    }

    let auth_repository = Arc::new(PostgresAuthRepository::new(pool.clone()));
    let hasher = Arc::new(BcryptPasswordHasher);
    let token_issuer = Arc::new(
        Hs256AccessTokenIssuer::from_env().map_err(|_| "AIOps JWT signing key is invalid")?,
    );
    let refresh_values = Arc::new(SecureRefreshTokenValueGenerator);
    let clock = Arc::new(SystemClock);
    let bootstrap_secret = Arc::new(
        FileBootstrapSecretVerifier::from_env()
            .map_err(|_| "AIOps bootstrap secret file is unavailable")?,
    );
    let auth_api = Arc::new(AuthApplicationHttpAdapter::new(
        AuthApplicationDependencies {
            bootstrap_secret,
            password_hasher: hasher,
            initial_administrator: auth_repository.clone(),
            authenticator: auth_repository.clone(),
            access_tokens: token_issuer.clone(),
            refresh_tokens: auth_repository.clone(),
            refresh_values: refresh_values.clone(),
            users: auth_repository.clone(),
            clock: clock.clone(),
        },
    ));
    let verifier = Arc::new(
        Hs256TokenVerifier::from_env()
            .map_err(|_| "AIOps JWT verification key is unavailable or invalid")?,
    );
    let quota_guard = Arc::new(crate::features::workspaces::QuotaGuard::new(pool.clone()));
    let workspaces_state = crate::features::workspaces::WorkspacesHttpState::new(pool.clone());
    let auth_state = AuthHttpState::new(auth_api, verifier.clone()).with_quota_guard(quota_guard);
    let platform_secret_cipher = crate::security::secrets::PlatformSecretCipher::from_env()
        .map_err(|_| "Platform secret encryption key is unavailable or invalid")?;
    let secret_store = Arc::new(crate::security::secrets::SecretStore::new(
        pool.clone(),
        platform_secret_cipher,
    ));
    secret_store
        .reload_from_db()
        .await
        .map_err(|err| format!("failed to load encrypted platform secrets: {err}"))?;
    let session_issuer = Arc::new(crate::security::session::SessionIssuer::new(
        token_issuer,
        auth_repository.clone(),
        refresh_values,
        clock,
    ));
    let local_identity_provider = Arc::new(
        crate::security::providers::local::LocalIdentityProvider::new(auth_repository.clone()),
    );
    let security_service = Arc::new(
        crate::security::SecurityService::new(
            secret_store.clone(),
            session_issuer,
            pool.clone(),
            local_identity_provider,
        )
        .map_err(|err| format!("failed to initialize security service: {err}"))?,
    );
    let billing_state = Arc::new(
        crate::features::billing::BillingState::new(secret_store, pool.clone())
            .map_err(|err| format!("failed to initialize PayPal billing service: {err}"))?,
    );
    let audit_middleware_state = super::audit::AuditMiddlewareState::new(pool.clone(), verifier);

    let incident_reader = Arc::new(PostgresIncidentReader::new(pool.clone()));
    let prometheus_endpoint = PrometheusEndpoint::from_env()
        .map_err(|_| "AIOps Prometheus endpoint configuration is invalid")?;
    let collector = PrometheusHttpAdapter::new(
        prometheus_endpoint,
        PrometheusHttpConfig::default(),
        incident_reader.clone(),
    )
    .map_err(|_| "AIOps Prometheus collector configuration is invalid")?;
    let telemetry_source = Arc::new(collector.clone());
    let _collector_task = collector.start_polling();
    let runtime_metrics = Arc::new(
        PrometheusMetrics::new()
            .map_err(|_| "AIOps Prometheus exporter configuration is invalid")?,
    );
    runtime_metrics.start_system_metrics();
    runtime_metrics.start_database_pool_metrics(pool.clone());

    let secrets_cipher = Arc::new(
        SecretCipher::from_env()
            .map_err(|_| "AIOps secrets encryption key is unavailable or invalid")?,
    );
    let applications_repository = Arc::new(PostgresApplicationsRepository::new(
        pool.clone(),
        secrets_cipher,
    ));
    let secrets_dir = std::env::var_os("AIOPS_SECRETS_KEY_FILE")
        .or_else(|| std::env::var_os("AIOPS_JWT_SIGNING_KEY_FILE"))
        .and_then(|path| {
            std::path::Path::new(&path)
                .parent()
                .map(std::path::Path::to_path_buf)
        })
        .filter(|path| !path.as_os_str().is_empty())
        .unwrap_or_else(|| std::path::PathBuf::from(".secrets"));
    applications_repository
        .seed_microservices_lab_secrets_if_empty(&secrets_dir)
        .await
        .map_err(|_| "Failed to seed microservices-lab encrypted secrets")?;

    let (events, _) = tokio::sync::broadcast::channel(256);
    let (training_events, _) = tokio::sync::broadcast::channel(128);
    let lab_faults = super::fire_tests::ActiveLabFaultRegistry::new();
    let training_state = super::training::TrainingHttpState::new(telemetry_source.clone())
        .with_runtime_deps(
            pool.clone(),
            applications_repository.clone(),
            events.clone(),
        )
        .with_training_events(training_events.clone())
        .with_lab_faults(lab_faults.clone());
    let _onnx_monitor_task = super::training::spawn_onnx_monitor(training_state.clone());

    let _rule_diagnosis_task = super::hybrid_diagnosis::spawn(
        collector.clone(),
        Arc::new(PostgresDiagnosisContextSource::new(pool.clone())),
        Arc::new(PostgresDiagnosisEvidenceWriter::new(pool.clone())),
        training_state.clone(),
    );

    let ticket_grants = InMemoryEventTicketGrantStore::default();
    let tickets = Arc::new(EventTicketService::new(
        ticket_grants.clone(),
        RandomTicketTokens,
    ));
    let publisher = BroadcastIncidentEventPublisher::new(events.clone());
    let monitor = Arc::new(IncidentMonitor::new(
        PostgresIncidentObservationStore::new(pool.clone()),
        publisher,
    ));
    spawn_incident_monitor(telemetry_source.clone(), monitor);

    let origins = allowed_origins()?;
    let protected_incidents = incident_router(IncidentHttpState {
        incidents: incident_reader.clone(),
        notifications: Arc::new(PostgresNotificationReader::new(pool.clone())),
        tickets: tickets.clone(),
    })
    .route_layer(middleware::from_fn_with_state(
        auth_state.clone(),
        require_authenticated,
    ));
    #[cfg(feature = "agent-grpc")]
    let protected_recovery = recovery_runtime
        .as_ref()
        .map(|runtime| {
            runtime
                .http_router(incident_reader.clone(), Arc::new(collector.clone()))
                .route_layer(middleware::from_fn_with_state(
                    auth_state.clone(),
                    require_authenticated,
                ))
        })
        .unwrap_or_else(Router::new);
    #[cfg(not(feature = "agent-grpc"))]
    let protected_recovery = Router::new();
    let collector_for_rules = collector.clone();
    let protected_rules = rules_router(
        RulesHttpState::new(
            telemetry_source.clone(),
            move || {
                collector_for_rules
                    .latest_dependency_failure_ratios()
                    .unwrap_or_default()
            },
            Arc::new(RepoThresholdsAdapter {
                repository: applications_repository.clone(),
            }),
        )
        .with_pool(pool.clone()),
    )
    .route_layer(middleware::from_fn_with_state(
        auth_state.clone(),
        require_authenticated,
    ));
    let protected_applications =
        applications_router(ApplicationsHttpState::new(applications_repository)).route_layer(
            middleware::from_fn_with_state(auth_state.clone(), require_authenticated),
        );

    let app = Router::new()
        .merge(prometheus_exporter_router(runtime_metrics.clone()))
        .merge(health_router(pool.clone()))
        .nest("/api/v1/auth/oauth", crate::security::http::oauth_router(security_service.clone()))
        .nest("/api/v1/auth", auth_router(auth_state.clone()))
        .nest("/api/v1/setup", crate::security::http::setup_router(security_service))
        .merge(
            crate::features::workspaces::presentation::router(workspaces_state).route_layer(
                middleware::from_fn_with_state(auth_state.clone(), require_authenticated),
            ),
        )
        .nest(
            "/api/v1/billing",
            crate::features::billing::http::billing_router(billing_state.clone()).route_layer(
                middleware::from_fn_with_state(auth_state.clone(), require_authenticated),
            ),
        )
        .nest(
            "/api/v1/billing",
            crate::features::billing::http::billing_webhook_router(billing_state),
        )
        .merge(super::avatar_files::public_router())
        .merge(
            super::avatar_files::protected_router(pool.clone()).route_layer(
                middleware::from_fn_with_state(auth_state.clone(), require_authenticated),
            ),
        )
        .merge(super::feedback::router(pool.clone(), auth_state.clone()))
        .merge(super::audit::router(pool.clone(), auth_state.clone()))
        .merge(super::logs::router(auth_state.clone()))
        .merge(super::fire_tests::protected_router(lab_faults).route_layer(
            middleware::from_fn_with_state(auth_state.clone(), require_authenticated),
        ))
        .merge(super::training::colab_sync_router(training_state.clone()))
        .merge(
            super::training::protected_router(training_state).route_layer(
                middleware::from_fn_with_state(auth_state.clone(), require_authenticated),
            ),
        )
        .merge(protected_incidents)
        .merge(protected_recovery)
        .merge(protected_rules)
        .merge(protected_applications)
        .merge(
            observability_router(telemetry_source.clone(), pool.clone()).route_layer(
                middleware::from_fn_with_state(auth_state.clone(), require_authenticated),
            ),
        )
        .merge(websocket_router(
            IncidentWebSocketState::new(
                Arc::new(ticket_grants),
                origins.clone(),
                events,
                auth_repository.clone(),
            )
            .with_training_events(training_events),
        ))
        .layer(middleware::from_fn_with_state(
            audit_middleware_state,
            super::audit::audit_middleware,
        ))
        .layer(middleware::from_fn_with_state(
            Arc::new(origins.into_iter().collect::<HashSet<_>>()),
            cors,
        ))
        .layer(middleware::from_fn_with_state(
            runtime_metrics,
            observe_request,
        ))
        .layer(middleware::from_fn(require_csrf))
        .layer(middleware::from_fn(security_headers));

    let listener = tokio::net::TcpListener::bind(bind).await?;
    let operational_cleanup = super::retention::daily_time_from_env(
        "AIOPS_RETENTION_CLEANUP_TIME_UTC",
        chrono::NaiveTime::from_hms_opt(2, 15, 0).expect("valid UTC time"),
    )?;
    let audit_cleanup = super::retention::daily_time_from_env(
        "AIOPS_RETENTION_AUDIT_CLEANUP_TIME_UTC",
        chrono::NaiveTime::from_hms_opt(2, 30, 0).expect("valid UTC time"),
    )?;
    let _operational_retention =
        super::retention::start_daily_job("operational_history", operational_cleanup, move || {
            let repository = incident_reader.clone();
            async move { repository.purge_expired_history().await }
        });
    let _audit_retention =
        super::retention::start_daily_job("audit_history", audit_cleanup, move || {
            let repository = auth_repository.clone();
            async move { repository.purge_expired_audit_events().await.map(|_| ()) }
        });
    let _telegram_bot =
        super::telegram::spawn_if_configured(pool.clone(), telemetry_source.clone());
    let _nats_bus = super::nats_bus::spawn_if_available();
    tracing::info!(address = %bind, "AIOps Rust control-plane server listening");

    #[cfg(feature = "agent-grpc")]
    let (recovery_shutdown, recovery_task) = if let Some(recovery) = recovery_runtime {
        let (shutdown_tx, shutdown_rx) = tokio::sync::oneshot::channel();
        let task = tokio::spawn(recovery.serve(async move {
            let _ = shutdown_rx.await;
        }));
        (Some(shutdown_tx), Some(task))
    } else {
        (None, None)
    };

    #[cfg(feature = "agent-grpc")]
    {
        let http = axum::serve(listener, app).with_graceful_shutdown(async move {
            let _ = crate::runtime::wait_for_shutdown().await;
            if let Some(shutdown) = recovery_shutdown {
                let _ = shutdown.send(());
            }
        });
        tokio::pin!(http);
        if let Some(mut task) = recovery_task {
            tokio::select! {
                result = &mut http => result?,
                result = &mut task => {
                    result??;
                    http.await?;
                }
            }
        } else {
            http.await?;
        }
    }

    #[cfg(not(feature = "agent-grpc"))]
    axum::serve(listener, app)
        .with_graceful_shutdown(async {
            let _ = crate::runtime::wait_for_shutdown().await;
        })
        .await?;

    Ok(())
}

fn health_router(pool: deadpool_postgres::Pool) -> Router {
    Router::new()
        .route("/actuator/health", axum::routing::get(health))
        .with_state(pool)
}

async fn health(State(pool): State<deadpool_postgres::Pool>, headers: HeaderMap) -> Response {
    let database_ready = match pool.get().await {
        Ok(client) => client.query_one("SELECT 1", &[]).await.is_ok(),
        Err(_) => false,
    };
    if database_ready {
        return (StatusCode::OK, Json(serde_json::json!({ "status": "UP" }))).into_response();
    }

    let correlation_id = headers
        .get("x-correlation-id")
        .and_then(|value| value.to_str().ok())
        .and_then(|value| Uuid::parse_str(value).ok())
        .unwrap_or_else(Uuid::new_v4);
    (
        StatusCode::SERVICE_UNAVAILABLE,
        [(header::CONTENT_TYPE, "application/problem+json")],
        Json(serde_json::json!({
            "title": "Service unavailable",
            "status": StatusCode::SERVICE_UNAVAILABLE.as_u16(),
            "code": "HEALTH_CHECK_FAILED",
            "correlationId": correlation_id,
        })),
    )
        .into_response()
}

fn create_local_pool(
    database_url: &str,
) -> Result<deadpool_postgres::Pool, Box<dyn std::error::Error>> {
    let mut config = PgPoolConfig::new();
    config.url = Some(database_url.to_owned());
    let statement_timeout_ms = env_u32("AIOPS_DB_STATEMENT_TIMEOUT_MS", 5000, 60_000)?;
    let lock_timeout_ms = env_u32("AIOPS_DB_LOCK_TIMEOUT_MS", 2000, 30_000)?;
    let idle_transaction_timeout_ms =
        env_u32("AIOPS_DB_IDLE_TRANSACTION_TIMEOUT_MS", 60_000, 300_000)?;
    config.options = Some(format!(
        "-c statement_timeout={statement_timeout_ms}ms -c lock_timeout={lock_timeout_ms}ms -c idle_in_transaction_session_timeout={idle_transaction_timeout_ms}ms"
    ));
    let pg = config
        .get_pg_config()
        .map_err(|_| "AIOps database URL is invalid")?;
    let expected_port = env_u16("AIOPS_POSTGRES_PORT", 55432)?;
    validate_database_target(&pg, expected_port)?;
    let mut pool = PoolConfig::new(env_usize("AIOPS_DB_POOL_MAX", 10)?);
    let connection_timeout_ms = env_u32("AIOPS_DB_CONNECTION_TIMEOUT_MS", 3000, 30_000)?;
    let timeout = Duration::from_millis(u64::from(connection_timeout_ms));
    pool.timeouts.wait = Some(timeout);
    pool.timeouts.create = Some(timeout);
    config.pool = Some(pool);
    Ok(config.create_pool(
        Some(Runtime::Tokio1),
        deadpool_postgres::tokio_postgres::NoTls,
    )?)
}

fn env_u16(name: &str, default: u16) -> Result<u16, Box<dyn std::error::Error>> {
    let value = env::var(name).map_or(Ok(default), |value| value.parse::<u16>())?;
    if value == 0 {
        return Err("AIOps database port must be nonzero".into());
    }
    Ok(value)
}

fn validate_database_target(
    config: &deadpool_postgres::tokio_postgres::Config,
    expected_port: u16,
) -> Result<(), Box<dyn std::error::Error>> {
    let local_hosts = config.get_hosts().iter().all(|host| match host {
        deadpool_postgres::tokio_postgres::config::Host::Tcp(host) => {
            host == "127.0.0.1" || host == "localhost"
        }
        #[cfg(unix)]
        deadpool_postgres::tokio_postgres::config::Host::Unix(_) => false,
    });
    if !local_hosts
        || config.get_ports().iter().any(|port| *port != expected_port)
        || config.get_user() != Some("aiops_app")
        || config.get_dbname() != Some("aiops_db")
    {
        return Err(
            "AIOps database URL must target local aiops_app/aiops_db on the configured port".into(),
        );
    }
    Ok(())
}

fn env_u32(name: &str, default: u32, maximum: u32) -> Result<u32, Box<dyn std::error::Error>> {
    let value = env::var(name).map_or(Ok(default), |value| value.parse::<u32>())?;
    if value == 0 || value > maximum {
        return Err("AIOps database timeout is outside its allowed range".into());
    }
    Ok(value)
}

fn env_usize(name: &str, default: usize) -> Result<usize, Box<dyn std::error::Error>> {
    let value = env::var(name).map_or(Ok(default), |value| value.parse::<usize>())?;
    if !(1..=80).contains(&value) {
        return Err("AIOps database pool size must be between 1 and 80".into());
    }
    Ok(value)
}

fn allowed_origins() -> Result<Vec<String>, Box<dyn std::error::Error>> {
    let values = env::var("AIOPS_CORS_ALLOWED_ORIGINS").unwrap_or_default();
    let origins: Vec<String> = values
        .split(',')
        .map(str::trim)
        .filter(|origin| !origin.is_empty())
        .map(str::to_owned)
        .collect();
    if origins.iter().any(|origin| {
        origin == "*"
            || !(origin.starts_with("http://127.0.0.1:")
                || origin.starts_with("http://localhost:")
                || origin.starts_with("https://"))
    }) {
        return Err(
            "AIOPS_CORS_ALLOWED_ORIGINS must contain exact loopback or HTTPS origins".into(),
        );
    }
    Ok(origins)
}

async fn security_headers(mut request: Request, next: Next) -> Response {
    let correlation_id = match request.headers().get("x-correlation-id") {
        None => Uuid::new_v4(),
        Some(value) => match value
            .to_str()
            .ok()
            .and_then(|value| Uuid::parse_str(value).ok())
        {
            Some(correlation_id) => correlation_id,
            None => {
                let correlation_id = Uuid::new_v4();
                let mut response = (
                    StatusCode::BAD_REQUEST,
                    [(header::CONTENT_TYPE, "application/problem+json")],
                    Json(serde_json::json!({
                        "type": "about:blank",
                        "title": "Invalid correlation identifier",
                        "status": StatusCode::BAD_REQUEST.as_u16(),
                        "detail": "X-Correlation-Id must contain a UUID.",
                        "instance": request.uri().path(),
                        "code": "INVALID_CORRELATION_ID",
                        "correlationId": correlation_id,
                    })),
                )
                    .into_response();
                response.headers_mut().insert(
                    "x-correlation-id",
                    HeaderValue::from_str(&correlation_id.to_string())
                        .expect("UUID is a valid header"),
                );
                return response;
            }
        },
    };
    request.headers_mut().insert(
        "x-correlation-id",
        HeaderValue::from_str(&correlation_id.to_string()).expect("UUID is a valid header"),
    );
    let path = request.uri().path().to_owned();
    let response = next.run(request).await;
    let mut response = normalize_problem(response, &path, correlation_id).await;
    let headers = response.headers_mut();
    headers.insert(
        "x-correlation-id",
        HeaderValue::from_str(&correlation_id.to_string()).expect("UUID is a valid header"),
    );
    headers.insert(
        "x-content-type-options",
        HeaderValue::from_static("nosniff"),
    );
    headers.insert("x-frame-options", HeaderValue::from_static("DENY"));
    headers.insert("referrer-policy", HeaderValue::from_static("no-referrer"));
    headers.insert("cache-control", HeaderValue::from_static("no-store"));
    headers.insert(
        "content-security-policy",
        HeaderValue::from_static("default-src 'none'; frame-ancestors 'none'; base-uri 'none'"),
    );
    headers.insert(
        HeaderName::from_static("permissions-policy"),
        HeaderValue::from_static("camera=(), microphone=(), geolocation=()"),
    );
    response
}

/// Preserve application error details while completing the shared Problem contract.
async fn normalize_problem(response: Response, path: &str, correlation_id: Uuid) -> Response {
    if !response.status().is_client_error() && !response.status().is_server_error() {
        return response;
    }
    let (mut parts, body) = response.into_parts();
    let status = parts.status;
    let bytes = axum::body::to_bytes(body, 64 * 1024).await.ok();
    let existing = bytes
        .as_deref()
        .and_then(|bytes| serde_json::from_slice::<serde_json::Value>(bytes).ok());
    let mut problem = existing
        .and_then(|value| value.as_object().cloned())
        .unwrap_or_default();
    let default_code = match status {
        StatusCode::BAD_REQUEST => "INVALID_REQUEST",
        StatusCode::UNAUTHORIZED => "AUTHENTICATION_REQUIRED",
        StatusCode::FORBIDDEN => "ACCESS_DENIED",
        StatusCode::NOT_FOUND => "NOT_FOUND",
        StatusCode::METHOD_NOT_ALLOWED => "METHOD_NOT_ALLOWED",
        StatusCode::SERVICE_UNAVAILABLE => "SERVICE_UNAVAILABLE",
        _ => "INTERNAL_ERROR",
    };
    problem
        .entry("type")
        .or_insert(serde_json::json!("about:blank"));
    problem.entry("title").or_insert(serde_json::json!(
        status.canonical_reason().unwrap_or("Request failed")
    ));
    problem
        .entry("detail")
        .or_insert(serde_json::json!("The request could not be completed."));
    problem
        .entry("code")
        .or_insert(serde_json::json!(default_code));
    problem.insert("status".into(), serde_json::json!(status.as_u16()));
    problem.insert("instance".into(), serde_json::json!(path));
    problem.insert("correlationId".into(), serde_json::json!(correlation_id));
    parts.headers.remove(header::CONTENT_LENGTH);
    parts.headers.insert(
        header::CONTENT_TYPE,
        HeaderValue::from_static("application/problem+json"),
    );
    Response::from_parts(
        parts,
        axum::body::Body::from(serde_json::Value::Object(problem).to_string()),
    )
}

async fn cors(
    State(origins): State<Arc<HashSet<String>>>,
    request: Request,
    next: Next,
) -> Response {
    let origin = request
        .headers()
        .get(axum::http::header::ORIGIN)
        .and_then(|value| value.to_str().ok())
        .map(str::to_owned);
    if origin
        .as_ref()
        .is_some_and(|origin| !origins.contains(origin))
    {
        return axum::http::StatusCode::FORBIDDEN.into_response();
    }

    let is_preflight = request.method() == axum::http::Method::OPTIONS && origin.is_some();
    let mut response = if is_preflight {
        Response::builder()
            .status(axum::http::StatusCode::NO_CONTENT)
            .body(axum::body::Body::empty())
            .expect("empty preflight response is valid")
    } else {
        next.run(request).await
    };
    if let Some(origin) = origin {
        let headers = response.headers_mut();
        if let Ok(value) = HeaderValue::from_str(&origin) {
            headers.insert(axum::http::header::ACCESS_CONTROL_ALLOW_ORIGIN, value);
        }
        headers.insert(
            axum::http::header::ACCESS_CONTROL_ALLOW_CREDENTIALS,
            HeaderValue::from_static("true"),
        );
        headers.insert(
            axum::http::header::ACCESS_CONTROL_ALLOW_METHODS,
            HeaderValue::from_static("GET, POST, PUT, PATCH, DELETE, OPTIONS"),
        );
        headers.insert(
            axum::http::header::ACCESS_CONTROL_ALLOW_HEADERS,
            HeaderValue::from_static(
                "authorization, content-type, x-csrf-token, x-correlation-id, x-healops-location",
            ),
        );
        headers.insert(
            axum::http::header::ACCESS_CONTROL_EXPOSE_HEADERS,
            HeaderValue::from_static("x-correlation-id, location"),
        );
        headers.insert(
            axum::http::header::ACCESS_CONTROL_MAX_AGE,
            HeaderValue::from_static("600"),
        );
        headers.insert(axum::http::header::VARY, HeaderValue::from_static("Origin"));
    }
    response
}

fn spawn_incident_monitor(
    telemetry: Arc<dyn crate::features::observability::application::ports::TelemetrySnapshotSource>,
    monitor: Arc<
        IncidentMonitor<PostgresIncidentObservationStore, BroadcastIncidentEventPublisher>,
    >,
) {
    tokio::spawn(async move {
        let mut interval = tokio::time::interval(Duration::from_secs(3));
        interval.set_missed_tick_behavior(tokio::time::MissedTickBehavior::Skip);
        loop {
            interval.tick().await;
            let Ok(snapshot) = telemetry.latest_snapshot() else {
                continue;
            };
            let services: Vec<_> = snapshot
                .topology
                .nodes
                .into_iter()
                .filter(|node| {
                    !matches!(
                        node.id.as_str(),
                        "aiops-app" | "aiops-postgres" | "aiops_db" | "prometheus"
                    )
                })
                .map(|node| ServiceObservation {
                    service_id: node.id,
                    service_name: node.name,
                    kind: node.kind,
                    state: match node.state {
                        ObservationState::Up => IncidentObservationState::Up,
                        ObservationState::Degraded => IncidentObservationState::Degraded,
                        ObservationState::Down => IncidentObservationState::Down,
                        ObservationState::Unknown => IncidentObservationState::Unknown,
                    },
                    observed_at: observed_at_rfc3339(node.observed_at_unix_ms),
                    requests_per_second: node.requests_per_second,
                    http_p95_milliseconds: node.http_p95_milliseconds,
                    http5xx_rate: node.http5xx_rate,
                })
                .collect();
            monitor.accept(&services).await;
        }
    });
}

#[cfg(test)]
mod tests {
    use deadpool_postgres::tokio_postgres::Config;

    use super::validate_database_target;

    #[tokio::test]
    async fn problem_contract_preserves_code_and_sets_request_identity() {
        use axum::{Json, http::StatusCode, response::IntoResponse};
        let id = uuid::Uuid::new_v4();
        let response = (
            StatusCode::CONFLICT,
            Json(serde_json::json!({
                "code": "BOOTSTRAP_ALREADY_USED", "detail": "Already consumed",
                "instance": "/old", "correlationId": uuid::Uuid::new_v4(),
            })),
        )
            .into_response();
        let response = super::normalize_problem(response, "/api/v1/auth/bootstrap", id).await;
        assert_eq!(response.status(), StatusCode::CONFLICT);
        assert_eq!(
            response.headers()["content-type"],
            "application/problem+json"
        );
        let body = axum::body::to_bytes(response.into_body(), 65536)
            .await
            .unwrap();
        let body: serde_json::Value = serde_json::from_slice(&body).unwrap();
        assert_eq!(body["code"], "BOOTSTRAP_ALREADY_USED");
        assert_eq!(body["instance"], "/api/v1/auth/bootstrap");
        assert_eq!(body["correlationId"], id.to_string());
        assert_eq!(body["status"], 409);
    }

    #[tokio::test]
    async fn framework_error_text_is_not_exposed_as_problem_detail() {
        use axum::{http::StatusCode, response::IntoResponse};
        let response = (
            StatusCode::INTERNAL_SERVER_ERROR,
            "private infrastructure error",
        )
            .into_response();
        let response =
            super::normalize_problem(response, "/api/v1/incidents", uuid::Uuid::new_v4()).await;
        let body = axum::body::to_bytes(response.into_body(), 65536)
            .await
            .unwrap();
        let body: serde_json::Value = serde_json::from_slice(&body).unwrap();
        assert_eq!(body["code"], "INTERNAL_ERROR");
        assert!(!body.to_string().contains("private infrastructure"));
    }

    fn valid_target() -> Config {
        let mut config = Config::new();
        config
            .host("127.0.0.1")
            .port(55432)
            .user("aiops_app")
            .dbname("aiops_db");
        config
    }

    #[test]
    fn database_target_requires_loopback_expected_port_and_aiops_identity() {
        assert!(validate_database_target(&valid_target(), 55432).is_ok());

        let mut remote = valid_target();
        remote.host("192.0.2.1");
        assert!(validate_database_target(&remote, 55432).is_err());

        let mut wrong_user = valid_target();
        wrong_user.user("products_service");
        assert!(validate_database_target(&wrong_user, 55432).is_err());

        let mut wrong_database = valid_target();
        wrong_database.dbname("products_db");
        assert!(validate_database_target(&wrong_database, 55432).is_err());

        assert!(validate_database_target(&valid_target(), 55433).is_err());
    }
}
