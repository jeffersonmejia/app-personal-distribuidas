use chrono::{DateTime, Utc};

/// The complete allowlist of microservices containers visible to this reader.
#[derive(Clone, Copy, Debug, Eq, Ord, PartialEq, PartialOrd)]
pub enum Application {
    Auth,
    Products,
    Orders,
}

impl Application {
    pub const ALL: [Self; 3] = [Self::Auth, Self::Products, Self::Orders];

    pub const fn name(self) -> &'static str {
        match self {
            Self::Auth => "microservices-auth",
            Self::Products => "microservices-products",
            Self::Orders => "microservices-orders",
        }
    }

    /// Accept only the exact configured container names. No caller-provided suffix
    /// can alter the target passed to Docker.
    pub fn from_container_name(name: &str) -> Option<Self> {
        Self::ALL.into_iter().find(|app| app.name() == name)
    }
}

#[derive(Clone, Copy, Debug, Eq, PartialEq)]
pub enum ContainerStatus {
    Created,
    Restarting,
    Running,
    Removing,
    Paused,
    Exited,
    Dead,
}

impl ContainerStatus {
    pub fn parse(value: &str) -> Option<Self> {
        match value {
            "created" => Some(Self::Created),
            "restarting" => Some(Self::Restarting),
            "running" => Some(Self::Running),
            "removing" => Some(Self::Removing),
            "paused" => Some(Self::Paused),
            "exited" => Some(Self::Exited),
            "dead" => Some(Self::Dead),
            _ => None,
        }
    }
}

#[derive(Clone, Copy, Debug, Eq, PartialEq)]
pub struct ContainerState {
    pub running: bool,
    pub status: ContainerStatus,
}

impl ContainerState {
    pub const fn is_consistent(self) -> bool {
        !matches!(
            (self.status, self.running),
            (ContainerStatus::Running, false)
                | (
                    ContainerStatus::Created | ContainerStatus::Exited | ContainerStatus::Dead,
                    true
                )
        )
    }
}

#[derive(Clone, Debug, Eq, PartialEq)]
pub enum ContainerObservation {
    Known {
        application: Application,
        state: ContainerState,
        observed_at: DateTime<Utc>,
    },
    Unknown {
        application: Application,
    },
}

impl ContainerObservation {
    pub const fn unknown(application: Application) -> Self {
        Self::Unknown { application }
    }

    pub const fn application(&self) -> Application {
        match self {
            Self::Known { application, .. } | Self::Unknown { application } => *application,
        }
    }
}
