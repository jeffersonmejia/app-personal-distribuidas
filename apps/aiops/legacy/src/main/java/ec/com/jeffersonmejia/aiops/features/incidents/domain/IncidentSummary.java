package ec.com.jeffersonmejia.aiops.features.incidents.domain;

import java.time.Instant;
import java.util.UUID;

public record IncidentSummary(
        UUID id,
        UUID correlationId,
        String serviceId,
        IncidentSeverity severity,
        IncidentStatus status,
        String title,
        Instant firstObservedAt,
        Instant lastObservedAt) {
}
