use async_trait::async_trait;
use uuid::Uuid;

use crate::features::incidents::{
    application::ports::{
        EventTicketGrantStore, SecureTicketTokenGenerator, TicketStore, TicketStoreError,
    },
    domain::EventTicket,
};

pub struct EventTicketService<S, G> {
    grants: S,
    tokens: G,
}

impl<S, G> EventTicketService<S, G>
where
    S: EventTicketGrantStore,
    G: SecureTicketTokenGenerator,
{
    pub fn new(grants: S, tokens: G) -> Self {
        Self { grants, tokens }
    }
}

#[async_trait]
impl<S, G> TicketStore for EventTicketService<S, G>
where
    S: EventTicketGrantStore,
    G: SecureTicketTokenGenerator,
{
    async fn issue(
        &self,
        user_id: Uuid,
        now_unix_ms: u64,
    ) -> Result<EventTicket, TicketStoreError> {
        let ticket = self.tokens.generate()?;
        let expires_at = now_unix_ms.saturating_add(u64::from(EventTicket::TTL_SECONDS) * 1_000);
        self.grants.grant(&ticket, user_id, expires_at).await?;
        Ok(EventTicket::issued(ticket))
    }

    async fn consume(
        &self,
        ticket: &str,
        now_unix_ms: u64,
    ) -> Result<Option<Uuid>, TicketStoreError> {
        self.grants.consume(ticket, now_unix_ms).await
    }
}

#[cfg(test)]
mod tests {
    use async_trait::async_trait;
    use std::sync::{Arc, Mutex};

    use uuid::Uuid;

    use super::EventTicketService;
    use crate::features::incidents::application::ports::{
        EventTicketGrantStore, SecureTicketTokenGenerator, TicketStore, TicketStoreError,
    };

    #[derive(Clone, Default)]
    struct FakeGrants(Arc<Mutex<Vec<(String, Uuid, u64)>>>);

    #[async_trait]
    impl EventTicketGrantStore for FakeGrants {
        async fn grant(
            &self,
            ticket: &str,
            user_id: Uuid,
            expires_at_unix_ms: u64,
        ) -> Result<(), TicketStoreError> {
            self.0
                .lock()
                .unwrap()
                .push((ticket.into(), user_id, expires_at_unix_ms));
            Ok(())
        }

        async fn consume(
            &self,
            ticket: &str,
            now_unix_ms: u64,
        ) -> Result<Option<Uuid>, TicketStoreError> {
            let mut grants = self.0.lock().unwrap();
            let Some(index) = grants.iter().position(|(value, _, _)| value == ticket) else {
                return Ok(None);
            };
            let (_, user_id, expires_at) = grants.remove(index);
            Ok((expires_at > now_unix_ms).then_some(user_id))
        }
    }

    struct FakeTokens;

    impl SecureTicketTokenGenerator for FakeTokens {
        fn generate(&self) -> Result<String, TicketStoreError> {
            Ok("test-only-token".into())
        }
    }

    #[tokio::test]
    async fn ticket_is_bound_to_user_and_expires_after_30_seconds() {
        let grants = FakeGrants::default();
        let service = EventTicketService::new(grants.clone(), FakeTokens);
        let user_id = Uuid::from_u128(7);
        let ticket = service.issue(user_id, 10_000).await.expect("issue ticket");
        assert_eq!(ticket.expires_in_seconds, 30);
        assert_eq!(grants.0.lock().unwrap()[0].2, 40_000);
        assert_eq!(
            service
                .consume(&ticket.ticket, 39_999)
                .await
                .expect("consume"),
            Some(user_id)
        );
        assert_eq!(
            service
                .consume(&ticket.ticket, 39_999)
                .await
                .expect("one time"),
            None
        );
    }

    #[tokio::test]
    async fn expired_ticket_is_rejected() {
        let grants = FakeGrants::default();
        let service = EventTicketService::new(grants, FakeTokens);
        let ticket = service
            .issue(Uuid::from_u128(8), 10_000)
            .await
            .expect("issue ticket");
        assert_eq!(
            service
                .consume(&ticket.ticket, 40_000)
                .await
                .expect("consume"),
            None
        );
    }
}
