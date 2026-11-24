package ec.com.jeffersonmejia.aiops.features.incidents;

import static org.assertj.core.api.Assertions.assertThat;

import ec.com.jeffersonmejia.aiops.features.incidents.infrastructure.websocket.EventTicketHandshakeInterceptor;
import ec.com.jeffersonmejia.aiops.features.incidents.infrastructure.websocket.EventTicketStore;
import ec.com.jeffersonmejia.aiops.features.incidents.infrastructure.websocket.IncidentEventHandler;
import java.time.Clock;
import java.util.HashMap;
import java.util.List;
import java.util.UUID;
import org.junit.jupiter.api.Test;
import org.springframework.http.HttpHeaders;
import org.springframework.http.HttpStatusCode;
import org.springframework.http.server.ServerHttpRequest;
import org.springframework.http.server.ServerHttpResponse;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.Mockito.doAnswer;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.when;
import org.springframework.web.socket.handler.TextWebSocketHandler;

class EventTicketHandshakeInterceptorTest {

    private static final String ORIGIN = "http://127.0.0.1:5173";

    @Test
    void exactOriginAndSingleUseTicketAreRequiredForHandshake() {
        var store = new EventTicketStore(Clock.systemUTC());
        var userId = UUID.randomUUID();
        var ticket = store.issue(userId).ticket();
        var interceptor = new EventTicketHandshakeInterceptor(store, List.of(ORIGIN));
        var handler = new TextWebSocketHandler();

        var attributes = new HashMap<String, Object>();
        var exchange = exchange(ORIGIN, ticket);
        boolean accepted = interceptor.beforeHandshake(exchange.request(), exchange.response(), handler, attributes);

        assertThat(accepted).isTrue();
        assertThat(attributes).containsEntry(IncidentEventHandler.USER_ID_ATTRIBUTE, userId.toString());

        var replay = exchange(ORIGIN, ticket);
        boolean replayAccepted = interceptor.beforeHandshake(
                replay.request(), replay.response(), handler, new HashMap<>());
        assertThat(replayAccepted).isFalse();
        assertThat(replay.status().get().value()).isEqualTo(401);
    }

    @Test
    void unauthorizedOriginDoesNotConsumeTicket() {
        var store = new EventTicketStore(Clock.systemUTC());
        var userId = UUID.randomUUID();
        var ticket = store.issue(userId).ticket();
        var interceptor = new EventTicketHandshakeInterceptor(store, List.of(ORIGIN));

        var exchange = exchange("http://attacker.invalid", ticket);
        boolean accepted = interceptor.beforeHandshake(
                exchange.request(), exchange.response(),
                new TextWebSocketHandler(), new HashMap<>());

        assertThat(accepted).isFalse();
        assertThat(exchange.status().get().value()).isEqualTo(403);
        assertThat(store.consume(ticket)).contains(userId);
    }

    private static TestExchange exchange(String origin, String ticket) {
        var headers = new HttpHeaders();
        headers.setOrigin(origin);
        headers.set("Sec-WebSocket-Protocol", "aiops.events.v1, aiops-ticket." + ticket);
        var request = mock(ServerHttpRequest.class);
        when(request.getHeaders()).thenReturn(headers);
        var response = mock(ServerHttpResponse.class);
        var status = new java.util.concurrent.atomic.AtomicReference<HttpStatusCode>();
        doAnswer(invocation -> {
            status.set(invocation.getArgument(0));
            return null;
        }).when(response).setStatusCode(any());
        return new TestExchange(request, response, status);
    }

    private record TestExchange(ServerHttpRequest request, ServerHttpResponse response,
            java.util.concurrent.atomic.AtomicReference<HttpStatusCode> status) {
    }
}
