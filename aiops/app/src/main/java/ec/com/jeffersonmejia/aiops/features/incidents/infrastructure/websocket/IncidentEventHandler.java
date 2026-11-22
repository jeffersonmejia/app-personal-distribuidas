package ec.com.jeffersonmejia.aiops.features.incidents.infrastructure.websocket;

import ec.com.jeffersonmejia.aiops.features.incidents.application.ports.IncidentEventPublisher;
import ec.com.jeffersonmejia.aiops.features.incidents.domain.IncidentStatusEvent;
import java.io.IOException;
import java.util.Map;
import java.util.concurrent.ConcurrentHashMap;
import org.springframework.stereotype.Component;
import org.springframework.web.socket.CloseStatus;
import org.springframework.web.socket.TextMessage;
import org.springframework.web.socket.WebSocketSession;
import org.springframework.web.socket.handler.TextWebSocketHandler;
import org.springframework.web.socket.handler.ConcurrentWebSocketSessionDecorator;
import tools.jackson.core.JacksonException;
import tools.jackson.databind.ObjectMapper;

@Component
public class IncidentEventHandler extends TextWebSocketHandler implements IncidentEventPublisher {

    public static final String USER_ID_ATTRIBUTE = "authenticated-user-id";
    private final Map<String, WebSocketSession> sessions = new ConcurrentHashMap<>();
    private final ObjectMapper objectMapper;

    public IncidentEventHandler(ObjectMapper objectMapper) {
        this.objectMapper = objectMapper;
    }

    int activeSessionCount() {
        return sessions.size();
    }

    @Override
    public void afterConnectionEstablished(WebSocketSession session) {
        if (session.getAttributes().get(USER_ID_ATTRIBUTE) == null) {
            try {
                session.close(CloseStatus.NOT_ACCEPTABLE.withReason("Ticket authorization is missing."));
            } catch (IOException ignored) {
                // A rejected session is not retained.
            }
            return;
        }
        sessions.put(session.getId(), new ConcurrentWebSocketSessionDecorator(session, 5_000, 64 * 1024));
    }

    @Override
    public void afterConnectionClosed(WebSocketSession session, CloseStatus status) {
        sessions.remove(session.getId());
    }

    @Override
    public void publish(IncidentStatusEvent event) {
        final String json;
        try {
            json = objectMapper.writeValueAsString(event);
        } catch (JacksonException exception) {
            throw new IllegalStateException("Incident event could not be serialized.", exception);
        }
        for (var entry : sessions.entrySet()) {
            WebSocketSession session = entry.getValue();
            if (!session.isOpen()) {
                sessions.remove(entry.getKey(), session);
                continue;
            }
            try {
                session.sendMessage(new TextMessage(json));
            } catch (IOException exception) {
                sessions.remove(entry.getKey(), session);
                try {
                    session.close(CloseStatus.SERVER_ERROR);
                } catch (IOException ignored) {
                    // The failed session has already been removed and cannot receive events.
                }
            }
        }
    }
}
