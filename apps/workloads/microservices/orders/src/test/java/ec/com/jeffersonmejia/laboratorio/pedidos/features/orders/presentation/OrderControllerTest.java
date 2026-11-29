package ec.com.jeffersonmejia.laboratorio.pedidos.features.orders.presentation;

import static org.mockito.ArgumentMatchers.any;
import static org.mockito.ArgumentMatchers.eq;
import static org.mockito.Mockito.doThrow;
import static org.mockito.Mockito.times;
import static org.mockito.Mockito.verify;
import static org.mockito.Mockito.when;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.get;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.post;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.content;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.header;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.jsonPath;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.status;

import com.nimbusds.jose.jwk.JWKSet;
import com.nimbusds.jose.jwk.RSAKey;
import com.nimbusds.jose.jwk.source.ImmutableJWKSet;
import ec.com.jeffersonmejia.laboratorio.pedidos.features.orders.application.ports.ProductCatalogPort;
import ec.com.jeffersonmejia.laboratorio.pedidos.features.orders.application.ports.ProductCatalogPort.ProductSnapshot;
import ec.com.jeffersonmejia.laboratorio.pedidos.features.orders.application.services.ProductsServiceUnavailableException;
import java.math.BigDecimal;
import java.nio.charset.StandardCharsets;
import java.security.KeyFactory;
import java.security.interfaces.RSAPrivateKey;
import java.security.interfaces.RSAPublicKey;
import java.security.spec.PKCS8EncodedKeySpec;
import java.security.spec.X509EncodedKeySpec;
import java.time.Instant;
import java.util.Base64;
import java.util.List;
import java.util.UUID;
import java.util.concurrent.CountDownLatch;
import java.util.concurrent.Executors;
import java.util.concurrent.TimeUnit;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.boot.webmvc.test.autoconfigure.AutoConfigureMockMvc;
import org.springframework.boot.test.context.TestConfiguration;
import org.springframework.context.annotation.Bean;
import org.springframework.context.annotation.Import;
import org.springframework.core.io.ClassPathResource;
import org.springframework.http.MediaType;
import org.springframework.security.oauth2.jose.jws.SignatureAlgorithm;
import org.springframework.security.oauth2.jwt.JwtClaimsSet;
import org.springframework.security.oauth2.jwt.JwtEncoder;
import org.springframework.security.oauth2.jwt.JwtEncoderParameters;
import org.springframework.security.oauth2.jwt.JwsHeader;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.test.context.ActiveProfiles;
import org.springframework.test.context.bean.override.mockito.MockitoBean;
import org.springframework.test.web.servlet.MockMvc;

@SpringBootTest
@AutoConfigureMockMvc
@ActiveProfiles("test")
@Import(OrderControllerTest.TestJwtConfiguration.class)
class OrderControllerTest {
    private static final UUID USER_ID = UUID.fromString("aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa");
    private static final UUID OTHER_USER_ID = UUID.fromString("bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb");
    private static final UUID PRODUCT_ID = UUID.fromString("10000000-0000-4000-8000-000000000001");
    private static final UUID PRODUCT_ID_2 = UUID.fromString("10000000-0000-4000-8000-000000000002");
    private static final String CORRELATION_ID = "ceef74b4-3d86-4bd3-a4d6-0884f7aaf8d7";

    @Autowired MockMvc mockMvc;
    @Autowired JwtEncoder jwtEncoder;
    @Autowired JdbcTemplate jdbc;
    @Autowired org.springframework.boot.health.registry.HealthContributorRegistry healthRegistry;
    @MockitoBean ProductCatalogPort products;

    @BeforeEach
    void clearOrders() {
        jdbc.execute("DELETE FROM orders.order_items");
        jdbc.execute("DELETE FROM orders.orders");
    }

    @Test
    void createsOrderWithServerVerifiedProductSnapshotsAndExactMoney() throws Exception {
        stubProduct(PRODUCT_ID, "LAB-USB-C-001", "Cable USB-C", "8.50");
        stubProduct(PRODUCT_ID_2, "LAB-ADAPTER-002", "Adaptador", "12.00");

        mockMvc.perform(createRequest(USER_ID, "order-key-1", """
                {"items":[
                  {"productId":"10000000-0000-4000-8000-000000000001","quantity":1},
                  {"productId":"10000000-0000-4000-8000-000000000002","quantity":2}
                ]}
                """))
                .andExpect(status().isCreated())
                .andExpect(header().string("Location", org.hamcrest.Matchers.startsWith("/api/v1/orders/")))
                .andExpect(header().string("Idempotency-Replayed", "false"))
                .andExpect(header().string("X-Correlation-Id", CORRELATION_ID))
                .andExpect(jsonPath("$.userId").value(USER_ID.toString()))
                .andExpect(jsonPath("$.status").value("CREATED"))
                .andExpect(jsonPath("$.items.length()") .value(2))
                .andExpect(jsonPath("$.items[0].sku").value("LAB-USB-C-001"))
                .andExpect(jsonPath("$.items[0].unitPrice").value("8.50"))
                .andExpect(jsonPath("$.items[1].lineTotal").value("24.00"))
                .andExpect(jsonPath("$.totalAmount").value("32.50"))
                .andExpect(jsonPath("$.currency").value("USD"));
        verify(products).getActiveProduct(eq(PRODUCT_ID), any());
        verify(products).getActiveProduct(eq(PRODUCT_ID_2), any());
    }

    @Test
    void replaysSameUserAndKeyAndRejectsChangedRequestBody() throws Exception {
        stubProduct(PRODUCT_ID, "LAB-USB-C-001", "Cable USB-C", "8.50");
        var body = "{\"items\":[{\"productId\":\"10000000-0000-4000-8000-000000000001\",\"quantity\":1}]}";

        mockMvc.perform(createRequest(USER_ID, "stable-key", body))
                .andExpect(status().isCreated())
                .andExpect(jsonPath("$.totalAmount").value("8.50"));
        mockMvc.perform(createRequest(USER_ID, "stable-key", body))
                .andExpect(status().isOk())
                .andExpect(header().string("Idempotency-Replayed", "true"))
                .andExpect(jsonPath("$.totalAmount").value("8.50"));
        mockMvc.perform(createRequest(USER_ID, "stable-key",
                        "{\"items\":[{\"productId\":\"10000000-0000-4000-8000-000000000001\",\"quantity\":2}]}"))
                .andExpect(status().isConflict())
                .andExpect(jsonPath("$.code").value("IDEMPOTENCY_KEY_REUSED"));
        verify(products, times(1)).getActiveProduct(eq(PRODUCT_ID), any());
    }

    @Test
    void concurrentRequestsWithSameUserAndKeyPersistOnlyOneOrder() throws Exception {
        var productsCalled = new CountDownLatch(2);
        var releaseProducts = new CountDownLatch(1);
        var snapshot = new ProductSnapshot(PRODUCT_ID, "LAB-USB-C-001", "Cable USB-C",
                new BigDecimal("8.50"), "USD");
        org.mockito.Mockito.doAnswer(invocation -> {
            productsCalled.countDown();
            if (!releaseProducts.await(5, TimeUnit.SECONDS)) {
                throw new IllegalStateException("Concurrent catalog requests did not synchronize.");
            }
            return snapshot;
        }).when(products).getActiveProduct(eq(PRODUCT_ID), any());
        var body = "{\"items\":[{\"productId\":\"10000000-0000-4000-8000-000000000001\",\"quantity\":1}]}";
        var executor = Executors.newFixedThreadPool(2);
        var requestStart = new CountDownLatch(1);
        try {
            var first = executor.submit(() -> {
                requestStart.await();
                return mockMvc.perform(createRequest(USER_ID, "simultaneous-key", body)).andReturn();
            });
            var second = executor.submit(() -> {
                requestStart.await();
                return mockMvc.perform(createRequest(USER_ID, "simultaneous-key", body)).andReturn();
            });
            requestStart.countDown();
            if (!productsCalled.await(5, TimeUnit.SECONDS)) {
                throw new AssertionError("Both requests should pass the idempotency lookup before saving.");
            }
            releaseProducts.countDown();
            var firstResponse = first.get(10, TimeUnit.SECONDS).getResponse();
            var secondResponse = second.get(10, TimeUnit.SECONDS).getResponse();
            var statusCodes = List.of(firstResponse.getStatus(), secondResponse.getStatus()).stream().sorted().toList();
            org.junit.jupiter.api.Assertions.assertEquals(List.of(200, 201), statusCodes);
            var mapper = tools.jackson.databind.json.JsonMapper.builder().build();
            var firstId = mapper.readTree(firstResponse.getContentAsString()).get("id").asText();
            var secondId = mapper.readTree(secondResponse.getContentAsString()).get("id").asText();
            org.junit.jupiter.api.Assertions.assertEquals(firstId, secondId);
            mockMvc.perform(get("/api/v1/orders").header("Authorization", bearerToken(USER_ID, "USER")))
                    .andExpect(status().isOk())
                    .andExpect(jsonPath("$.totalElements").value(1));
        } finally {
            releaseProducts.countDown();
            executor.shutdownNow();
        }
    }

    @Test
    void catalogFailureDoesNotPersistAnOrder() throws Exception {
        doThrow(new ProductsServiceUnavailableException())
                .when(products).getActiveProduct(eq(PRODUCT_ID), any());
        var body = "{\"items\":[{\"productId\":\"10000000-0000-4000-8000-000000000001\",\"quantity\":1}]}";

        mockMvc.perform(createRequest(USER_ID, "no-save-on-failure", body))
                .andExpect(status().isServiceUnavailable())
                .andExpect(jsonPath("$.code").value("PRODUCTS_UNAVAILABLE"));
        mockMvc.perform(get("/api/v1/orders")
                        .header("Authorization", bearerToken(USER_ID, "USER")))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.totalElements").value(0));
    }

    @Test
    void onlyTheOwnerCanReadOrderOrHistory() throws Exception {
        stubProduct(PRODUCT_ID, "LAB-USB-C-001", "Cable USB-C", "8.50");
        var body = "{\"items\":[{\"productId\":\"10000000-0000-4000-8000-000000000001\",\"quantity\":1}]}";
        var created = mockMvc.perform(createRequest(USER_ID, "private-order", body))
                .andExpect(status().isCreated())
                .andReturn().getResponse().getContentAsString();
        var orderId = tools.jackson.databind.json.JsonMapper.builder().build()
                .readTree(created).get("id").asText();

        mockMvc.perform(get("/api/v1/orders/{id}", orderId)
                        .header("Authorization", bearerToken(OTHER_USER_ID, "USER")))
                .andExpect(status().isNotFound())
                .andExpect(jsonPath("$.code").value("ORDER_NOT_FOUND"));
        mockMvc.perform(get("/api/v1/orders")
                        .header("Authorization", bearerToken(OTHER_USER_ID, "USER")))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.totalElements").value(0));
        mockMvc.perform(get("/api/v1/orders")
                        .header("Authorization", bearerToken(USER_ID, "USER")))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.totalElements").value(1))
                .andExpect(jsonPath("$.items[0].id").value(orderId));
    }

    @Test
    void invalidInputMissingAuthenticationAndActuatorAreHandled() throws Exception {
        mockMvc.perform(get("/api/v1/orders").param("size", "101")
                        .header("Authorization", bearerToken(USER_ID, "USER")))
                .andExpect(status().isBadRequest())
                .andExpect(jsonPath("$.code").value("INVALID_REQUEST"));
        mockMvc.perform(post("/api/v1/orders").contentType(MediaType.APPLICATION_JSON)
                        .content("{\"items\":[]}"))
                .andExpect(status().isUnauthorized())
                .andExpect(header().exists("X-Correlation-Id"))
                .andExpect(jsonPath("$.correlationId").isNotEmpty())
                .andExpect(jsonPath("$.code").value("AUTHENTICATION_REQUIRED"));
        mockMvc.perform(createRequest(USER_ID, "bad key", "{\"items\":[]}"))
                .andExpect(status().isBadRequest());
        mockMvc.perform(get("/actuator/health/readiness"))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.status").value("UP"));
        mockMvc.perform(get("/actuator/prometheus"))
                .andExpect(status().isOk())
                .andExpect(content().contentTypeCompatibleWith(MediaType.TEXT_PLAIN));
    }

    @Test
    void invalidTokenAndMalformedInputReturnContractErrors() throws Exception {
        mockMvc.perform(get("/api/v1/orders")
                        .header("Authorization", "Bearer invalid")
                        .header("X-Correlation-Id", CORRELATION_ID))
                .andExpect(status().isUnauthorized())
                .andExpect(content().contentTypeCompatibleWith(MediaType.APPLICATION_PROBLEM_JSON))
                .andExpect(header().string("X-Correlation-Id", CORRELATION_ID))
                .andExpect(jsonPath("$.correlationId").value(CORRELATION_ID))
                .andExpect(jsonPath("$.code").value("AUTHENTICATION_REQUIRED"));
        mockMvc.perform(get("/api/v1/orders/not-a-uuid")
                        .header("Authorization", bearerToken(USER_ID, "USER")))
                .andExpect(status().isBadRequest())
                .andExpect(jsonPath("$.code").value("INVALID_REQUEST"));
        mockMvc.perform(createRequest(USER_ID, "malformed-json", "{"))
                .andExpect(status().isBadRequest())
                .andExpect(jsonPath("$.code").value("INVALID_REQUEST"));
    }

    @Test
    void readinessTracksDatabaseAvailability() throws Exception {
        var database = healthRegistry.unregisterContributor("db");
        try {
            healthRegistry.registerContributor("db",
                    (org.springframework.boot.health.contributor.HealthIndicator) () ->
                            org.springframework.boot.health.contributor.Health.down().build());
            mockMvc.perform(get("/actuator/health/readiness"))
                    .andExpect(status().isServiceUnavailable())
                    .andExpect(jsonPath("$.status").value("DOWN"));
        } finally {
            healthRegistry.unregisterContributor("db");
            healthRegistry.registerContributor("db", database);
        }
        mockMvc.perform(get("/actuator/health/readiness"))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.status").value("UP"));
    }

    private org.springframework.test.web.servlet.request.MockHttpServletRequestBuilder createRequest(
            UUID userId, String key, String body) {
        return post("/api/v1/orders")
                .header("Authorization", bearerToken(userId, "USER"))
                .header("Idempotency-Key", key)
                .header("X-Correlation-Id", CORRELATION_ID)
                .contentType(MediaType.APPLICATION_JSON)
                .content(body);
    }

    private void stubProduct(UUID id, String sku, String name, String price) {
        when(products.getActiveProduct(eq(id), any()))
                .thenReturn(new ProductSnapshot(id, sku, name, new BigDecimal(price), "USD"));
    }

    private String bearerToken(UUID userId, String role) {
        var now = Instant.now();
        var claims = JwtClaimsSet.builder()
                .issuer("microservices-auth")
                .subject(userId.toString())
                .issuedAt(now.minusSeconds(1))
                .expiresAt(now.plusSeconds(600))
                .claim("uid", userId.toString())
                .claim("role", role)
                .claim("roles", List.of(role))
                .build();
        var header = JwsHeader.with(SignatureAlgorithm.RS256).build();
        return "Bearer " + jwtEncoder.encode(JwtEncoderParameters.from(header, claims)).getTokenValue();
    }

    @TestConfiguration(proxyBeanMethods = false)
    static class TestJwtConfiguration {
        @Bean
        JwtEncoder testJwtEncoder() throws Exception {
            var factory = KeyFactory.getInstance("RSA");
            var publicKey = (RSAPublicKey) factory.generatePublic(
                    new X509EncodedKeySpec(readPem("keys/lab-auth-public-key.pem", "PUBLIC KEY")));
            var privateKey = (RSAPrivateKey) factory.generatePrivate(
                    new PKCS8EncodedKeySpec(readPem("keys/lab-auth-private-key.pem", "PRIVATE KEY")));
            var jwk = new RSAKey.Builder(publicKey).privateKey(privateKey).keyID("microservices-auth-test").build();
            return new org.springframework.security.oauth2.jwt.NimbusJwtEncoder(
                    new ImmutableJWKSet<>(new JWKSet(jwk)));
        }

        private static byte[] readPem(String resource, String label) throws Exception {
            try (var input = new ClassPathResource(resource).getInputStream()) {
                var pem = new String(input.readAllBytes(), StandardCharsets.US_ASCII);
                var body = pem.replace("-----BEGIN " + label + "-----", "")
                        .replace("-----END " + label + "-----", "")
                        .replaceAll("\\s", "");
                return Base64.getDecoder().decode(body);
            }
        }
    }
}
