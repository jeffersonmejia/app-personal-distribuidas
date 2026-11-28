use crate::features::intelligence::domain::ModelList;

#[derive(Clone, Copy, Debug, Eq, PartialEq)]
pub enum ModelRegistryError {
    Unavailable,
    InvalidManifest,
}

/// Read-only model catalog port. Implementations must fail closed for unvalidated artifacts.
pub trait ModelRegistry: Send + Sync {
    fn list(&self) -> Result<ModelList, ModelRegistryError>;
}
