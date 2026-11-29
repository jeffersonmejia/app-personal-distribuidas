package ec.com.jeffersonmejia.laboratorio.pedidos.features.orders.infrastructure.adapters;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertThrows;
import static org.springframework.test.web.client.match.MockRestRequestMatchers.method;
import static org.springframework.test.web.client.match.MockRestRequestMatchers.requestTo;
import static org.springframework.test.web.client.response.MockRestResponseCreators.withStatus;
import static org.springframework.test.web.client.response.MockRestResponseCreators.withSuccess;

import ec.com.jeffersonmejia.laboratorio.pedidos.features.orders.application.services.ProductUnavailableException;
import ec.com.jeffersonmejia.laboratorio.pedidos.features.orders.application.services.ProductsServiceUnavailableException;
import io.github.resilience4j.circuitbreaker.CircuitBreakerRegistry;
import io.github.resilience4j.retry.RetryConfig;
import io.github.resilience4j.retry.RetryRegistry;
import io.micrometer.core.instrument.simple.SimpleMeterRegistry;
import java.time.Duration;
import java.util.List;
import java.util.UUID;
import org.junit.jupiter.api.AfterEach;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.springframework.http.HttpMethod;
import org.springframework.http.HttpStatus;
import org.springframework.security.authentication.UsernamePasswordAuthenticationToken;
import org.springframework.security.core.context.SecurityContextHolder;
import org.springframework.security.oauth2.jwt.Jwt;
import org.springframework.test.web.client.MockRestServiceServer;
import org.springframework.web.client.RestClient;

class OrderProductsDependencyMetricsTest {
    private static final UUID PRODUCT_ID = UUID.fromString("10000000-0000-4000-8000-000000000001");
    private static final UUID CORRELATION_ID = UUID.fromString("ceef74b4-3d86-4bd3-a4d6-0884f7aaf8d7");
    private static final String PRODUCT_URL = "http://products.test/api/v1/products/" + PRODUCT_ID;

    private SimpleMeterRegistry registry;
    private MockRestServiceServer server;
    private OrderProductsRestAdapter adapter;

    @BeforeEach
    void setUp() {
        registry = new SimpleMeterRegistry();
        var builder = RestClient.builder().baseUrl("http://products.test");
        server = MockRestServiceServer.bindTo(builder).build();
        var retryConfig = RetryConfig.custom()
                .maxAttempts(3)
                .waitDuration(Duration.ZERO)
                .retryExceptions(RetryableProductsCallException.class)
                .build();
        adapter = new OrderProductsRestAdapter(
                builder.build(), CircuitBreakerRegistry.ofDefaults(), RetryRegistry.of(retryConfig),
                new ProductsDependencyMetrics(registry));

        var jwt = Jwt.withTokenValue("test-access-token")
                .header("alg", "none")
                .subject("test-user")
                .build();
        SecurityContextHolder.getContext().setAuthentication(
                new UsernamePasswordAuthenticationToken(jwt, null, List.of()));
    }

    @AfterEach
    void tearDown() {
        SecurityContextHolder.clearContext();
        registry.close();
    }

    @Test
    void initializesBothBoundedOutcomeCountersAtZero() {
        assertEquals(0.0, count("success"));
        assertEquals(0.0, count("failure"));
    }

    @Test
    void countsValidProductResponseAsSuccessfulHttpAttempt() {
        server.expect(requestTo(PRODUCT_URL)).andExpect(method(HttpMethod.GET))
                .andRespond(withSuccess("""
                        {"id":"10000000-0000-4000-8000-000000000001","sku":"LAB-1",
                         "name":"Product","unitPrice":"8.50","currency":"USD"}
                        """, org.springframework.http.MediaType.APPLICATION_JSON));

        adapter.getActiveProduct(PRODUCT_ID, CORRELATION_ID);

        assertEquals(1.0, count("success"));
        assertEquals(0.0, count("failure"));
        server.verify();
    }

    @Test
    void counts404AsDependencySuccessWhilePreservingBusinessException() {
        server.expect(requestTo(PRODUCT_URL)).andRespond(withStatus(HttpStatus.NOT_FOUND));

        assertThrows(ProductUnavailableException.class,
                () -> adapter.getActiveProduct(PRODUCT_ID, CORRELATION_ID));

        assertEquals(1.0, count("success"));
        assertEquals(0.0, count("failure"));
        server.verify();
    }

    @Test
    void countsEveryRetriedServerFailureAsAnAttempt() {
        server.expect(org.springframework.test.web.client.ExpectedCount.times(3), requestTo(PRODUCT_URL))
                .andRespond(withStatus(HttpStatus.SERVICE_UNAVAILABLE));

        assertThrows(ProductsServiceUnavailableException.class,
                () -> adapter.getActiveProduct(PRODUCT_ID, CORRELATION_ID));

        assertEquals(0.0, count("success"));
        assertEquals(3.0, count("failure"));
        server.verify();
    }

    @Test
    void countsMalformedProductDataAsFailure() {
        server.expect(requestTo(PRODUCT_URL)).andRespond(withSuccess("""
                {"id":"10000000-0000-4000-8000-000000000001","sku":"LAB-1",
                 "name":"Product","unitPrice":"not-a-price","currency":"USD"}
                """, org.springframework.http.MediaType.APPLICATION_JSON));

        assertThrows(ProductsServiceUnavailableException.class,
                () -> adapter.getActiveProduct(PRODUCT_ID, CORRELATION_ID));

        assertEquals(0.0, count("success"));
        assertEquals(1.0, count("failure"));
        server.verify();
    }

    @Test
    void circuitBreakerRejectionDoesNotCountAsOutgoingAttempt() {
        var circuitBreakers = CircuitBreakerRegistry.ofDefaults();
        circuitBreakers.circuitBreaker("products").transitionToOpenState();
        adapter = new OrderProductsRestAdapter(
                RestClient.builder().baseUrl("http://products.test").build(), circuitBreakers,
                RetryRegistry.ofDefaults(), new ProductsDependencyMetrics(registry));

        assertThrows(ProductsServiceUnavailableException.class,
                () -> adapter.getActiveProduct(PRODUCT_ID, CORRELATION_ID));

        assertEquals(0.0, count("success"));
        assertEquals(0.0, count("failure"));
        server.verify();
    }

    private double count(String outcome) {
        return registry.get("aiops.dependency.requests")
                .tags("application", "microservices-orders", "dependency", "microservices-products",
                        "outcome", outcome)
                .counter().count();
    }
}
