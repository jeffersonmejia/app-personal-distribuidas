package ec.com.jeffersonmejia.laboratorio.productos.shared.observability;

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

/** Publishes bounded-cardinality HTTP metrics for the Products model service. */
@Component
@Order(Ordered.HIGHEST_PRECEDENCE)
public final class ModelHttpMetricsFilter extends OncePerRequestFilter {
    private static final String DURATION_METRIC = "aiops_model_http_request_duration";
    private static final String REQUESTS_METRIC = "aiops_model_http_requests";
    private static final String APPLICATION = "microservices-products";
    private static final String NON_5XX = "non_5xx";
    private static final String SERVER_ERROR = "server_error";

    private final Timer requestDuration;
    private final Counter nonServerErrors;
    private final Counter serverErrors;

    public ModelHttpMetricsFilter(MeterRegistry registry) {
        Tags applicationTag = Tags.of("application", APPLICATION);
        this.requestDuration = Timer.builder(DURATION_METRIC)
                .description("Duration of synchronous HTTP requests handled by Microservices Products")
                .tags(applicationTag)
                .publishPercentileHistogram()
                .register(registry);
        this.nonServerErrors = Counter.builder(REQUESTS_METRIC)
                .description("Synchronous HTTP request outcomes handled by Microservices Products")
                .tags(applicationTag.and("outcome", NON_5XX))
                .register(registry);
        this.serverErrors = Counter.builder(REQUESTS_METRIC)
                .description("Synchronous HTTP request outcomes handled by Microservices Products")
                .tags(applicationTag.and("outcome", SERVER_ERROR))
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
        }
    }
}
