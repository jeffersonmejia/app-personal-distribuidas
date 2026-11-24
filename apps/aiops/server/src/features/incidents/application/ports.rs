use uuid::Uuid;

use super::super::domain::{
    EventTicket, IncidentDetail, IncidentNotificationPage, IncidentObservation, IncidentPage,
    IncidentStatus, IncidentStatusEvent,
};

#[derive(Clone, Copy, Debug, Eq, PartialEq)]
pub struct IncidentStoreError;

#[derive(Clone, Copy, Debug, Eq, PartialEq)]
pub struct IncidentPublishError;

pub trait IncidentObservationStore: Send + Sync {
    fn observe(
        &self,
        observation: &IncidentObservation,
    ) -> Result<Option<IncidentStatusEvent>, IncidentStoreError>;

    fn resolve(
        &self,
        service_id: &str,
        observed_at: &str,
    ) -> Result<Option<IncidentStatusEvent>, IncidentStoreError>;
}

pub trait IncidentEventPublisher: Send + Sync {
    fn publish(&self, event: &IncidentStatusEvent) -> Result<(), IncidentPublishError>;
}

pub trait IncidentReader: Send + Sync {
    fn find(
        &self,
        page: u32,
        size: u32,
        status: Option<IncidentStatus>,
    ) -> Result<IncidentPage, IncidentReadError>;

    fn find_by_id(&self, id: Uuid) -> Result<Option<IncidentDetail>, IncidentReadError>;
}

pub trait NotificationReader: Send + Sync {
    fn find_for_user(
        &self,
        user_id: Uuid,
        page: u32,
        size: u32,
    ) -> Result<IncidentNotificationPage, IncidentReadError>;

    fn mark_read(&self, user_id: Uuid, notification_id: Uuid) -> Result<bool, IncidentReadError>;
}

pub trait EventTicketGrantStore: Send + Sync {
    fn grant(
        &self,
        ticket: &str,
        user_id: Uuid,
        expires_at_unix_ms: u64,
    ) -> Result<(), TicketStoreError>;

    /// Atomically removes and returns an unexpired ticket grant.
    fn consume(&self, ticket: &str, now_unix_ms: u64) -> Result<Option<Uuid>, TicketStoreError>;
}

pub trait SecureTicketTokenGenerator: Send + Sync {
    fn generate(&self) -> Result<String, TicketStoreError>;
}

pub trait TicketStore: Send + Sync {
    fn issue(&self, user_id: Uuid, now_unix_ms: u64) -> Result<EventTicket, TicketStoreError>;

    fn consume(&self, ticket: &str, now_unix_ms: u64) -> Result<Option<Uuid>, TicketStoreError>;
}

#[derive(Clone, Copy, Debug, Eq, PartialEq)]
pub struct IncidentReadError;

#[derive(Clone, Copy, Debug, Eq, PartialEq)]
pub struct TicketStoreError;
