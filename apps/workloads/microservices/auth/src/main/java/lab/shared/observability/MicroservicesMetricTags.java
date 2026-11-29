package lab.shared.observability;

import io.micrometer.core.instrument.Tag;
import io.micrometer.core.instrument.config.MeterFilter;
import jakarta.enterprise.context.ApplicationScoped;
import jakarta.enterprise.inject.Produces;
import jakarta.inject.Singleton;
import java.util.List;

@ApplicationScoped
public class MicroservicesMetricTags {
    @Produces
    @Singleton
    MeterFilter microservicesApplicationTag() {
        return MeterFilter.commonTags(List.of(Tag.of("application", "microservices-auth")));
    }
}
