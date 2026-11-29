package ec.com.jeffersonmejia.laboratorio.pedidos.features.orders.infrastructure.adapters;

import io.micrometer.core.instrument.Counter;
import io.micrometer.core.instrument.MeterRegistry;
import org.springframework.stereotype.Component;

/** Records bounded-cardinality outcomes for actual Orders-to-Products HTTP attempts. */
@Component
public final class ProductsDependencyMetrics {
    private static final String METRIC_NAME = "aiops.dependency.requests";
    private static final String APPLICATION = "microservices-orders";
    private static final String DEPENDENCY = "microservices-products";

    private final Counter success;
    private final Counter failure;

    public ProductsDependencyMetrics(MeterRegistry registry) {
        this.success = counter(registry, "success");
        this.failure = counter(registry, "failure");
    }

    public void recordAttempt(boolean successfulResponse) {
        (successfulResponse ? success : failure).increment();
    }

    private static Counter counter(MeterRegistry registry, String outcome) {
        return Counter.builder(METRIC_NAME)
                .description("Outgoing HTTP attempts from Orders to Products by dependency outcome")
                .tags("application", APPLICATION, "dependency", DEPENDENCY, "outcome", outcome)
                .register(registry);
    }
}
