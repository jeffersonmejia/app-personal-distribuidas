//! Read-only local observer. It never receives a Docker socket or executes a recovery command.
use std::{env, net::Ipv4Addr, sync::Arc};

use aiops_platform::features::agents::telemetry::{self, TelemetryCache, WslDockerReader};

#[tokio::main]
async fn main() -> Result<(), Box<dyn std::error::Error>> {
    tracing_subscriber::fmt().json().init();
    let distro = env::var("AIOPS_OBSERVER_WSL_DISTRIBUTION").unwrap_or_else(|_| "Ubuntu".into());
    let suffix = env::var("AIOPS_OBSERVER_CONTAINER_SUFFIX").unwrap_or_default();
    let reader = Arc::new(WslDockerReader::new(&distro, &suffix)?);
    reader.verify_rootless().await?;
    let cache = TelemetryCache::default();
    let sampler = cache.start_polling(reader);
    let listener = tokio::net::TcpListener::bind((Ipv4Addr::LOCALHOST, 9091)).await?;
    tracing::info!(
        address = "127.0.0.1:9091",
        "Read-only container observer listening"
    );
    let result = axum::serve(listener, telemetry::router(cache))
        .with_graceful_shutdown(async {
            let _ = aiops_platform::runtime::wait_for_shutdown().await;
        })
        .await;
    sampler.abort();
    result?;
    Ok(())
}
