use async_trait::async_trait;
use uuid::Uuid;

use super::super::domain::{
    EventTicket, IncidentDetail, IncidentNotificationPage, IncidentObservation, IncidentPage,
    IncidentStatus, IncidentStatusEvent,
};

#[derive(Clone, Copy, Debug, Eq, PartialEq)]
pub struct IncidentStoreError;

#[derive(Clone, Copy, Debug, Eq, PartialEq)]
pub struct IncidentPublishError;

#[async_trait]
pub trait IncidentObservationStore: Send + Sync {
    async fn observe(
        &self,
        observation: &IncidentObservation,
    ) -> Result<Option<IncidentStatusEvent>, IncidentStoreError>;

    async fn resolve(
        &self,
        service_id: &str,
        observed_at: &str,
    ) -> Result<Option<IncidentStatusEvent>, IncidentStoreError>;
}

pub trait IncidentEventPublisher: Send + Sync {
    fn publish(&self, event: &IncidentStatusEvent) -> Result<(), IncidentPublishError>;
}

#[async_trait]
pub trait IncidentReader: Send + Sync {
    async fn find(
        &self,
        page: u32,
        size: u32,
        status: Option<IncidentStatus>,
    ) -> Result<IncidentPage, IncidentReadError>;

    async fn find_by_id(&self, id: Uuid) -> Result<Option<IncidentDetail>, IncidentReadError>;
}

pub struct IncidentCounts {
    pub active: u32,
    pub resolved_24h: u32,
}

#[async_trait]
pub trait IncidentMetrics: Send + Sync {
    async fn counts(&self) -> Result<IncidentCounts, IncidentReadError>;
}

#[async_trait]
pub trait NotificationReader: Send + Sync {
    async fn find_for_user(
        &self,
        user_id: Uuid,
        page: u32,
        size: u32,
    ) -> Result<IncidentNotificationPage, IncidentReadError>;

    async fn mark_read(
        &self,
        user_id: Uuid,
        notification_id: Uuid,
    ) -> Result<bool, IncidentReadError>;
}

#[async_trait]
pub trait EventTicketGrantStore: Send + Sync {
    async fn grant(
        &self,
        ticket: &str,
        user_id: Uuid,
        expires_at_unix_ms: u64,
    ) -> Result<(), TicketStoreError>;

    /// Atomically removes and returns an unexpired ticket grant.
    async fn consume(
        &self,
        ticket: &str,
        now_unix_ms: u64,
    ) -> Result<Option<Uuid>, TicketStoreError>;
}

pub trait SecureTicketTokenGenerator: Send + Sync {
    fn generate(&self) -> Result<String, TicketStoreError>;
}

#[async_trait]
pub trait TicketStore: Send + Sync {
    async fn issue(&self, user_id: Uuid, now_unix_ms: u64)
    -> Result<EventTicket, TicketStoreError>;

    async fn consume(
        &self,
        ticket: &str,
        now_unix_ms: u64,
    ) -> Result<Option<Uuid>, TicketStoreError>;
}

#[derive(Clone, Copy, Debug, Eq, PartialEq)]
pub struct IncidentReadError;

#[derive(Clone, Copy, Debug, Eq, PartialEq)]
pub struct TicketStoreError;
