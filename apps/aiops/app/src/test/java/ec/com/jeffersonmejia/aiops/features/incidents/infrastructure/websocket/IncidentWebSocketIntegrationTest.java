package ec.com.jeffersonmejia.aiops.features.incidents.infrastructure.websocket;

import static org.assertj.core.api.Assertions.assertThat;

import ec.com.jeffersonmejia.aiops.features.incidents.application.services.IncidentMonitor;
import ec.com.jeffersonmejia.aiops.features.incidents.domain.IncidentStatus;
import ec.com.jeffersonmejia.aiops.features.observability.domain.ObservationState;
import ec.com.jeffersonmejia.aiops.features.observability.domain.ServiceNode;
import java.net.URI;
import java.net.http.HttpClient;
import java.net.http.WebSocket;
import java.time.Instant;
import java.util.List;
import java.util.UUID;
import java.util.concurrent.CompletableFuture;
import java.util.concurrent.TimeUnit;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.boot.test.web.server.LocalServerPort;
import org.springframework.http.HttpEntity;
import org.springframework.http.HttpHeaders;
import org.springframework.http.HttpMethod;
import org.springframework.http.HttpStatus;
import org.springframework.http.MediaType;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.test.context.ActiveProfiles;
import org.springframework.web.client.RestTemplate;
import tools.jackson.databind.ObjectMapper;

@SpringBootTest(
        webEnvironment = SpringBootTest.WebEnvironment.RANDOM_PORT,
        properties = "aiops.cors.allowed-origins=http://localhost")
@ActiveProfiles("test")
class IncidentWebSocketIntegrationTest {

    private static final String BOOTSTRAP_SECRET = "test-only-bootstrap-key-DO-NOT-use-in-production";
    private static final String USERNAME = "websocket.integration.admin";
    private static final String PASSWORD = "correct-horse-battery";
    private static final String ORIGIN = "http://localhost";

    @LocalServerPort
    private int port;

    @Autowired
    private JdbcTemplate jdbcTemplate;

    @Autowired
    private IncidentMonitor incidentMonitor;

    @Autowired
    private IncidentEventHandler eventHandler;

    @Autowired
    private ObjectMapper objectMapper;

    private final RestTemplate http = new RestTemplate();
    private String testServiceId;

    @BeforeEach
    void clearAuthState() {
        testServiceId = "ws-integration-" + UUID.randomUUID();
        jdbcTemplate.update("DELETE FROM aiops.refresh_tokens");
        jdbcTemplate.update("DELETE FROM aiops.audit_events");
        jdbcTemplate.update("DELETE FROM aiops.aiops_users");
        jdbcTemplate.update("UPDATE aiops.auth_bootstrap_guard SET consumed = FALSE WHERE id = 1");
    }

    @org.junit.jupiter.api.AfterEach
    void clearIncidentState() {
        if (testServiceId == null) {
            return;
        }
        jdbcTemplate.update("DELETE FROM aiops.ops_notification_reads WHERE event_id IN "
                + "(SELECT id FROM aiops.ops_incident_events WHERE incident_id IN "
                + "(SELECT id FROM aiops.ops_incidents WHERE fingerprint = ?))", "service-health:" + testServiceId);
        jdbcTemplate.update("DELETE FROM aiops.ops_incident_events WHERE incident_id IN "
                + "(SELECT id FROM aiops.ops_incidents WHERE fingerprint = ?)", "service-health:" + testServiceId);
        jdbcTemplate.update("DELETE FROM aiops.ops_incidents WHERE fingerprint = ?", "service-health:" + testServiceId);
    }

    @Test
    void authenticatedTicketOpensSocketAndDeliversTypedIncidentEvent() throws Exception {
        var baseUrl = "http://127.0.0.1:" + port;
        var bootstrapHeaders = new HttpHeaders();
        bootstrapHeaders.set("X-AIOps-Bootstrap-Key", BOOTSTRAP_SECRET);
        bootstrapHeaders.set("X-Correlation-Id", UUID.randomUUID().toString());
        bootstrapHeaders.setContentType(MediaType.APPLICATION_JSON);
        var bootstrap = http.exchange(baseUrl + "/api/v1/auth/bootstrap", HttpMethod.POST,
                new HttpEntity<>("""
                        {"username":"%s","password":"%s"}
                        """.formatted(USERNAME, PASSWORD), bootstrapHeaders), String.class);
        assertThat(bootstrap.getStatusCode()).isEqualTo(HttpStatus.CREATED);

        var csrfHeaders = new HttpHeaders();
        csrfHeaders.set("X-Correlation-Id", UUID.randomUUID().toString());
        var csrf = http.exchange(baseUrl + "/api/v1/auth/csrf", HttpMethod.GET,
                new HttpEntity<>(csrfHeaders), String.class);
        assertThat(csrf.getStatusCode()).isEqualTo(HttpStatus.OK);
        var csrfBody = objectMapper.readTree(csrf.getBody());
        var csrfHeaderToken = csrfBody.path("token").asString();
        var csrfCookie = cookieValue(csrf.getHeaders(), "XSRF-TOKEN");

        var loginHeaders = new HttpHeaders();
        loginHeaders.setContentType(MediaType.APPLICATION_JSON);
        loginHeaders.set("X-CSRF-TOKEN", csrfHeaderToken);
        loginHeaders.set("Cookie", "XSRF-TOKEN=" + csrfCookie);
        loginHeaders.set("X-Correlation-Id", UUID.randomUUID().toString());
        var login = http.exchange(baseUrl + "/api/v1/auth/login", HttpMethod.POST,
                new HttpEntity<>("""
                        {"username":"%s","password":"%s"}
                        """.formatted(USERNAME, PASSWORD), loginHeaders), String.class);
        assertThat(login.getStatusCode()).isEqualTo(HttpStatus.OK);
        var accessToken = objectMapper.readTree(login.getBody()).path("accessToken").asString();
        assertThat(accessToken).contains(".");

        var operatorHeaders = new HttpHeaders();
        operatorHeaders.setBearerAuth(accessToken);
        operatorHeaders.setContentType(MediaType.APPLICATION_JSON);
        operatorHeaders.set("X-CSRF-TOKEN", csrfHeaderToken);
        operatorHeaders.set("Cookie", "XSRF-TOKEN=" + csrfCookie);
        operatorHeaders.set("X-Correlation-Id", UUID.randomUUID().toString());
        var operatorCreated = http.exchange(baseUrl + "/api/v1/auth/users", HttpMethod.POST,
                new HttpEntity<>("""
                        {"username":"ws.integration.operator","password":"operator-strong-password","role":"OPERADOR"}
                        """, operatorHeaders), String.class);
        assertThat(operatorCreated.getStatusCode()).isEqualTo(HttpStatus.CREATED);
        var operatorLoginHeaders = new HttpHeaders();
        operatorLoginHeaders.setContentType(MediaType.APPLICATION_JSON);
        operatorLoginHeaders.set("X-CSRF-TOKEN", csrfHeaderToken);
        operatorLoginHeaders.set("Cookie", "XSRF-TOKEN=" + csrfCookie);
        operatorLoginHeaders.set("X-Correlation-Id", UUID.randomUUID().toString());
        var operatorLogin = http.exchange(baseUrl + "/api/v1/auth/login", HttpMethod.POST,
                new HttpEntity<>("""
                        {"username":"ws.integration.operator","password":"operator-strong-password"}
                        """, operatorLoginHeaders), String.class);
        assertThat(operatorLogin.getStatusCode()).isEqualTo(HttpStatus.OK);
        var operatorAccessToken = objectMapper.readTree(operatorLogin.getBody()).path("accessToken").asString();

        var ticketHeaders = new HttpHeaders();
        ticketHeaders.setBearerAuth(accessToken);
        ticketHeaders.set("X-Correlation-Id", UUID.randomUUID().toString());
        var ticketResponse = http.exchange(baseUrl + "/api/v1/events/tickets", HttpMethod.POST,
                new HttpEntity<>(ticketHeaders), String.class);
        assertThat(ticketResponse.getStatusCode()).isEqualTo(HttpStatus.CREATED);
        var ticket = objectMapper.readTree(ticketResponse.getBody()).path("ticket").asString();
        assertThat(ticket).hasSize(43);

        var message = new CompletableFuture<String>();
        var opened = new CompletableFuture<Void>();
        var listener = new WebSocket.Listener() {
            private final StringBuilder fragments = new StringBuilder();

            @Override
            public void onOpen(WebSocket webSocket) {
                opened.complete(null);
                webSocket.request(1);
            }

            @Override
            public java.util.concurrent.CompletionStage<?> onText(
                    WebSocket webSocket, CharSequence data, boolean last) {
                fragments.append(data);
                if (last) {
                    message.complete(fragments.toString());
                }
                webSocket.request(1);
                return null;
            }

            @Override
            public void onError(WebSocket webSocket, Throwable error) {
                message.completeExceptionally(error);
            }
        };
        var socket = HttpClient.newHttpClient().newWebSocketBuilder()
                .header("Origin", ORIGIN)
                .subprotocols("aiops.events.v1", "aiops-ticket." + ticket)
                .buildAsync(URI.create("ws://127.0.0.1:" + port + "/api/v1/events/incidents"), listener)
                .get(10, TimeUnit.SECONDS);
        opened.get(5, TimeUnit.SECONDS);
        var connectionDeadline = System.nanoTime() + TimeUnit.SECONDS.toNanos(5);
        while (eventHandler.activeSessionCount() == 0 && System.nanoTime() < connectionDeadline) {
            Thread.sleep(10);
        }
        assertThat(eventHandler.activeSessionCount()).isEqualTo(1);

        incidentMonitor.accept(List.of(new ServiceNode(testServiceId, "Integration test service", "SERVICE",
                ObservationState.DOWN, Instant.now(), null, null, null, null, null, null, null, null)));

        var event = objectMapper.readTree(message.get(5, TimeUnit.SECONDS));
        assertThat(socket.getSubprotocol()).isEqualTo("aiops.events.v1");
        assertThat(event.path("type").asString()).isEqualTo("incident.status.v1");
        assertThat(event.path("schemaVersion").asInt()).isEqualTo(1);
        assertThat(event.path("incidentId").asString()).isNotBlank();
        assertThat(event.path("correlationId").asString()).isNotBlank();
        assertThat(event.path("payload").path("status").asString()).isEqualTo(IncidentStatus.DETECTADO.name());

        var adminNotificationHeaders = notificationHeaders(accessToken, csrfHeaderToken, csrfCookie);
        var adminNotifications = http.exchange(baseUrl + "/api/v1/notifications", HttpMethod.GET,
                new HttpEntity<>(adminNotificationHeaders), String.class);
        var adminPage = objectMapper.readTree(adminNotifications.getBody());
        assertThat(adminPage.path("unreadCount").asInt()).isEqualTo(1);
        assertThat(adminPage.path("items").get(0).path("read").asBoolean()).isFalse();
        var notificationId = adminPage.path("items").get(0).path("id").asString();

        var markedRead = http.exchange(baseUrl + "/api/v1/notifications/" + notificationId + "/read",
                HttpMethod.PUT, new HttpEntity<>(notificationHeaders(accessToken, csrfHeaderToken, csrfCookie)),
                Void.class);
        assertThat(markedRead.getStatusCode()).isEqualTo(HttpStatus.NO_CONTENT);
        var adminAfterRead = http.exchange(baseUrl + "/api/v1/notifications", HttpMethod.GET,
                new HttpEntity<>(notificationHeaders(accessToken, csrfHeaderToken, csrfCookie)), String.class);
        var adminAfterReadPage = objectMapper.readTree(adminAfterRead.getBody());
        assertThat(adminAfterReadPage.path("unreadCount").asInt()).isZero();
        assertThat(adminAfterReadPage.path("items").get(0).path("read").asBoolean()).isTrue();

        var operatorNotifications = http.exchange(baseUrl + "/api/v1/notifications", HttpMethod.GET,
                new HttpEntity<>(notificationHeaders(operatorAccessToken, csrfHeaderToken, csrfCookie)), String.class);
        var operatorPage = objectMapper.readTree(operatorNotifications.getBody());
        assertThat(operatorPage.path("unreadCount").asInt()).isEqualTo(1);
        assertThat(operatorPage.path("items").get(0).path("read").asBoolean()).isFalse();
        socket.sendClose(WebSocket.NORMAL_CLOSURE, "test complete").get(5, TimeUnit.SECONDS);
    }

    private static HttpHeaders notificationHeaders(String accessToken, String csrfHeader, String csrfCookie) {
        var headers = new HttpHeaders();
        headers.setBearerAuth(accessToken);
        headers.set("X-CSRF-TOKEN", csrfHeader);
        headers.set("Cookie", "XSRF-TOKEN=" + csrfCookie);
        headers.set("X-Correlation-Id", UUID.randomUUID().toString());
        return headers;
    }

    private static String cookieValue(HttpHeaders headers, String cookieName) {
        return headers.getOrEmpty(HttpHeaders.SET_COOKIE).stream()
                .filter(value -> value.startsWith(cookieName + "="))
                .map(value -> value.substring(cookieName.length() + 1, value.indexOf(';')))
                .findFirst()
                .orElseThrow(() -> new AssertionError("Expected cookie was not set: " + cookieName));
    }
}
