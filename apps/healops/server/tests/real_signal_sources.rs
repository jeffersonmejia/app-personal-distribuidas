//! Guarded integration test for the real microservices, Prometheus, and container
//! observer signal path. It is ignored by default because it stops one disposable
//! test container for a short, controlled dependency-failure scenario.

use std::{env, error::Error, fs, process::Stdio, sync::Arc, time::Duration};

use aiops_platform::features::{
    incidents::application::ports::{IncidentCounts, IncidentMetrics, IncidentReadError},
    observability::{
        application::ports::TelemetrySnapshotSource,
        infrastructure::{
            collector::{
                DatabasePoolOccupancySource, DependencyFailureRatio, PrometheusHttpAdapter,
                PrometheusHttpConfig,
            },
            prometheus::{InstantMetric, PrometheusEndpoint},
        },
    },
};
use async_trait::async_trait;
use reqwest::{Client, Response, StatusCode, header::HeaderValue};
use serde_json::{Value, json};
use tokio::{
    process::Command,
    time::{sleep, timeout},
};
use uuid::Uuid;

const AUTH_URL: &str = "http://127.0.0.1:18081";
const PRODUCTS_URL: &str = "http://127.0.0.1:18082";
const ORDERS_URL: &str = "http://127.0.0.1:18083";
const OBSERVER_METRICS_URL: &str = "http://127.0.0.1:9091/metrics";
const PROMETHEUS_URL: &str = "http://127.0.0.1:9090";
const AIOPS_METRICS_URL: &str = "http://127.0.0.1:8080/actuator/prometheus";
const WSL_DISTRIBUTION: &str = "Ubuntu";
const MAX_WAIT: Duration = Duration::from_secs(30);
// Human-controlled cold startup is setup, separate from stage004's automated
// 30s recovery acceptance. This scenario never approves that acceptance gate.
const MANUAL_STARTUP_WAIT: Duration = Duration::from_secs(90);
type TestResult<T> = Result<T, Box<dyn Error + Send + Sync>>;

struct NoIncidentMetrics;

#[async_trait]
impl IncidentMetrics for NoIncidentMetrics {
    async fn counts(&self) -> Result<IncidentCounts, IncidentReadError> {
        Ok(IncidentCounts {
            active: 0,
            resolved_24h: 0,
        })
    }
}

/// Fallback restoration is restricted to this test's new products container.
struct ProductsContainerGuard {
    container_name: String,
    armed: bool,
}

impl ProductsContainerGuard {
    fn new(container_name: String) -> Self {
        Self {
            container_name,
            armed: false,
        }
    }

    async fn stop(&mut self) -> TestResult<()> {
        self.armed = true;
        docker_command(&["stop", "--time", "2", &self.container_name]).await
    }

    async fn start(&self) -> TestResult<()> {
        docker_command(&["start", &self.container_name]).await
    }

    fn disarm(&mut self) {
        self.armed = false;
    }
}

impl Drop for ProductsContainerGuard {
    fn drop(&mut self) {
        if !self.armed {
            return;
        }
        // This is a final safety net if an assertion unwinds before the awaited
        // restoration path. The command is fixed to this generated test container.
        let _ = std::process::Command::new("wsl.exe")
            .args([
                "-d",
                WSL_DISTRIBUTION,
                "--",
                "docker",
                "start",
                &self.container_name,
            ])
            .stdin(Stdio::null())
            .stdout(Stdio::null())
            .stderr(Stdio::null())
            .spawn();
    }
}

#[tokio::test]
#[ignore = "requires disposable real lab services, Prometheus and the WSL observer"]
async fn real_signals_follow_products_dependency_failure_and_recovery() {
    let result = real_signals_scenario().await;
    if let Err(error) = result {
        panic!("real signal source scenario failed: {error}");
    }
}

async fn real_signals_scenario() -> TestResult<()> {
    if env::var("AIOPS_STAGE003_REAL_SIGNALS").as_deref() != Ok("1") {
        return Err("AIOPS_STAGE003_REAL_SIGNALS must equal 1".into());
    }
    let suffix = required_env("AIOPS_OBSERVER_CONTAINER_SUFFIX")?;
    validate_test_suffix(&suffix)?;

    let username = required_env("LAB_E2E_USERNAME")?;
    let password = required_env("LAB_E2E_PASSWORD")?;
    if username.len() < 3 || !(14..=72).contains(&password.len()) {
        return Err(
            "microservices integration credentials do not meet the configured bounds".into(),
        );
    }
    let secret_path = required_env("LAB_AUTH_BOOTSTRAP_SECRET_FILE")?;
    let bootstrap_secret = fs::read_to_string(secret_path)?;
    let bootstrap_secret = bootstrap_secret.trim();
    if bootstrap_secret.len() < 32 {
        return Err("microservices bootstrap secret is unavailable or too short".into());
    }

    let client = Client::builder()
        .connect_timeout(Duration::from_secs(1))
        .timeout(Duration::from_secs(4))
        .redirect(reqwest::redirect::Policy::none())
        .no_proxy()
        .build()?;
    let setup_client = Client::builder()
        .connect_timeout(Duration::from_secs(1))
        .timeout(Duration::from_secs(30))
        .redirect(reqwest::redirect::Policy::none())
        .no_proxy()
        .build()?;
    wait_for_observer_exporter(&client).await?;

    let adapter = Arc::new(
        PrometheusHttpAdapter::new(
            PrometheusEndpoint::new(PROMETHEUS_URL).map_err(|_| "invalid local Prometheus URL")?,
            PrometheusHttpConfig::default(),
            Arc::new(NoIncidentMetrics),
        )
        .map_err(|_| "could not configure the real Prometheus adapter")?,
    );
    let polling = adapter.start_polling();
    let initial_snapshot = timeout(Duration::from_secs(10), adapter.collect_snapshot())
        .await
        .map_err(|_| "initial real Prometheus snapshot timed out")?
        .map_err(|_| "initial real Prometheus snapshot failed")?;
    if initial_snapshot.overview.observed_at_unix_ms.is_none() {
        return Err("real Prometheus snapshot did not carry an observation timestamp".into());
    }

    let auth = bootstrap_and_login(&setup_client, &username, &password, bootstrap_secret).await?;
    let product_id = select_test_product(&setup_client, &auth).await?;

    expect_order_status(
        &setup_client,
        &auth,
        &product_id,
        StatusCode::CREATED,
        "healthy product dependency",
    )
    .await?;
    wait_for_two_prometheus_counter_samples(&client).await?;
    wait_for_healthy_signals(&adapter).await?;
    let healthy = signal_evidence(&adapter)?;
    let development_inference = wait_for_development_inference(&client, &auth, &product_id).await?;

    let product_container = format!("microservices-products{suffix}");
    let mut container_guard = ProductsContainerGuard::new(product_container);
    container_guard.stop().await?;
    let stop_completed_at = chrono::Utc::now().timestamp_millis();

    expect_order_status(
        &client,
        &auth,
        &product_id,
        StatusCode::SERVICE_UNAVAILABLE,
        "stopped products dependency",
    )
    .await?;
    wait_for_two_prometheus_counter_samples(&client).await?;
    wait_for_failure_signals(&adapter).await?;
    let failure = signal_evidence(&adapter)?;
    let failure_observed_at = chrono::Utc::now().timestamp_millis();
    let hybrid_diagnosis = wait_for_hybrid_evidence(&client, &auth, &product_id).await?;

    let manual_restart_requested_at = chrono::Utc::now().timestamp_millis();
    container_guard.start().await?;
    wait_for_products_ready(&client, &auth, &adapter).await?;
    let manual_restoration_verified_at = chrono::Utc::now().timestamp_millis();
    container_guard.disarm();
    let restored = signal_evidence(&adapter)?;
    if let Ok(path) = env::var("AIOPS_STAGE003_SIGNAL_EVIDENCE_FILE") {
        fs::write(
            path,
            serde_json::to_vec_pretty(&json!({
                "schemaVersion": 1,
                "telemetry": "real_local_services",
                "verdict": "PASS",
                "healthy": healthy,
                "developmentInference": development_inference,
                "hybridDiagnosis": hybrid_diagnosis,
                "failure": failure,
                "restored": restored,
                "stopCompletedAtUnixMs": stop_completed_at,
                "failureSignalsObservedAtUnixMs": failure_observed_at,
                "manualRestartRequestedAtUnixMs": manual_restart_requested_at,
                "manualRestorationVerifiedAtUnixMs": manual_restoration_verified_at,
                "manualRestorationElapsedMs": manual_restoration_verified_at - manual_restart_requested_at,
                "automatedRecoveryAcceptance": "NOT_EVALUATED",
                "note": "Timing starts after docker stop completes; not an incident t0/t1 acceptance measurement. Service restoration is verified by authenticated HTTP and runtime state, not circuit breaker."
            }))?,
        )?;
    }
    polling.abort();
    Ok(())
}

async fn wait_for_hybrid_evidence(
    client: &Client,
    token: &str,
    product_id: &str,
) -> TestResult<Value> {
    let database_url = required_env("AIOPS_DATABASE_URL")?;
    let url = reqwest::Url::parse(&database_url).map_err(|_| "invalid isolated database URL")?;
    if url.host_str() != Some("127.0.0.1")
        || url.port() != Some(55441)
        || url.path() != "/aiops_db"
        || url.username() != "aiops_app"
    {
        return Err(
            "hybrid evidence inspection requires the disposable database on 127.0.0.1:55441".into(),
        );
    }
    let mut config = deadpool_postgres::Config::new();
    config.url = Some(database_url);
    let pool = config
        .create_pool(
            Some(deadpool_postgres::Runtime::Tokio1),
            deadpool_postgres::tokio_postgres::NoTls,
        )
        .map_err(|_| "isolated evidence pool configuration failed")?;
    let connection = pool
        .get()
        .await
        .map_err(|_| "isolated evidence database unavailable")?;
    let deadline = std::time::Instant::now() + Duration::from_secs(20);
    loop {
        let row = connection.query_opt(
            "SELECT e.evidence,i.probable_cause,i.confidence,t.event_type FROM aiops.ops_diagnosis_evidence e JOIN aiops.ops_incidents i ON i.id=e.incident_id JOIN aiops.ops_incident_events t ON t.id=e.event_id WHERE i.service_id='microservices-orders' ORDER BY e.window_end DESC,e.created_at DESC,e.id DESC LIMIT 1", &[])
            .await.map_err(|_| "hybrid evidence query failed")?;
        if let Some(row) = row {
            let evidence: Value = row.get("evidence");
            let kind = evidence
                .pointer("/outcome/conclusion/kind")
                .and_then(Value::as_str)
                .ok_or("persisted hybrid conclusion is missing")?;
            if !["probable_origin", "ambiguous", "unknown"].contains(&kind)
                || evidence.pointer("/outcome/decisionEligible") != Some(&Value::Bool(false))
                || evidence.pointer("/outcome/model/decisionEligible") != Some(&Value::Bool(false))
                || evidence.pointer("/outcome/model/advisoryOnly") != Some(&Value::Bool(true))
                || row.get::<_, String>("event_type") != "DIAGNOSIS"
                || row.get::<_, Option<f64>>("confidence").is_some()
            {
                return Err(
                    "development hybrid evidence violated its persisted eligibility contract"
                        .into(),
                );
            }
            if kind != "probable_origin" && row.get::<_, Option<String>>("probable_cause").is_some()
            {
                return Err("ambiguous/unknown hybrid evidence left a stale probable cause".into());
            }
            return Ok(evidence);
        }
        if std::time::Instant::now() >= deadline {
            return Err(
                "the real runtime did not persist model/topology/chronology diagnosis evidence"
                    .into(),
            );
        }
        // Maintain actual failing attempts while awaiting the real monitor and
        // model worker. No failure class or diagnostic conclusion is forced.
        expect_order_status(
            client,
            token,
            product_id,
            StatusCode::SERVICE_UNAVAILABLE,
            "hybrid fault evidence traffic",
        )
        .await?;
        sleep(Duration::from_millis(500)).await;
    }
}

async fn wait_for_development_inference(
    client: &Client,
    token: &str,
    product_id: &str,
) -> TestResult<Value> {
    let started = std::time::Instant::now();
    let deadline = started + Duration::from_secs(90);
    loop {
        // Real authenticated traffic supplies measured attempts for consecutive
        // one-second windows. This creates orders, never synthetic metric values.
        expect_order_status(
            client,
            token,
            product_id,
            StatusCode::CREATED,
            "window warmup traffic",
        )
        .await?;
        let response = client.get(AIOPS_METRICS_URL).send().await?;
        let body = require_status(response, StatusCode::OK, "development inference metrics")
            .await?
            .text()
            .await?;
        let metric = |name: &str| -> Option<f64> {
            body.lines()
                .find(|line| {
                    line.starts_with(&format!("{name}{{"))
                        && line.contains("application=\"aiops-app\"")
                        && line.contains("service=\"microservices-orders\"")
                })
                .and_then(|line| line.split_whitespace().last())
                .and_then(|value| value.parse::<f64>().ok())
                .filter(|value| value.is_finite())
        };
        if metric("aiops_development_inference_available") == Some(1.0)
            && metric("aiops_development_inference_eligible_for_decision") == Some(0.0)
            && let Some(window_end) = metric("aiops_development_inference_window_end_seconds")
            && let Some(probability) = metric("aiops_development_prediction_probability_60s")
            && (0.0..=1.0).contains(&probability)
            && (0.0..=4.0).contains(&(chrono::Utc::now().timestamp() as f64 - window_end))
        {
            return Ok(json!({
                "source": "real authenticated Orders→Products traffic",
                "windowEndUnixSeconds": window_end,
                "predictionProbability60s": probability,
                "eligibleForDecision": false,
                "warmupElapsedMs": started.elapsed().as_millis(),
                "note": "Both checksum-validated synthetic ONNX tasks ran in the actual Rust runtime on CPU; this is compatibility evidence, not external model evaluation."
            }));
        }
        if std::time::Instant::now() >= deadline {
            return Err("real consecutive telemetry did not reach the development CPU inference worker within 90 seconds".into());
        }
        sleep(Duration::from_millis(500)).await;
    }
}

fn signal_evidence(adapter: &PrometheusHttpAdapter) -> TestResult<Value> {
    let pools = adapter
        .latest_database_pool_occupancy()
        .map_err(|_| "pool evidence unavailable")?;
    let containers = adapter
        .latest_container_runtime_samples()
        .map_err(|_| "container evidence unavailable")?;
    let dependencies = adapter
        .latest_dependency_failure_ratios()
        .map_err(|_| "dependency evidence unavailable")?;
    Ok(json!({
        "capturedAtUnixMs": chrono::Utc::now().timestamp_millis(),
        "pools": pools.into_iter().map(|sample| json!({
            "application": sample.application,
            "observedAtUnixMs": sample.observed_at_unix_ms,
            "source": format!("{:?}", sample.source),
            "active": sample.active_connections,
            "maximum": sample.maximum_connections,
            "ratio": sample.active_ratio
        })).collect::<Vec<_>>(),
        "containers": containers.into_iter().map(|sample| json!({
            "application": sample.application,
            "observedAtUnixMs": sample.observed_at_unix_ms,
            "running": sample.running
        })).collect::<Vec<_>>(),
        "dependencies": dependencies.into_iter().map(|sample| json!({
            "application": sample.application,
            "dependency": sample.dependency,
            "observedAtUnixMs": sample.observed_at_unix_ms,
            "failureRatio": sample.failure_ratio
        })).collect::<Vec<_>>()
    }))
}

fn required_env(name: &str) -> TestResult<String> {
    env::var(name)
        .map_err(|_| format!("required test environment variable {name} is missing").into())
}

fn validate_test_suffix(suffix: &str) -> TestResult<()> {
    let Some(run_id) = suffix.strip_prefix("-s003signals-") else {
        return Err("container suffix must be -s003signals-<8 lowercase hex>".into());
    };
    if run_id.len() != 8
        || !run_id
            .bytes()
            .all(|byte| byte.is_ascii_hexdigit() && !byte.is_ascii_uppercase())
    {
        return Err("container suffix must be -s003signals-<8 lowercase hex>".into());
    }
    Ok(())
}

async fn wait_for_observer_exporter(client: &Client) -> TestResult<()> {
    timeout(MAX_WAIT, async {
        loop {
            if let Ok(response) = client.get(OBSERVER_METRICS_URL).send().await
                && response.status() == StatusCode::OK
                && let Ok(body) = response.text().await
                && [
                    "microservices-auth",
                    "microservices-products",
                    "microservices-orders",
                ]
                .iter()
                .all(|application| {
                    body.lines().any(|line| {
                        line.starts_with(&format!(
                            "aiops_container_running{{application=\"{application}\"}} 1"
                        ))
                    })
                })
            {
                return Ok::<(), &'static str>(());
            }
            sleep(Duration::from_secs(1)).await;
        }
    })
    .await
    .map_err(|_| "observer did not expose all three running containers within 30 seconds")??;
    Ok(())
}

async fn bootstrap_and_login(
    client: &Client,
    username: &str,
    password: &str,
    bootstrap_secret: &str,
) -> TestResult<String> {
    let setup_started = std::time::Instant::now();
    let bootstrap = client
        .post(format!("{AUTH_URL}/api/v1/auth/bootstrap"))
        // Cold BCrypt setup under the real 0.5-CPU limit is not a nominal load
        // assertion. Keep regular requests at 4s and leave K6 p95 unchanged.
        .timeout(Duration::from_secs(30))
        .header("X-Lab-Auth-Bootstrap-Key", bootstrap_secret)
        .json(&json!({"username": username, "password": password}))
        .send()
        .await
        .map_err(|error| {
            if error.is_timeout() {
                "microservices auth bootstrap setup timed out"
            } else {
                "microservices auth bootstrap transport failed"
            }
        })?;
    require_status(
        bootstrap,
        StatusCode::CREATED,
        "microservices auth bootstrap",
    )
    .await?;
    println!(
        "Microservices bootstrap setup completed in {} ms",
        setup_started.elapsed().as_millis()
    );

    let login_started = std::time::Instant::now();
    let login = client
        .post(format!("{AUTH_URL}/api/v1/auth/login"))
        .timeout(Duration::from_secs(30))
        .json(&json!({"username": username, "password": password}))
        .send()
        .await?;
    let login = require_status(login, StatusCode::OK, "microservices auth login").await?;
    println!(
        "Microservices login setup completed in {} ms",
        login_started.elapsed().as_millis()
    );
    let body: Value = login.json().await?;
    let token = body
        .get("accessToken")
        .and_then(Value::as_str)
        .filter(|token| !token.is_empty())
        .ok_or("microservices auth response did not contain an access token")?;
    Ok(token.to_owned())
}

async fn select_test_product(client: &Client, token: &str) -> TestResult<String> {
    let response = client
        .get(format!("{PRODUCTS_URL}/api/v1/products?page=0&size=100"))
        .bearer_auth(token)
        .send()
        .await?;
    let response =
        require_status(response, StatusCode::OK, "microservices products catalog").await?;
    let body: Value = response.json().await?;
    let product_id = body
        .get("items")
        .and_then(Value::as_array)
        .and_then(|items| {
            items
                .iter()
                .find(|item| item.get("testData").and_then(Value::as_bool) == Some(true))
        })
        .and_then(|item| item.get("id"))
        .and_then(Value::as_str)
        .ok_or("catalog did not expose a test-data product")?;
    Ok(product_id.to_owned())
}

async fn expect_order_status(
    client: &Client,
    token: &str,
    product_id: &str,
    expected: StatusCode,
    scenario: &str,
) -> TestResult<()> {
    let idempotency_key = Uuid::new_v4().to_string();
    let response = client
        .post(format!("{ORDERS_URL}/api/v1/orders"))
        .bearer_auth(token)
        .header("Idempotency-Key", HeaderValue::from_str(&idempotency_key)?)
        .json(&json!({
            "items": [{"productId": product_id, "quantity": 1}]
        }))
        .send()
        .await?;
    let actual = response.status();
    if actual != expected {
        return Err(format!(
            "orders request for {scenario} returned HTTP {actual}, expected {expected}"
        )
        .into());
    }
    Ok(())
}

async fn require_status(
    response: Response,
    expected: StatusCode,
    operation: &str,
) -> TestResult<Response> {
    let actual = response.status();
    if actual != expected {
        return Err(format!("{operation} returned HTTP {actual}, expected {expected}").into());
    }
    Ok(response)
}

async fn wait_for_healthy_signals(adapter: &PrometheusHttpAdapter) -> TestResult<()> {
    timeout(MAX_WAIT, async {
        loop {
            let pools = adapter.latest_database_pool_occupancy().unwrap_or_default();
            let containers = adapter
                .latest_container_runtime_samples()
                .unwrap_or_default();
            let snapshot_is_fresh = adapter.latest_snapshot().is_ok_and(|snapshot| {
                snapshot.overview.observed_at_unix_ms.is_some()
                    && [
                        "microservices-auth",
                        "microservices-products",
                        "microservices-orders",
                    ]
                    .iter()
                    .all(|application| {
                        snapshot.topology.nodes.iter().any(|node| {
                            node.id == *application
                                && node.jvm_heap_usage_ratio.is_some_and(|value| {
                                    value.is_finite() && (0.0..=1.0).contains(&value)
                                })
                                && node.system_memory_usage_ratio.is_some_and(|value| {
                                    value.is_finite() && (0.0..=1.0).contains(&value)
                                })
                        })
                    })
            });
            let has_rust_pool = pools.iter().any(|sample| {
                sample.application == "aiops-app"
                    && sample.source == DatabasePoolOccupancySource::RustPool
            });
            let has_all_hikari = [
                "microservices-auth",
                "microservices-products",
                "microservices-orders",
            ]
            .iter()
            .all(|application| {
                pools.iter().any(|sample| {
                    sample.application == *application
                        && sample.source == DatabasePoolOccupancySource::Hikari
                })
            });
            let all_lab_containers_running = [
                "microservices-auth",
                "microservices-products",
                "microservices-orders",
            ]
            .iter()
            .all(|application| {
                containers
                    .iter()
                    .any(|sample| sample.application == *application && sample.running)
            });
            if has_rust_pool
                && has_all_hikari
                && all_lab_containers_running
                && containers.len() == 3
                && snapshot_is_fresh
            {
                return Ok::<(), &'static str>(());
            }
            sleep(Duration::from_secs(1)).await;
        }
    })
    .await
    .map_err(|_| "real pool/container signals did not become fresh within 30 seconds")??;
    Ok(())
}

async fn wait_for_failure_signals(adapter: &PrometheusHttpAdapter) -> TestResult<()> {
    timeout(MAX_WAIT, async {
        loop {
            let containers = adapter
                .latest_container_runtime_samples()
                .unwrap_or_default();
            let dependency_ratios: Vec<DependencyFailureRatio> = adapter
                .latest_dependency_failure_ratios()
                .unwrap_or_default();
            let products_down = containers
                .iter()
                .any(|sample| sample.application == "microservices-products" && !sample.running);
            let dependency_failed = dependency_ratios.iter().any(|sample| {
                sample.application == "microservices-orders"
                    && sample.dependency == "microservices-products"
                    && sample.failure_ratio > 0.0
            });
            if products_down && dependency_failed {
                return Ok::<(), &'static str>(());
            }
            sleep(Duration::from_secs(1)).await;
        }
    })
    .await
    .map_err(|_| "real failure signals did not become fresh within 30 seconds")??;
    Ok(())
}

async fn wait_for_products_ready(
    client: &Client,
    token: &str,
    adapter: &PrometheusHttpAdapter,
) -> TestResult<()> {
    timeout(MANUAL_STARTUP_WAIT, async {
        loop {
            let response = client
                .get(format!("{PRODUCTS_URL}/api/v1/products?page=0&size=1"))
                .bearer_auth(token)
                .send()
                .await;
            let products_ready = response
                .as_ref()
                .is_ok_and(|response| response.status() == StatusCode::OK);
            let observer_reports_running = adapter
                .latest_container_runtime_samples()
                .unwrap_or_default()
                .iter()
                .any(|sample| sample.application == "microservices-products" && sample.running);
            if products_ready && observer_reports_running {
                return Ok::<(), &'static str>(());
            }
            sleep(Duration::from_secs(1)).await;
        }
    })
    .await
    .map_err(|_| "products service and observer did not finish the manual cold startup within 90 seconds")??;
    Ok(())
}

async fn wait_for_two_prometheus_counter_samples(client: &Client) -> TestResult<()> {
    let expression = InstantMetric::MicroservicesOrdersProductsCounterObservedAt.expression();
    timeout(MAX_WAIT, async {
        let mut prior_timestamp: Option<f64> = None;
        let mut distinct_scrapes = 0_u8;
        loop {
            let mut url = reqwest::Url::parse(&format!("{PROMETHEUS_URL}/api/v1/query"))
                .map_err(|_| "fixed Prometheus URL could not be parsed")?;
            url.query_pairs_mut()
                .append_pair("query", expression.as_str());
            let response = client.get(url).send().await;
            if let Ok(response) = response
                && response.status() == StatusCode::OK
                && let Ok(body) = response.json::<Value>().await
                && let Some(timestamp) = body
                    .pointer("/data/result/0/value/1")
                    .and_then(Value::as_str)
                    .and_then(|value| value.parse::<f64>().ok())
            {
                if prior_timestamp.is_some_and(|previous| timestamp > previous) {
                    distinct_scrapes = distinct_scrapes.saturating_add(1);
                }
                prior_timestamp = Some(timestamp);
                if distinct_scrapes >= 1 {
                    return Ok::<(), &'static str>(());
                }
            }
            sleep(Duration::from_secs(1)).await;
        }
    })
    .await
    .map_err(
        |_| "Prometheus did not provide two distinct counter scrape timestamps within 30 seconds",
    )??;
    Ok(())
}

async fn docker_command(args: &[&str]) -> TestResult<()> {
    let mut command = Command::new("wsl.exe");
    command
        .arg("-d")
        .arg(WSL_DISTRIBUTION)
        .arg("--")
        .arg("docker")
        .args(args)
        .stdin(Stdio::null())
        .stdout(Stdio::null())
        .stderr(Stdio::null())
        .kill_on_drop(true);
    let output = timeout(Duration::from_secs(10), command.output())
        .await
        .map_err(|_| "fixed products container command timed out")??;
    if !output.status.success() {
        return Err("fixed disposable products container command failed".into());
    }
    Ok(())
}
