package ec.com.jeffersonmejia.laboratorio.pedidos.shared.observability;

import io.micrometer.core.instrument.Counter;
import io.micrometer.core.instrument.MeterRegistry;
import io.micrometer.core.instrument.Tags;
import io.micrometer.core.instrument.Timer;
import jakarta.servlet.FilterChain;
import jakarta.servlet.ServletException;
import jakarta.servlet.http.HttpServletRequest;
import jakarta.servlet.http.HttpServletResponse;
import java.io.IOException;
import java.util.concurrent.TimeUnit;
import org.springframework.core.Ordered;
import org.springframework.core.annotation.Order;
import org.springframework.stereotype.Component;
import org.springframework.web.filter.OncePerRequestFilter;

/** Publishes bounded-cardinality HTTP metrics for the Orders model service. */
@Component
@Order(Ordered.HIGHEST_PRECEDENCE)
public final class ModelHttpMetricsFilter extends OncePerRequestFilter {
    static final String DURATION_METRIC = "aiops_model_http_request_duration";
    static final String REQUESTS_METRIC = "aiops_model_http_requests";
    static final String APPLICATION = "microservices-orders";
    static final String NON_5XX = "non_5xx";
    static final String SERVER_ERROR = "server_error";
    static final String ORDER_CREATE = "order_create";
    static final String SUCCESS = "success";
    static final String FAILURE = "failure";
    static final String BUSINESS_OPERATIONS_METRIC = "aiops_business_operations";

    private final Timer requestDuration;
    private final Counter nonServerErrors;
    private final Counter serverErrors;
    private final Counter orderCreateSuccesses;
    private final Counter orderCreateFailures;

    public ModelHttpMetricsFilter(MeterRegistry registry) {
        Tags applicationTag = Tags.of("application", APPLICATION);
        this.requestDuration = Timer.builder(DURATION_METRIC)
                .description("Duration of synchronous HTTP requests handled by Microservices Orders")
                .tags(applicationTag)
                .publishPercentileHistogram()
                .register(registry);
        this.nonServerErrors = Counter.builder(REQUESTS_METRIC)
                .description("Synchronous HTTP request outcomes handled by Microservices Orders")
                .tags(applicationTag.and("outcome", NON_5XX))
                .register(registry);
        this.serverErrors = Counter.builder(REQUESTS_METRIC)
                .description("Synchronous HTTP request outcomes handled by Microservices Orders")
                .tags(applicationTag.and("outcome", SERVER_ERROR))
                .register(registry);
        this.orderCreateSuccesses = Counter.builder(BUSINESS_OPERATIONS_METRIC)
                .description("Observed business operation outcomes for Microservices Orders")
                .tags(applicationTag.and("operation", ORDER_CREATE).and("outcome", SUCCESS))
                .register(registry);
        this.orderCreateFailures = Counter.builder(BUSINESS_OPERATIONS_METRIC)
                .description("Observed business operation outcomes for Microservices Orders")
                .tags(applicationTag.and("operation", ORDER_CREATE).and("outcome", FAILURE))
                .register(registry);
    }

    @Override
    protected void doFilterInternal(
            HttpServletRequest request, HttpServletResponse response, FilterChain filterChain)
            throws ServletException, IOException {
        long startedAt = System.nanoTime();
        try {
            filterChain.doFilter(request, response);
        } catch (IOException | ServletException | RuntimeException exception) {
            // Match the container's 500 response for an unhandled failure,
            // without relabeling headers that have already been committed.
            if (!response.isCommitted()) {
                response.setStatus(HttpServletResponse.SC_INTERNAL_SERVER_ERROR);
            }
            throw exception;
        } finally {
            requestDuration.record(System.nanoTime() - startedAt, TimeUnit.NANOSECONDS);
            if (response.getStatus() >= HttpServletResponse.SC_INTERNAL_SERVER_ERROR) {
                serverErrors.increment();
            } else {
                nonServerErrors.increment();
            }
            if (isOrderCreate(request)) {
                if (response.getStatus() >= HttpServletResponse.SC_OK
                        && response.getStatus() < HttpServletResponse.SC_MULTIPLE_CHOICES) {
                    orderCreateSuccesses.increment();
                } else {
                    orderCreateFailures.increment();
                }
            }
        }
    }

    private static boolean isOrderCreate(HttpServletRequest request) {
        return "POST".equals(request.getMethod())
                && (request.getContextPath() + "/api/v1/orders").equals(request.getRequestURI());
    }
}
