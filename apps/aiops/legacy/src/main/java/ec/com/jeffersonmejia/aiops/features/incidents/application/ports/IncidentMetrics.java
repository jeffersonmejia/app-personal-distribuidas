package ec.com.jeffersonmejia.aiops.features.incidents.application.ports;

import java.time.Instant;

public interface IncidentMetrics {
    long countActive();

    long countResolvedAfter(Instant instant);
}
