//! PostgreSQL adapters for the legacy `aiops.ops_*` incident schema.
mod postgres;

pub use postgres::{
    InMemoryEventTicketGrantStore, PostgresIncidentObservationStore, PostgresIncidentReader,
    PostgresNotificationReader,
};

// Event tickets remain ephemeral, matching the legacy in-memory implementation.
