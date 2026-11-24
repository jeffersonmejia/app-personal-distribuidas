package ec.com.jeffersonmejia.aiops.features.incidents.presentation;

import ec.com.jeffersonmejia.aiops.features.incidents.domain.EventTicket;
import ec.com.jeffersonmejia.aiops.features.incidents.infrastructure.websocket.EventTicketStore;
import java.util.UUID;
import org.springframework.http.HttpStatus;
import org.springframework.security.core.annotation.AuthenticationPrincipal;
import org.springframework.security.oauth2.jwt.Jwt;
import org.springframework.web.bind.annotation.PostMapping;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.ResponseStatus;
import org.springframework.web.bind.annotation.RestController;

@RestController
@RequestMapping("/api/v1/events/tickets")
public class EventTicketController {

    private final EventTicketStore tickets;

    public EventTicketController(EventTicketStore tickets) {
        this.tickets = tickets;
    }

    @PostMapping
    @ResponseStatus(HttpStatus.CREATED)
    public EventTicket issue(@AuthenticationPrincipal Jwt jwt) {
        UUID userId = UUID.fromString(jwt.getClaimAsString("uid"));
        var ticket = tickets.issue(userId);
        return new EventTicket(ticket.ticket(), ticket.expiresInSeconds(), ticket.webSocketPath(), ticket.subprotocol());
    }
}
