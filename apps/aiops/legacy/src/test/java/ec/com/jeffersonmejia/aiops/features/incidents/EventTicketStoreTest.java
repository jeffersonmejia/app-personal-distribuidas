package ec.com.jeffersonmejia.aiops.features.incidents;

import static org.assertj.core.api.Assertions.assertThat;

import ec.com.jeffersonmejia.aiops.features.incidents.infrastructure.websocket.EventTicketStore;
import java.time.Clock;
import java.time.Instant;
import java.time.ZoneId;
import java.util.UUID;
import java.util.concurrent.atomic.AtomicReference;
import org.junit.jupiter.api.Test;

class EventTicketStoreTest {

    @Test
    void ticketIsRandomSingleUseAndScopedToOneAuthenticatedUser() {
        var clock = new AdjustableClock(Instant.parse("2026-11-22T16:00:00Z"));
        var store = new EventTicketStore(clock);
        var userId = UUID.randomUUID();

        var ticket = store.issue(userId);

        assertThat(ticket.ticket()).hasSize(43);
        assertThat(ticket.expiresInSeconds()).isEqualTo(30);
        assertThat(ticket.webSocketPath()).isEqualTo("/api/v1/events/incidents");
        assertThat(ticket.subprotocol()).isEqualTo("aiops.events.v1");
        assertThat(store.consume(ticket.ticket())).contains(userId);
        assertThat(store.consume(ticket.ticket())).isEmpty();
    }

    @Test
    void expiredTicketCannotAuthorizeAHandshake() {
        var clock = new AdjustableClock(Instant.parse("2026-11-22T16:00:00Z"));
        var store = new EventTicketStore(clock);
        var ticket = store.issue(UUID.randomUUID());
        clock.advanceSeconds(31);

        assertThat(store.consume(ticket.ticket())).isEmpty();
    }

    private static final class AdjustableClock extends Clock {
        private final AtomicReference<Instant> instant;

        private AdjustableClock(Instant instant) {
            this.instant = new AtomicReference<>(instant);
        }

        private void advanceSeconds(long seconds) {
            instant.updateAndGet(value -> value.plusSeconds(seconds));
        }

        @Override
        public ZoneId getZone() {
            return ZoneId.of("UTC");
        }

        @Override
        public Clock withZone(ZoneId zone) {
            return this;
        }

        @Override
        public Instant instant() {
            return instant.get();
        }
    }
}
