package ec.com.jeffersonmejia.aiops.features.incidents.domain;

import java.util.List;

public record IncidentDetail(
        java.util.UUID id,
        java.util.UUID correlationId,
        String serviceId,
        IncidentSeverity severity,
        IncidentStatus status,
        String title,
        java.time.Instant firstObservedAt,
        java.time.Instant lastObservedAt,
        String probableCause,
        Double confidence,
        List<String> affectedServices,
        List<IncidentTimelineEntry> timeline) {
}
