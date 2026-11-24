package ec.com.jeffersonmejia.aiops.features.incidents.domain;

import java.time.Instant;
import java.util.UUID;

public record IncidentNotification(
        UUID id,
        UUID incidentId,
        IncidentSeverity severity,
        String title,
        Instant occurredAt,
        boolean read,
        IncidentStatus status) {
}
