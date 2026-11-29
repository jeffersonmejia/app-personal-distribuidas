use std::{sync::Arc, time::Duration as StdDuration};

use axum::{
    Router,
    body::Body,
    http::{HeaderValue, StatusCode, header},
    response::Response,
    routing::get,
};
use chrono::{DateTime, Duration, Utc};
use tokio::sync::RwLock;

use super::{
    application::ContainerStateSource,
    domain::{Application, ContainerObservation},
};

const MAX_SAMPLE_AGE_SECONDS: i64 = 3;

#[derive(Clone, Default)]
pub struct TelemetryCache {
    observations: Arc<RwLock<Vec<ContainerObservation>>>,
}

impl TelemetryCache {
    pub async fn replace_batch(&self, observations: Vec<ContainerObservation>) {
        let mut current = self.observations.write().await;
        *current = observations;
    }

    pub async fn render_prometheus(&self, now: DateTime<Utc>) -> String {
        let observations = self.observations.read().await;
        render_prometheus(&observations, now)
    }

    /// Starts the one-second read-only sampler. Each pass inspects only the three
    /// statically allowlisted applications and replaces the cache atomically.
    pub fn start_polling(
        &self,
        reader: Arc<dyn ContainerStateSource>,
    ) -> tokio::task::JoinHandle<()> {
        let cache = self.clone();
        tokio::spawn(async move {
            let mut interval = tokio::time::interval(StdDuration::from_secs(1));
            interval.set_missed_tick_behavior(tokio::time::MissedTickBehavior::Delay);
            loop {
                interval.tick().await;
                cache.replace_batch(reader.inspect_all().await).await;
            }
        })
    }
}

/// Router intentionally exposes only a read-only metrics endpoint. The parent
/// runtime owns the listener and binds it to loopback.
pub fn metrics_router(cache: TelemetryCache) -> Router {
    Router::new()
        .route("/metrics", get(metrics))
        .with_state(cache)
}

/// Alias for callers that mount this feature as its own local-only HTTP process.
pub fn router(cache: TelemetryCache) -> Router {
    metrics_router(cache)
}

async fn metrics(axum::extract::State(cache): axum::extract::State<TelemetryCache>) -> Response {
    let body = cache.render_prometheus(Utc::now()).await;
    let mut response = Response::new(Body::from(body));
    *response.status_mut() = StatusCode::OK;
    response.headers_mut().insert(
        header::CONTENT_TYPE,
        HeaderValue::from_static("text/plain; version=0.0.4; charset=utf-8"),
    );
    response
}

fn render_prometheus(observations: &[ContainerObservation], now: DateTime<Utc>) -> String {
    let mut output = String::from(
        "# HELP aiops_container_running Whether the allowlisted container is running.\n# TYPE aiops_container_running gauge\n# HELP aiops_container_observed_at_seconds Unix timestamp when container state was observed.\n# TYPE aiops_container_observed_at_seconds gauge\n",
    );
    for application in Application::ALL {
        let Some(ContainerObservation::Known {
            application: observed_application,
            state,
            observed_at,
        }) = observations
            .iter()
            .find(|observation| observation.application() == application)
        else {
            continue;
        };
        let age = now.signed_duration_since(*observed_at);
        if *observed_application != application
            || age.num_milliseconds() < 0
            || age > Duration::seconds(MAX_SAMPLE_AGE_SECONDS)
        {
            continue;
        }
        let running = u8::from(state.running);
        output.push_str(&format!(
            "aiops_container_running{{application=\"{}\"}} {}\naiops_container_observed_at_seconds{{application=\"{}\"}} {:.3}\n",
            application.name(),
            running,
            application.name(),
            observed_at.timestamp_millis() as f64 / 1000.0
        ));
    }
    output
}

#[cfg(test)]
mod tests {
    use chrono::{Duration, TimeZone, Utc};

    use super::render_prometheus;
    use crate::features::agents::telemetry::{
        Application, ContainerObservation, ContainerState, ContainerStatus, TelemetryCache,
    };

    #[tokio::test]
    async fn metrics_include_only_fresh_known_observations_and_actual_timestamps() {
        let now = Utc.with_ymd_and_hms(2026, 11, 24, 12, 0, 0).unwrap();
        let fresh = now - Duration::seconds(1);
        let stale = now - Duration::seconds(4);
        let samples = vec![
            ContainerObservation::Known {
                application: Application::Auth,
                state: ContainerState {
                    running: true,
                    status: ContainerStatus::Running,
                },
                observed_at: fresh,
            },
            ContainerObservation::Known {
                application: Application::Products,
                state: ContainerState {
                    running: false,
                    status: ContainerStatus::Exited,
                },
                observed_at: fresh,
            },
            ContainerObservation::Known {
                application: Application::Orders,
                state: ContainerState {
                    running: true,
                    status: ContainerStatus::Running,
                },
                observed_at: stale,
            },
        ];
        let rendered = render_prometheus(&samples, now);
        assert!(rendered.contains("aiops_container_running{application=\"microservices-auth\"} 1"));
        assert!(
            rendered.contains("aiops_container_running{application=\"microservices-products\"} 0")
        );
        assert!(rendered.contains(
            "aiops_container_observed_at_seconds{application=\"microservices-auth\"} 1795521599.000"
        ));
        assert!(!rendered.contains("application=\"microservices-orders\""));
    }

    #[tokio::test]
    async fn unknown_and_future_observations_emit_no_samples() {
        let now = Utc.with_ymd_and_hms(2026, 11, 24, 12, 0, 0).unwrap();
        let samples = vec![
            ContainerObservation::unknown(Application::Auth),
            ContainerObservation::Known {
                application: Application::Products,
                state: ContainerState {
                    running: true,
                    status: ContainerStatus::Running,
                },
                observed_at: now + Duration::seconds(1),
            },
        ];
        let rendered = render_prometheus(&samples, now);
        assert!(!rendered.contains("aiops_container_running{"));
        assert!(!rendered.contains("aiops_container_observed_at_seconds{"));
    }

    #[tokio::test]
    async fn cache_replacement_discards_missing_previous_observations() {
        let cache = TelemetryCache::default();
        let now = Utc::now();
        cache
            .replace_batch(vec![ContainerObservation::Known {
                application: Application::Orders,
                state: ContainerState {
                    running: true,
                    status: ContainerStatus::Running,
                },
                observed_at: now,
            }])
            .await;
        cache
            .replace_batch(vec![ContainerObservation::unknown(Application::Orders)])
            .await;
        let rendered = cache.render_prometheus(now).await;
        assert!(!rendered.contains("application=\"microservices-orders\""));
    }
}
