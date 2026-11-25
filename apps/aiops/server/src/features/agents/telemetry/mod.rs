//! Read-only local container telemetry for the three laboratory services.

pub mod application;
mod domain;
mod infrastructure;
pub mod presentation;

pub use domain::{Application, ContainerObservation, ContainerState, ContainerStatus};
pub use infrastructure::{ReaderError, WslDockerReader};
pub use presentation::{TelemetryCache, metrics_router, router};
