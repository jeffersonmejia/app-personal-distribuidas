use crate::features::observability::domain::TelemetrySnapshot;

#[derive(Clone, Copy, Debug, Eq, PartialEq)]
pub enum TelemetryReadError {
    Unavailable,
    InvalidSnapshot,
}

/// Port for reading the latest collected metrics without binding the feature to Prometheus.
pub trait TelemetrySnapshotSource: Send + Sync {
    fn latest_snapshot(&self) -> Result<TelemetrySnapshot, TelemetryReadError>;
}
