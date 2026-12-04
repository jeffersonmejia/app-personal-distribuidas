//! Incident persistence and optional cache adapters for the `aiops.ops_*` schema.
mod postgres;
pub mod redis_cache;

pub use postgres::{
    InMemoryEventTicketGrantStore, PostgresIncidentObservationStore, PostgresIncidentReader,
    PostgresNotificationReader,
};

// Event tickets remain ephemeral, matching the legacy in-memory implementation.
