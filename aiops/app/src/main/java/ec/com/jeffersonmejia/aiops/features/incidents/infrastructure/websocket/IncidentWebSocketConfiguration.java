package ec.com.jeffersonmejia.aiops.features.incidents.infrastructure.websocket;

import java.security.Principal;
import java.util.Arrays;
import java.util.List;
import java.util.Map;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.context.annotation.Configuration;
import org.springframework.http.server.ServerHttpRequest;
import org.springframework.web.socket.WebSocketHandler;
import org.springframework.web.socket.config.annotation.EnableWebSocket;
import org.springframework.web.socket.config.annotation.WebSocketConfigurer;
import org.springframework.web.socket.config.annotation.WebSocketHandlerRegistry;
import org.springframework.web.socket.server.support.DefaultHandshakeHandler;

@Configuration
@EnableWebSocket
public class IncidentWebSocketConfiguration implements WebSocketConfigurer {

    private final IncidentEventHandler handler;
    private final EventTicketHandshakeInterceptor interceptor;
    private final List<String> allowedOrigins;

    public IncidentWebSocketConfiguration(
            IncidentEventHandler handler,
            EventTicketStore tickets,
            @Value("${aiops.cors.allowed-origins:}") String origins) {
        this.handler = handler;
        this.allowedOrigins = Arrays.stream(origins.split(","))
                .map(String::trim)
                .filter(value -> !value.isEmpty())
                .toList();
        this.interceptor = new EventTicketHandshakeInterceptor(tickets, allowedOrigins);
    }

    @Override
    public void registerWebSocketHandlers(WebSocketHandlerRegistry registry) {
        var registration = registry.addHandler(handler, "/api/v1/events/incidents")
                .addInterceptors(interceptor)
                .setHandshakeHandler(new TicketHandshakeHandler());
        if (!allowedOrigins.isEmpty()) {
            registration.setAllowedOrigins(allowedOrigins.toArray(String[]::new));
        }
    }

    private static final class TicketHandshakeHandler extends DefaultHandshakeHandler {
        private TicketHandshakeHandler() {
            setSupportedProtocols(EventTicketHandshakeInterceptor.EVENT_PROTOCOL);
        }

        @Override
        protected Principal determineUser(
                ServerHttpRequest request, WebSocketHandler handler, Map<String, Object> attributes) {
            Object userId = attributes.get(IncidentEventHandler.USER_ID_ATTRIBUTE);
            return userId == null ? null : () -> userId.toString();
        }
    }
}
