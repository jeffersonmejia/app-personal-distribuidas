package lab.shared.observability;

import io.micrometer.core.instrument.Counter;
import io.micrometer.core.instrument.MeterRegistry;
import io.micrometer.core.instrument.Timer;
import jakarta.enterprise.context.ApplicationScoped;
import jakarta.inject.Inject;
import jakarta.ws.rs.Priorities;
import jakarta.annotation.Priority;
import jakarta.ws.rs.container.ContainerRequestContext;
import jakarta.ws.rs.container.ContainerRequestFilter;
import jakarta.ws.rs.container.ContainerResponseContext;
import jakarta.ws.rs.container.ContainerResponseFilter;
import jakarta.ws.rs.ext.Provider;
import java.io.IOException;
import java.util.concurrent.TimeUnit;

@Provider
@ApplicationScoped
@Priority(Priorities.USER + 1)
public class ModelHttpMetricsFilter implements ContainerRequestFilter, ContainerResponseFilter {
    private static final String REQUESTS_METRIC = "aiops_model_http_requests";
    private static final String NON_5XX = "non_5xx";
    private static final String SERVER_ERROR = "server_error";
    private final Timer requestDuration;
    private final Counter nonServerErrors;
    private final Counter serverErrors;

    @Inject
    public ModelHttpMetricsFilter(MeterRegistry registry) {
        requestDuration = Timer.builder("aiops_model_http_request_duration")
                .description("Duration of synchronous HTTP requests handled by Microservices Auth")
                .publishPercentileHistogram().register(registry);
        nonServerErrors = Counter.builder(REQUESTS_METRIC)
                .description("Synchronous HTTP request outcomes handled by Microservices Auth")
                .tag("outcome", NON_5XX).register(registry);
        serverErrors = Counter.builder(REQUESTS_METRIC)
                .description("Synchronous HTTP request outcomes handled by Microservices Auth")
                .tag("outcome", SERVER_ERROR).register(registry);
    }

    @Override
    public void filter(ContainerRequestContext request) throws IOException {
        request.setProperty(CorrelationIdFilter.REQUEST_START, System.nanoTime());
    }

    @Override
    public void filter(ContainerRequestContext request, ContainerResponseContext response) throws IOException {
        Object started = request.getProperty(CorrelationIdFilter.REQUEST_START);
        if (started instanceof Long startedAt) {
            requestDuration.record(System.nanoTime() - startedAt, TimeUnit.NANOSECONDS);
        }
        if (response.getStatus() >= 500) serverErrors.increment();
        else nonServerErrors.increment();
    }
}
