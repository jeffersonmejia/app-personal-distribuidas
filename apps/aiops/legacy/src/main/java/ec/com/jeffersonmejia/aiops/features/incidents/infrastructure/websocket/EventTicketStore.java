package ec.com.jeffersonmejia.aiops.features.incidents.infrastructure.websocket;

import java.security.SecureRandom;
import java.time.Clock;
import java.time.Instant;
import java.util.Base64;
import java.util.Map;
import java.util.Optional;
import java.util.UUID;
import java.util.concurrent.ConcurrentHashMap;
import org.springframework.stereotype.Component;

@Component
public class EventTicketStore {

    public static final int TICKET_TTL_SECONDS = 30;
    private static final SecureRandom RANDOM = new SecureRandom();
    private static final String PATH = "/api/v1/events/incidents";
    private static final String SUBPROTOCOL = "aiops.events.v1";

    private final Map<String, Grant> grants = new ConcurrentHashMap<>();
    private final Clock clock;

    public EventTicketStore(Clock clock) {
        this.clock = clock;
    }

    public IssuedTicket issue(UUID userId) {
        Instant now = clock.instant();
        grants.entrySet().removeIf(entry -> !entry.getValue().expiresAt().isAfter(now));
        byte[] random = new byte[32];
        String ticket;
        do {
            RANDOM.nextBytes(random);
            ticket = Base64.getUrlEncoder().withoutPadding().encodeToString(random);
        } while (grants.putIfAbsent(ticket, new Grant(userId, now.plusSeconds(TICKET_TTL_SECONDS))) != null);
        return new IssuedTicket(ticket, TICKET_TTL_SECONDS, PATH, SUBPROTOCOL);
    }

    public Optional<UUID> consume(String ticket) {
        if (ticket == null || ticket.length() != 43) {
            return Optional.empty();
        }
        Grant grant = grants.remove(ticket);
        if (grant == null || !grant.expiresAt().isAfter(clock.instant())) {
            return Optional.empty();
        }
        return Optional.of(grant.userId());
    }

    public record IssuedTicket(String ticket, int expiresInSeconds, String webSocketPath, String subprotocol) {
    }

    private record Grant(UUID userId, Instant expiresAt) {
    }
}
