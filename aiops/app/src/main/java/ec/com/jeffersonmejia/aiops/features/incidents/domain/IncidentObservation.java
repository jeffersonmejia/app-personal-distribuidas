package ec.com.jeffersonmejia.aiops.features.incidents.domain;

import ec.com.jeffersonmejia.aiops.features.observability.domain.ObservationState;
import java.time.Instant;

public record IncidentObservation(
        String serviceId,
        String serviceName,
        ObservationState state,
        Double requestsPerSecond,
        Double httpP95Milliseconds,
        Double http5xxRate,
        Instant observedAt) {
}
