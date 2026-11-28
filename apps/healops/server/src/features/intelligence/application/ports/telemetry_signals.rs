#[derive(Clone, Copy, Debug, Eq, PartialEq)]
pub enum DatabasePoolOccupancySource {
    RustPool,
    Hikari,
}

#[derive(Clone, Debug, PartialEq)]
pub struct DatabasePoolOccupancy {
    pub application: String,
    pub observed_at_unix_ms: i64,
    pub active_connections: f64,
    pub maximum_connections: f64,
    pub active_ratio: f64,
    pub source: DatabasePoolOccupancySource,
}

#[derive(Clone, Debug, PartialEq)]
pub struct DependencyFailureRatio {
    pub application: String,
    pub dependency: String,
    pub observed_at_unix_ms: i64,
    pub failure_ratio: f64,
}

#[derive(Clone, Debug, PartialEq)]
pub struct ContainerRuntimeSample {
    pub application: String,
    pub observed_at_unix_ms: i64,
    pub running: bool,
}
