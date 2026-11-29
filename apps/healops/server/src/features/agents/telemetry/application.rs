use async_trait::async_trait;

use super::domain::ContainerObservation;

/// Read-only source for the fixed microservices inventory. Implementations must
/// preserve unknown state instead of substituting a running/stopped value.
#[async_trait]
pub trait ContainerStateSource: Send + Sync {
    async fn inspect_all(&self) -> Vec<ContainerObservation>;
}
