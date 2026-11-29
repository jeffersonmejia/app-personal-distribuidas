//! Synthetic Prometheus fixture for local stage 003 browser/integration tests.
//!
//! This binary is never wired into the production AIOps server. It binds only
//! to `127.0.0.1:9090` and labels every response as synthetic test telemetry.

use std::{
    net::{Ipv4Addr, SocketAddr},
    sync::{Arc, RwLock},
    time::{SystemTime, UNIX_EPOCH},
};

use aiops_platform::features::observability::infrastructure::prometheus::{
    InstantMetric, LatencyQuantile, RangeMetric,
};
use axum::{
    Json, Router,
    extract::{Query, State},
    http::StatusCode,
    response::IntoResponse,
    routing::get,
};
use serde::{Deserialize, Serialize};
use serde_json::{Value, json};

const APPLICATIONS: [&str; 4] = [
    "aiops-app",
    "microservices-auth",
    "microservices-products",
    "microservices-orders",
];
const PRODUCTS_APPLICATION: &str = "microservices-products";
const MAX_QUERY_LENGTH: usize = 4_096;

#[derive(Clone, Copy, Debug, Deserialize, Eq, PartialEq, Serialize)]
#[serde(rename_all = "SCREAMING_SNAKE_CASE")]
enum ProductState {
    Up,
    Down,
}

#[derive(Clone)]
struct FixtureState(Arc<RwLock<ProductState>>);

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct SetProductState {
    state: ProductState,
}

#[derive(Deserialize)]
struct PrometheusQuery {
    query: String,
    time: Option<f64>,
}

#[derive(Serialize)]
struct FixtureStateResponse {
    state: ProductState,
    fixture: &'static str,
}

fn app() -> Router {
    let state = FixtureState(Arc::new(RwLock::new(ProductState::Up)));
    Router::new()
        .route("/__test/health", get(health))
        .route("/__test/state", get(read_state).post(set_state))
        .route("/api/v1/query", get(query_instant))
        .route("/api/v1/query_range", get(query_range))
        .with_state(state)
}

async fn health() -> Json<Value> {
    Json(json!({
        "status": "UP",
        "fixture": "SYNTHETIC_TEST_ONLY"
    }))
}

async fn read_state(State(state): State<FixtureState>) -> impl IntoResponse {
    match state.0.read() {
        Ok(product_state) => (
            StatusCode::OK,
            Json(FixtureStateResponse {
                state: *product_state,
                fixture: "SYNTHETIC_TEST_ONLY",
            }),
        )
            .into_response(),
        Err(_) => StatusCode::SERVICE_UNAVAILABLE.into_response(),
    }
}

async fn set_state(
    State(state): State<FixtureState>,
    Json(request): Json<SetProductState>,
) -> impl IntoResponse {
    match state.0.write() {
        Ok(mut product_state) => {
            *product_state = request.state;
            (
                StatusCode::OK,
                Json(FixtureStateResponse {
                    state: *product_state,
                    fixture: "SYNTHETIC_TEST_ONLY",
                }),
            )
                .into_response()
        }
        Err(_) => StatusCode::SERVICE_UNAVAILABLE.into_response(),
    }
}

async fn query_instant(
    State(state): State<FixtureState>,
    Query(params): Query<PrometheusQuery>,
) -> impl IntoResponse {
    if params.query.len() > MAX_QUERY_LENGTH {
        return unsupported_query();
    }
    let Some(metric) = parse_instant_metric(&params.query) else {
        return unsupported_query();
    };
    let Ok(product_state) = state.0.read() else {
        return StatusCode::SERVICE_UNAVAILABLE.into_response();
    };
    let Ok(now) = now_unix_seconds() else {
        return StatusCode::SERVICE_UNAVAILABLE.into_response();
    };
    let timestamp = params.time.unwrap_or(now.floor());
    if !timestamp.is_finite() || timestamp < 0.0 || timestamp > now {
        return unsupported_query();
    }

    Json(json!({
        "status": "success",
        "data": {
            "resultType": "vector",
            "result": instant_results(metric, *product_state, timestamp)
        }
    }))
    .into_response()
}

async fn query_range(Query(params): Query<PrometheusQuery>) -> impl IntoResponse {
    if params.query.len() > MAX_QUERY_LENGTH || parse_range_metric(&params.query).is_none() {
        return unsupported_query();
    }

    Json(json!({
        "status": "success",
        "data": {
            "resultType": "matrix",
            "result": []
        }
    }))
    .into_response()
}

fn parse_instant_metric(query: &str) -> Option<InstantMetric> {
    let supported = [
        InstantMetric::ServiceUpByJob,
        InstantMetric::ServiceScrapeTimestampByJob,
        InstantMetric::RequestsPerSecondByApplication,
        InstantMetric::ServerErrorsPerSecondByApplication,
        InstantMetric::LatencyByApplication(LatencyQuantile::P50),
        InstantMetric::LatencyByApplication(LatencyQuantile::P95),
        InstantMetric::LatencyByApplication(LatencyQuantile::P99),
        InstantMetric::ProcessCpuByApplication,
        InstantMetric::SystemMemoryRatioByApplication,
        InstantMetric::HeapUsedBytesByApplication,
        InstantMetric::HeapMaxBytesByApplication,
        InstantMetric::DatabasePoolActiveByApplication,
        InstantMetric::DatabasePoolMaximumByApplication,
        InstantMetric::DatabasePoolActiveObservedAtByApplication,
        InstantMetric::DatabasePoolMaximumObservedAtByApplication,
        InstantMetric::MicroservicesOrdersProductsFailureRatio,
        InstantMetric::MicroservicesOrdersProductsCounterObservedAt,
        InstantMetric::ContainerRunningByApplication,
        InstantMetric::ContainerObservedAtByApplication,
    ];
    supported
        .into_iter()
        .find(|metric| metric.expression() == query)
}

fn parse_range_metric(query: &str) -> Option<RangeMetric> {
    let supported = [
        RangeMetric::RequestsPerSecondByApplication,
        RangeMetric::ServerErrorRate,
        RangeMetric::Latency(LatencyQuantile::P50),
        RangeMetric::Latency(LatencyQuantile::P95),
        RangeMetric::Latency(LatencyQuantile::P99),
    ];
    supported
        .into_iter()
        .find(|metric| metric.expression() == query)
}

fn instant_results(
    metric: InstantMetric,
    product_state: ProductState,
    timestamp: f64,
) -> Vec<Value> {
    let dependency_metric = matches!(
        metric,
        InstantMetric::MicroservicesOrdersProductsFailureRatio
            | InstantMetric::MicroservicesOrdersProductsCounterObservedAt
    );
    let container_metric = matches!(
        metric,
        InstantMetric::ContainerRunningByApplication
            | InstantMetric::ContainerObservedAtByApplication
    );
    APPLICATIONS
        .iter()
        .filter(|application| {
            (!dependency_metric || **application == "microservices-orders")
                && (!container_metric || **application != "aiops-app")
        })
        .map(|application| {
            let label_name = metric.label_name();
            let value = instant_value(metric, application, product_state, timestamp);
            let mut labels = serde_json::Map::new();
            labels.insert(label_name.to_owned(), json!(application));
            if dependency_metric {
                labels.insert("dependency".to_owned(), json!("microservices-products"));
            }
            if label_name == "job" {
                labels.insert(
                    "instance".to_owned(),
                    json!(format!("fixture-{application}")),
                );
            }
            if matches!(
                metric,
                InstantMetric::DatabasePoolActiveByApplication
                    | InstantMetric::DatabasePoolMaximumByApplication
                    | InstantMetric::DatabasePoolActiveObservedAtByApplication
                    | InstantMetric::DatabasePoolMaximumObservedAtByApplication
            ) {
                labels.insert(
                    "pool_source".to_owned(),
                    json!(if *application == "aiops-app" {
                        "rust"
                    } else {
                        "hikari"
                    }),
                );
            }
            json!({
                "metric": labels,
                "value": [timestamp, value.to_string()]
            })
        })
        .collect()
}

fn instant_value(
    metric: InstantMetric,
    application: &str,
    product_state: ProductState,
    timestamp: f64,
) -> f64 {
    match metric {
        InstantMetric::ServiceUpByJob => {
            if application == PRODUCTS_APPLICATION && product_state == ProductState::Down {
                0.0
            } else {
                1.0
            }
        }
        InstantMetric::ServiceScrapeTimestampByJob => timestamp,
        InstantMetric::RequestsPerSecondByApplication => 10.0,
        InstantMetric::ServerErrorsPerSecondByApplication => 0.0,
        InstantMetric::LatencyByApplication(LatencyQuantile::P50) => 0.02,
        InstantMetric::LatencyByApplication(LatencyQuantile::P95) => 0.04,
        InstantMetric::LatencyByApplication(LatencyQuantile::P99) => 0.06,
        InstantMetric::ProcessCpuByApplication => 0.2,
        InstantMetric::SystemMemoryRatioByApplication => 0.4,
        InstantMetric::HeapUsedBytesByApplication => 30.0,
        InstantMetric::HeapMaxBytesByApplication => 100.0,
        InstantMetric::MicroservicesOrdersProductsFailureRatio => 0.0,
        InstantMetric::ContainerRunningByApplication => {
            if application == PRODUCTS_APPLICATION && product_state == ProductState::Down {
                0.0
            } else {
                1.0
            }
        }
        InstantMetric::MicroservicesOrdersProductsCounterObservedAt
        | InstantMetric::ContainerObservedAtByApplication => timestamp,
        InstantMetric::DatabasePoolActiveByApplication => 3.0,
        InstantMetric::DatabasePoolMaximumByApplication => 10.0,
        InstantMetric::DatabasePoolActiveObservedAtByApplication
        | InstantMetric::DatabasePoolMaximumObservedAtByApplication => timestamp,
    }
}

fn unsupported_query() -> axum::response::Response {
    (
        StatusCode::BAD_REQUEST,
        Json(json!({
            "status": "error",
            "errorType": "bad_data",
            "error": "query is not supported by the synthetic stage 003 fixture"
        })),
    )
        .into_response()
}

fn now_unix_seconds() -> Result<f64, std::time::SystemTimeError> {
    Ok(SystemTime::now().duration_since(UNIX_EPOCH)?.as_secs_f64())
}

#[tokio::main]
async fn main() -> Result<(), Box<dyn std::error::Error>> {
    let address = SocketAddr::from((Ipv4Addr::LOCALHOST, 9090));
    let listener = tokio::net::TcpListener::bind(address).await?;
    eprintln!("Synthetic stage 003 Prometheus fixture listening on {address}");
    axum::serve(listener, app()).await?;
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::{
        APPLICATIONS, PRODUCTS_APPLICATION, ProductState, instant_results, instant_value,
        parse_instant_metric, parse_range_metric,
    };
    use aiops_platform::features::observability::infrastructure::prometheus::{
        InstantMetric, LatencyQuantile, RangeMetric,
    };

    #[test]
    fn parser_accepts_only_expressions_from_the_existing_metric_enums() {
        assert_eq!(
            parse_instant_metric(&InstantMetric::ServiceUpByJob.expression()),
            Some(InstantMetric::ServiceUpByJob)
        );
        assert_eq!(
            parse_instant_metric(
                &InstantMetric::LatencyByApplication(LatencyQuantile::P95).expression()
            ),
            Some(InstantMetric::LatencyByApplication(LatencyQuantile::P95))
        );
        assert_eq!(
            parse_range_metric(&RangeMetric::ServerErrorRate.expression()),
            Some(RangeMetric::ServerErrorRate)
        );
        assert_eq!(parse_instant_metric("up"), None);
        assert_eq!(parse_range_metric("vector(1)"), None);
    }

    #[test]
    fn instant_vectors_return_all_services_with_fresh_scrape_timestamps() {
        let timestamp = 1_800_000_000.0;
        let values = instant_results(
            InstantMetric::ServiceScrapeTimestampByJob,
            ProductState::Up,
            timestamp,
        );

        assert_eq!(values.len(), APPLICATIONS.len());
        assert!(values.iter().all(|sample| {
            sample["value"][0] == timestamp && sample["value"][1].as_str() == Some("1800000000")
        }));
    }

    #[test]
    fn only_the_products_target_changes_between_up_and_down() {
        for application in APPLICATIONS {
            let expected = if application == PRODUCTS_APPLICATION {
                0.0
            } else {
                1.0
            };
            assert_eq!(
                instant_value(
                    InstantMetric::ServiceUpByJob,
                    application,
                    ProductState::Down,
                    1.0
                ),
                expected
            );
        }
        assert_eq!(
            instant_value(
                InstantMetric::ServiceUpByJob,
                PRODUCTS_APPLICATION,
                ProductState::Up,
                1.0
            ),
            1.0
        );
    }

    #[test]
    fn emits_the_documented_synthetic_metric_values() {
        assert_eq!(
            instant_value(
                InstantMetric::RequestsPerSecondByApplication,
                "aiops-app",
                ProductState::Up,
                1.0
            ),
            10.0
        );
        assert_eq!(
            instant_value(
                InstantMetric::ServerErrorsPerSecondByApplication,
                "aiops-app",
                ProductState::Up,
                1.0
            ),
            0.0
        );
        assert_eq!(
            instant_value(
                InstantMetric::LatencyByApplication(LatencyQuantile::P50),
                "aiops-app",
                ProductState::Up,
                1.0
            ),
            0.02
        );
        assert_eq!(
            instant_value(
                InstantMetric::LatencyByApplication(LatencyQuantile::P95),
                "aiops-app",
                ProductState::Up,
                1.0
            ),
            0.04
        );
        assert_eq!(
            instant_value(
                InstantMetric::LatencyByApplication(LatencyQuantile::P99),
                "aiops-app",
                ProductState::Up,
                1.0
            ),
            0.06
        );
        assert_eq!(
            instant_value(
                InstantMetric::ProcessCpuByApplication,
                "aiops-app",
                ProductState::Up,
                1.0
            ),
            0.2
        );
        assert_eq!(
            instant_value(
                InstantMetric::SystemMemoryRatioByApplication,
                "aiops-app",
                ProductState::Up,
                1.0
            ),
            0.4
        );
        assert_eq!(
            instant_value(
                InstantMetric::HeapUsedBytesByApplication,
                "aiops-app",
                ProductState::Up,
                1.0
            ),
            30.0
        );
        assert_eq!(
            instant_value(
                InstantMetric::HeapMaxBytesByApplication,
                "aiops-app",
                ProductState::Up,
                1.0
            ),
            100.0
        );
        assert_eq!(
            instant_value(
                InstantMetric::DatabasePoolActiveByApplication,
                "aiops-app",
                ProductState::Up,
                1.0
            ),
            3.0
        );
        assert_eq!(
            instant_value(
                InstantMetric::DatabasePoolMaximumByApplication,
                "aiops-app",
                ProductState::Up,
                1.0
            ),
            10.0
        );
    }

    #[test]
    fn state_contract_uses_only_up_or_down_and_labels_the_fixture() {
        let up: ProductState = serde_json::from_str("\"UP\"").unwrap();
        let down: ProductState = serde_json::from_str("\"DOWN\"").unwrap();
        assert_eq!(up, ProductState::Up);
        assert_eq!(down, ProductState::Down);
        assert!(serde_json::from_str::<ProductState>("\"UNKNOWN\"").is_err());

        let response = serde_json::to_value(super::FixtureStateResponse {
            state: down,
            fixture: "SYNTHETIC_TEST_ONLY",
        })
        .unwrap();
        assert_eq!(response["state"], "DOWN");
        assert_eq!(response["fixture"], "SYNTHETIC_TEST_ONLY");
    }

    #[test]
    fn instant_vector_json_uses_the_enum_label_and_prometheus_sample_shape() {
        let result = instant_results(
            InstantMetric::RequestsPerSecondByApplication,
            ProductState::Up,
            1_800_000_000.0,
        );
        assert_eq!(result.len(), 4);
        assert_eq!(result[0]["metric"]["application"], "aiops-app");
        assert_eq!(result[0]["value"][0], 1_800_000_000.0);
        assert_eq!(result[0]["value"][1], "10");
        assert!(
            result
                .iter()
                .all(|sample| sample["metric"].get("job").is_none())
        );

        let pool = instant_results(
            InstantMetric::DatabasePoolActiveByApplication,
            ProductState::Up,
            1_800_000_000.0,
        );
        assert_eq!(pool[0]["metric"]["pool_source"], "rust");
        assert_eq!(pool[1]["metric"]["pool_source"], "hikari");
        assert_eq!(pool[0]["value"][1], "3");
    }
}
