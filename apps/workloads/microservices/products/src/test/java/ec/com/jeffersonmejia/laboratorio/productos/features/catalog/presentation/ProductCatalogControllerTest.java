package ec.com.jeffersonmejia.laboratorio.productos.features.catalog.presentation;

import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.get;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.post;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.content;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.header;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.jsonPath;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.status;

import com.nimbusds.jose.jwk.JWKSet;
import com.nimbusds.jose.jwk.RSAKey;
import com.nimbusds.jose.jwk.source.ImmutableJWKSet;
import java.nio.charset.StandardCharsets;
import java.security.KeyFactory;
import java.security.interfaces.RSAPrivateKey;
import java.security.interfaces.RSAPublicKey;
import java.security.spec.PKCS8EncodedKeySpec;
import java.security.spec.X509EncodedKeySpec;
import java.time.Instant;
import java.util.Base64;
import java.util.List;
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
import org.springframework.test.context.ActiveProfiles;
import org.springframework.test.web.servlet.MockMvc;

@SpringBootTest
@AutoConfigureMockMvc
@ActiveProfiles("test")
@Import(ProductCatalogControllerTest.TestJwtConfiguration.class)
class ProductCatalogControllerTest {
    private static final String CORRELATION_ID = "ceef74b4-3d86-4bd3-a4d6-0884f7aaf8d7";

    @Autowired MockMvc mockMvc;
    @Autowired JwtEncoder jwtEncoder;
    @Autowired org.springframework.boot.health.registry.HealthContributorRegistry healthRegistry;

    @Test
    void authenticatedUserListsStablePagesOfExplicitTestData() throws Exception {
        mockMvc.perform(get("/api/v1/products")
                        .header("Authorization", bearerToken("USER"))
                        .header("X-Correlation-Id", CORRELATION_ID)
                        .param("page", "0")
                        .param("size", "2"))
                .andExpect(status().isOk())
                .andExpect(header().string("X-Correlation-Id", CORRELATION_ID))
                .andExpect(content().contentTypeCompatibleWith(MediaType.APPLICATION_JSON))
                .andExpect(jsonPath("$.items.length()").value(2))
                .andExpect(jsonPath("$.items[0].sku").value("LAB-ADAPTER-002"))
                .andExpect(jsonPath("$.items[0].testData").value(true))
                .andExpect(jsonPath("$.page").value(0))
                .andExpect(jsonPath("$.size").value(2))
                .andExpect(jsonPath("$.totalElements").value(4))
                .andExpect(jsonPath("$.totalPages").value(2));
    }

    @Test
    void authenticatedUserGetsProductWithMoneyAsTwoDecimalString() throws Exception {
        mockMvc.perform(get("/api/v1/products/10000000-0000-4000-8000-000000000001")
                        .header("Authorization", bearerToken("USER")))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.sku").value("LAB-USB-C-001"))
                .andExpect(jsonPath("$.unitPrice").value("8.50"))
                .andExpect(jsonPath("$.currency").value("USD"))
                .andExpect(jsonPath("$.testData").value(true));
    }

    @Test
    void invalidInputAndUnknownProductReturnNormalizedErrors() throws Exception {
        mockMvc.perform(get("/api/v1/products")
                        .header("Authorization", bearerToken("USER"))
                        .param("size", "101"))
                .andExpect(status().isBadRequest())
                .andExpect(jsonPath("$.code").value("INVALID_REQUEST"));

        mockMvc.perform(get("/api/v1/products/20000000-0000-4000-8000-000000000001")
                        .header("Authorization", bearerToken("USER")))
                .andExpect(status().isNotFound())
                .andExpect(jsonPath("$.code").value("PRODUCT_NOT_FOUND"));
    }

    @Test
    void missingOrInvalidBearerTokenIsRejected() throws Exception {
        mockMvc.perform(get("/api/v1/products"))
                .andExpect(status().isUnauthorized())
                .andExpect(header().exists("X-Correlation-Id"))
                .andExpect(jsonPath("$.correlationId").isNotEmpty())
                .andExpect(jsonPath("$.code").value("AUTHENTICATION_REQUIRED"));

        mockMvc.perform(get("/api/v1/products")
                        .header("X-Correlation-Id", CORRELATION_ID)
                        .header("Authorization", "Bearer not-a-signed-jwt"))
                .andExpect(status().isUnauthorized())
                .andExpect(content().contentTypeCompatibleWith(MediaType.APPLICATION_PROBLEM_JSON))
                .andExpect(header().string("X-Correlation-Id", CORRELATION_ID))
                .andExpect(jsonPath("$.correlationId").value(CORRELATION_ID))
                .andExpect(jsonPath("$.code").value("AUTHENTICATION_REQUIRED"));
    }

    @Test
    void readinessAndPrometheusMetricsAreAvailable() throws Exception {
        mockMvc.perform(get("/actuator/health/readiness"))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.status").value("UP"));

        mockMvc.perform(get("/actuator/prometheus"))
                .andExpect(status().isOk())
                .andExpect(content().contentTypeCompatibleWith(MediaType.TEXT_PLAIN));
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

    @Test
    void evaluationFaultInjectionRouteIsNotRegisteredOutsideEvaluationProfile() throws Exception {
        mockMvc.perform(post("/internal/evaluation/v1/faults"))
                .andExpect(status().isNotFound());
    }

    private String bearerToken(String role) {
        var now = Instant.now();
        var claims = JwtClaimsSet.builder()
                .issuer("microservices-auth")
                .subject("lab-user")
                .issuedAt(now.minusSeconds(1))
                .expiresAt(now.plusSeconds(600))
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
