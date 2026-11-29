package ec.com.jeffersonmejia.laboratorio.pedidos.shared.observability;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertThrows;
import static org.junit.jupiter.api.Assertions.assertTrue;

import io.micrometer.core.instrument.simple.SimpleMeterRegistry;
import jakarta.servlet.ServletException;
import jakarta.servlet.http.HttpServletResponse;
import java.io.IOException;
import org.junit.jupiter.api.AfterEach;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.springframework.http.HttpStatus;
import org.springframework.mock.web.MockHttpServletRequest;
import org.springframework.mock.web.MockHttpServletResponse;

class ModelHttpMetricsFilterTest {
    private SimpleMeterRegistry registry;
    private ModelHttpMetricsFilter filter;

    @BeforeEach
    void setUp() {
        registry = new SimpleMeterRegistry();
        filter = new ModelHttpMetricsFilter(registry);
    }

    @AfterEach
    void tearDown() {
        registry.close();
    }

    @Test
    void preregistersZeroValuedMetersWithOnlyApplicationAndOutcomeTags() {
        assertEquals(0.0, nonServerErrors(), 0.0);
        assertEquals(0.0, serverErrors(), 0.0);
        assertEquals(0L, requestCount());
        assertEquals(5, registry.getMeters().size());
        assertEquals(1, registry.get(ModelHttpMetricsFilter.DURATION_METRIC)
                .tags("application", ModelHttpMetricsFilter.APPLICATION).timer().getId().getTags().size());
    }

    @Test
    void countsSuccessfulAndHttp5xxResponsesAndTimesBoth() throws Exception {
        invoke("GET", "/api/v1/orders", HttpStatus.OK.value(), (request, response) -> {});
        invoke("POST", "/api/v1/orders", HttpStatus.SERVICE_UNAVAILABLE.value(),
                (request, response) -> ((HttpServletResponse) response).setStatus(HttpStatus.SERVICE_UNAVAILABLE.value()));

        assertEquals(1.0, nonServerErrors(), 0.0);
        assertEquals(1.0, serverErrors(), 0.0);
        assertEquals(2L, requestCount());
    }

    @Test
    void countsAndTimesAnExceptionEscapingTheFilterChainAsServerError() {
        assertThrows(ServletException.class, () -> invoke(
                "GET", "/api/v1/orders", HttpStatus.OK.value(),
                (request, response) -> { throw new ServletException("unhandled"); }));

        assertEquals(0.0, nonServerErrors(), 0.0);
        assertEquals(1.0, serverErrors(), 0.0);
        assertEquals(1L, requestCount());
    }

    @Test
    void doesNotInventHttp5xxAfterAResponseWasAlreadyCommitted() throws Exception {
        var request = new MockHttpServletRequest("GET", "/api/v1/orders");
        var response = new MockHttpServletResponse();
        response.setStatus(HttpStatus.OK.value());
        response.flushBuffer();
        assertThrows(IOException.class, () -> filter.doFilter(request, response,
                (ignoredRequest, ignoredResponse) -> { throw new IOException("closed connection"); }));
        assertEquals(HttpStatus.OK.value(), response.getStatus());
        assertEquals(0.0, serverErrors(), 0.0);
        assertEquals(1.0, nonServerErrors(), 0.0);
        assertEquals(1L, requestCount());
    }

    @Test
    void varyingMethodsPathsAndStatusesDoNotCreateAdditionalMetersOrLabels() throws Exception {
        for (int index = 0; index < 100; index++) {
            String method = index % 2 == 0 ? "GET" : "POST";
            int status = index % 3 == 0 ? HttpStatus.BAD_REQUEST.value() : HttpStatus.OK.value();
            invoke(method, "/api/v1/orders/" + index, status,
                    (request, response) -> ((HttpServletResponse) response).setStatus(status));
        }

        assertEquals(5, registry.getMeters().size());
        registry.getMeters().forEach(meter -> meter.getId().getTags().forEach(tag -> {
            if (tag.getKey().equals("application")) {
                assertEquals(ModelHttpMetricsFilter.APPLICATION, tag.getValue());
            } else if (tag.getKey().equals("operation")) {
                assertEquals(ModelHttpMetricsFilter.ORDER_CREATE, tag.getValue());
            } else {
                assertEquals("outcome", tag.getKey());
                if (meter.getId().getName().equals(ModelHttpMetricsFilter.REQUESTS_METRIC)) {
                    assertTrue(tag.getValue().equals(ModelHttpMetricsFilter.NON_5XX)
                            || tag.getValue().equals(ModelHttpMetricsFilter.SERVER_ERROR));
                } else {
                    assertTrue(tag.getValue().equals(ModelHttpMetricsFilter.SUCCESS)
                            || tag.getValue().equals(ModelHttpMetricsFilter.FAILURE));
                }
            }
        }));
    }

    private void invoke(String method, String path, int initialStatus, MockHandler handler)
            throws IOException, ServletException {
        var request = new MockHttpServletRequest(method, path);
        var response = new MockHttpServletResponse();
        response.setStatus(initialStatus);
        filter.doFilter(request, response, handler::handle);
    }

    private double nonServerErrors() {
        return registry.get(ModelHttpMetricsFilter.REQUESTS_METRIC)
                .tags("application", ModelHttpMetricsFilter.APPLICATION,
                        "outcome", ModelHttpMetricsFilter.NON_5XX)
                .counter().count();
    }

    private double serverErrors() {
        return registry.get(ModelHttpMetricsFilter.REQUESTS_METRIC)
                .tags("application", ModelHttpMetricsFilter.APPLICATION,
                        "outcome", ModelHttpMetricsFilter.SERVER_ERROR)
                .counter().count();
    }

    private long requestCount() {
        return registry.get(ModelHttpMetricsFilter.DURATION_METRIC)
                .tags("application", ModelHttpMetricsFilter.APPLICATION).timer().count();
    }

    @FunctionalInterface
    private interface MockHandler {
        void handle(jakarta.servlet.ServletRequest request, jakarta.servlet.ServletResponse response)
                throws IOException, ServletException;
    }
}
