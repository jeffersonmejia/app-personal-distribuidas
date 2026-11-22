package ec.com.jeffersonmejia.aiops.contracts;

import static org.assertj.core.api.Assertions.assertThat;
import static org.junit.jupiter.api.Assertions.assertEquals;

import java.io.IOException;
import java.nio.file.Files;
import java.nio.file.Path;
import java.util.ArrayList;
import java.util.Map;

import org.junit.jupiter.api.Test;
import org.yaml.snakeyaml.Yaml;

import tools.jackson.databind.JsonNode;
import tools.jackson.databind.ObjectMapper;

class ApiContractsTest {

    @Test
    void openApiContractPublishesImplementedAuthenticationAndHealthOperations() throws IOException {
        var contract = findRepositoryRoot().resolve("aiops/contracts/v1/openapi.yaml");
        Map<String, Object> openApi;
        try (var input = Files.newInputStream(contract)) {
            openApi = new Yaml().load(input);
        }

        assertEquals("3.1.1", openApi.get("openapi"));
        var paths = (Map<String, Object>) openApi.get("paths");
        assertThat(paths).containsOnlyKeys(
                "/api/v1/auth/bootstrap", "/api/v1/auth/csrf", "/api/v1/auth/login",
                "/api/v1/auth/refresh", "/api/v1/auth/logout", "/api/v1/auth/me",
                "/api/v1/auth/users", "/api/v1/auth/users/{userId}", "/actuator/health");
        var authOperations = (Map<String, Object>) paths.get("/api/v1/auth/bootstrap");
        var post = (Map<String, Object>) authOperations.get("post");
        assertEquals("bootstrapAioPsAdministrator", post.get("operationId"));
        assertThat((Map<String, Object>) post.get("responses")).containsKeys("201", "400", "403", "409", "503");
        assertThat((java.util.List<?>) post.get("security")).isEmpty();
        assertThat((java.util.List<Map<String, Object>>) post.get("parameters"))
                .anySatisfy(parameter -> {
                    assertEquals("X-AIOps-Bootstrap-Key", parameter.get("name"));
                    assertEquals(Boolean.TRUE, parameter.get("required"));
                });

        var login = (Map<String, Object>) ((Map<String, Object>) paths.get("/api/v1/auth/login")).get("post");
        assertEquals("loginAioPsUser", login.get("operationId"));
        assertThat((Map<String, Object>) login.get("responses")).containsKeys("200", "400", "401", "403");
        assertThat((java.util.List<?>) login.get("security")).isEmpty();
        var refresh = (Map<String, Object>) ((Map<String, Object>) paths.get("/api/v1/auth/refresh")).get("post");
        assertEquals("rotateAioPsRefreshToken", refresh.get("operationId"));
        assertThat((Map<String, Object>) refresh.get("responses")).containsKeys("200", "401", "403");
        var createUser = (Map<String, Object>) ((Map<String, Object>) paths.get("/api/v1/auth/users")).get("post");
        assertEquals("createAioPsUser", createUser.get("operationId"));
        assertThat((Map<String, Object>) createUser.get("responses")).containsKeys("201", "400", "401", "403", "409");
        var deactivateUser = (Map<String, Object>) ((Map<String, Object>) paths
                .get("/api/v1/auth/users/{userId}")).get("delete");
        assertEquals("deactivateAioPsUser", deactivateUser.get("operationId"));
        assertThat((Map<String, Object>) deactivateUser.get("responses")).containsKeys("200", "401", "403", "404", "409");
        var operations = (Map<String, Object>) paths.get("/actuator/health");
        var get = (Map<String, Object>) operations.get("get");
        assertEquals("getHealth", get.get("operationId"));
        assertThat((Map<String, Object>) get.get("responses")).containsKeys("200", "400", "503");

        var globalSecurity = (java.util.List<Map<String, Object>>) openApi.get("security");
        assertThat(globalSecurity).containsExactly(Map.of("accessToken", java.util.List.of()));
        var components = (Map<String, Object>) openApi.get("components");
        assertThat((Map<String, Object>) components.get("securitySchemes")).containsKey("accessToken");
        assertThat((Map<String, Object>) components.get("schemas")).containsKeys(
                "ApiProblem", "PageResponse", "AioPsRole", "CreateAioPsUserRequest", "ManagedAioPsUser");
    }

    @Test
    void incidentEventSchemaHasVersionedCorrelationAndNormativeStates() throws IOException {
        var contract = findRepositoryRoot().resolve("aiops/contracts/events/v1/incident-status.schema.json");
        JsonNode schema;
        try (var input = Files.newInputStream(contract)) {
            schema = new ObjectMapper().readTree(input);
        }

        assertEquals("incident.status.v1", schema.path("properties").path("type").path("const").asString());
        assertEquals(1, schema.path("properties").path("schemaVersion").path("const").asInt());
        assertThat(arrayStrings(schema.path("required")))
                .contains("incidentId", "correlationId", "occurredAt", "payload");
        assertThat(arrayStrings(
                schema.path("properties").path("payload").path("properties").path("status").path("enum")))
                .containsExactly("DETECTADO", "EN_DIAGNOSTICO", "PENDIENTE_APROBACION",
                        "EN_RECUPERACION", "RESUELTO", "FALLIDO");
        assertEquals("uuid", schema.path("properties").path("incidentId").path("format").asString());
        assertEquals("uuid", schema.path("properties").path("correlationId").path("format").asString());
        assertEquals("date-time", schema.path("properties").path("occurredAt").path("format").asString());
    }

    @Test
    void observabilityContractPublishesReadViewsAndShortLivedEventsTicket() throws IOException {
        var contract = findRepositoryRoot().resolve("aiops/contracts/v1/observability.yaml");
        Map<String, Object> openApi;
        try (var input = Files.newInputStream(contract)) {
            openApi = new Yaml().load(input);
        }

        assertEquals("3.1.1", openApi.get("openapi"));
        var paths = (Map<String, Object>) openApi.get("paths");
        assertThat(paths).containsKeys(
                "/api/v1/observability/overview", "/api/v1/services", "/api/v1/incidents",
                "/api/v1/incidents/{incidentId}", "/api/v1/ai/models", "/api/v1/ai/predictions",
                "/api/v1/notifications", "/api/v1/notifications/{notificationId}/read",
                "/api/v1/events/tickets");
        var overview = (Map<String, Object>) ((Map<String, Object>) paths
                .get("/api/v1/observability/overview")).get("get");
        assertEquals("getObservabilityOverview", overview.get("operationId"));
        var schemas = (Map<String, Object>) ((Map<String, Object>) openApi.get("components")).get("schemas");
        assertThat(schemas).containsKeys("ObservabilityOverview", "ServiceTopology", "IncidentDetail",
                "ModelMetadata", "PredictionResponse", "NotificationPage", "EventTicket");
        var ticket = (Map<String, Object>) schemas.get("EventTicket");
        assertThat((java.util.List<String>) ticket.get("required"))
                .contains("ticket", "expiresInSeconds", "webSocketPath", "subprotocol");
        assertEquals(30, ((Map<String, Object>) ticket.get("properties")).get("expiresInSeconds")
                instanceof Map<?, ?> expiry ? expiry.get("const") : null);
    }

    private static java.util.List<String> arrayStrings(JsonNode array) {
        var values = new ArrayList<String>();
        array.forEach(value -> values.add(value.asString()));
        return values;
    }

    private static Path findRepositoryRoot() {
        var current = Path.of(System.getProperty("user.dir")).toAbsolutePath();
        while (current != null && !Files.exists(current.resolve("aiops/contracts/v1/openapi.yaml"))) {
            current = current.getParent();
        }
        if (current == null) {
            throw new IllegalStateException("Cannot locate aiops/contracts/v1/openapi.yaml from test working directory.");
        }
        return current;
    }
}
