use serde::Serialize;

#[derive(Clone, Copy, Debug, Eq, PartialEq, Serialize)]
#[serde(rename_all = "SCREAMING_SNAKE_CASE")]
pub enum ModelTask {
    Diagnosis,
    Prediction,
}

#[derive(Clone, Copy, Debug, Eq, PartialEq, Serialize)]
#[serde(rename_all = "SCREAMING_SNAKE_CASE")]
pub enum ModelStatus {
    NotConfigured,
    Invalid,
    DevelopmentOnly,
    Validated,
}

#[derive(Clone, Debug, Eq, PartialEq, Serialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct ModelMetadata {
    id: String,
    task: ModelTask,
    version: Option<String>,
    status: ModelStatus,
    eligible_for_decision: bool,
    checksum: Option<String>,
}

impl ModelMetadata {
    pub fn unavailable(id: impl Into<String>, task: ModelTask) -> Self {
        Self {
            id: id.into(),
            task,
            version: None,
            status: ModelStatus::NotConfigured,
            eligible_for_decision: false,
            checksum: None,
        }
    }

    pub fn invalid(id: impl Into<String>, task: ModelTask) -> Self {
        Self {
            status: ModelStatus::Invalid,
            ..Self::unavailable(id, task)
        }
    }

    /// Reports metadata for development artifacts without making them decision eligible.
    pub fn development(
        id: impl Into<String>,
        task: ModelTask,
        version: impl Into<String>,
        checksum: impl Into<String>,
    ) -> Self {
        Self {
            id: id.into(),
            task,
            version: Some(version.into()),
            status: ModelStatus::DevelopmentOnly,
            eligible_for_decision: false,
            checksum: Some(checksum.into()),
        }
    }

    pub fn id(&self) -> &str {
        &self.id
    }

    pub const fn task(&self) -> ModelTask {
        self.task
    }

    pub fn version(&self) -> Option<&str> {
        self.version.as_deref()
    }

    pub const fn status(&self) -> ModelStatus {
        self.status
    }

    pub const fn eligible_for_decision(&self) -> bool {
        self.eligible_for_decision
    }

    pub fn checksum(&self) -> Option<&str> {
        self.checksum.as_deref()
    }
}

#[derive(Clone, Debug, Eq, PartialEq, Serialize)]
#[serde(deny_unknown_fields)]
pub struct ModelList {
    pub items: Vec<ModelMetadata>,
}

impl ModelList {
    /// Produces the closed-by-default catalog when no validated model registry is available.
    pub fn unavailable_defaults() -> Self {
        Self {
            items: vec![
                ModelMetadata::unavailable("diagnosis-rf", ModelTask::Diagnosis),
                ModelMetadata::unavailable("prediction-rf", ModelTask::Prediction),
            ],
        }
    }
}

#[cfg(test)]
mod tests {
    use super::{ModelList, ModelMetadata, ModelStatus, ModelTask};

    #[test]
    fn unconfigured_catalog_keeps_both_tasks_ineligible() {
        let catalog = ModelList::unavailable_defaults();

        assert_eq!(catalog.items.len(), 2);
        assert_eq!(catalog.items[0].task(), ModelTask::Diagnosis);
        assert_eq!(catalog.items[1].task(), ModelTask::Prediction);
        assert!(catalog.items.iter().all(|model| {
            model.status() == ModelStatus::NotConfigured && !model.eligible_for_decision()
        }));
    }

    #[test]
    fn development_model_remains_ineligible_even_with_checksum() {
        let metadata = ModelMetadata::development(
            "diagnosis-rf-development",
            ModelTask::Diagnosis,
            "unverified",
            "a".repeat(64),
        );

        assert_eq!(metadata.status(), ModelStatus::DevelopmentOnly);
        assert_eq!(metadata.checksum().map(str::len), Some(64));
        assert!(!metadata.eligible_for_decision());
    }
}
