package ec.com.jeffersonmejia.aiops.features.incidents.infrastructure.websocket;

import static ec.com.jeffersonmejia.aiops.features.incidents.infrastructure.websocket.IncidentEventHandler.USER_ID_ATTRIBUTE;

import java.util.Arrays;
import java.util.List;
import java.util.Map;
import org.springframework.http.HttpStatusCode;
import org.springframework.http.server.ServerHttpRequest;
import org.springframework.http.server.ServerHttpResponse;
import org.springframework.http.server.ServletServerHttpResponse;
import org.springframework.web.socket.WebSocketHandler;
import org.springframework.web.socket.server.HandshakeInterceptor;

public class EventTicketHandshakeInterceptor implements HandshakeInterceptor {

    public static final String EVENT_PROTOCOL = "aiops.events.v1";
    private static final String TICKET_PREFIX = "aiops-ticket.";
    private final EventTicketStore tickets;
    private final List<String> allowedOrigins;

    public EventTicketHandshakeInterceptor(EventTicketStore tickets, List<String> allowedOrigins) {
        this.tickets = tickets;
        this.allowedOrigins = List.copyOf(allowedOrigins);
    }

    @Override
    public boolean beforeHandshake(
            ServerHttpRequest request,
            ServerHttpResponse response,
            WebSocketHandler handler,
            Map<String, Object> attributes) {
        String origin = request.getHeaders().getOrigin();
        if (origin == null || !allowedOrigins.contains(origin)) {
            reject(response, 403);
            return false;
        }
        List<String> protocols = request.getHeaders().getOrEmpty("Sec-WebSocket-Protocol").stream()
                .flatMap(value -> Arrays.stream(value.split(",")))
                .map(String::trim)
                .toList();
        if (!protocols.contains(EVENT_PROTOCOL)) {
            reject(response, 400);
            return false;
        }
        List<String> ticketProtocols = protocols.stream().filter(value -> value.startsWith(TICKET_PREFIX)).toList();
        if (ticketProtocols.size() != 1 || ticketProtocols.getFirst().length() == TICKET_PREFIX.length()) {
            reject(response, 401);
            return false;
        }
        var userId = tickets.consume(ticketProtocols.getFirst().substring(TICKET_PREFIX.length()));
        if (userId.isEmpty()) {
            reject(response, 401);
            return false;
        }
        attributes.put(USER_ID_ATTRIBUTE, userId.get().toString());
        return true;
    }

    @Override
    public void afterHandshake(
            ServerHttpRequest request,
            ServerHttpResponse response,
            WebSocketHandler handler,
            Exception exception) {
        // Credentials and ticket values are intentionally never logged.
    }

    private static void reject(ServerHttpResponse response, int status) {
        response.setStatusCode(HttpStatusCode.valueOf(status));
    }
}
