package ec.com.jeffersonmejia.aiops.features.incidents.domain;

import java.time.Instant;

public record IncidentTimelineEntry(Instant at, IncidentEventKind kind, String summary) {
}
