package ec.com.jeffersonmejia.aiops.features.incidents.domain;

import java.time.Instant;
import java.util.UUID;

public record IncidentStatusEvent(
        String type,
        int schemaVersion,
        UUID incidentId,
        UUID correlationId,
        Instant occurredAt,
        Payload payload) {

    public record Payload(IncidentStatus status) {
    }
}
