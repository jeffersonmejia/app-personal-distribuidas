package ec.com.jeffersonmejia.aiops.features.incidents.infrastructure.persistence;

import ec.com.jeffersonmejia.aiops.features.incidents.domain.IncidentEventKind;
import ec.com.jeffersonmejia.aiops.features.incidents.domain.IncidentTimelineEntry;
import jakarta.persistence.Column;
import jakarta.persistence.Entity;
import jakarta.persistence.EnumType;
import jakarta.persistence.Enumerated;
import jakarta.persistence.Id;
import jakarta.persistence.Table;
import java.time.Instant;
import java.util.UUID;

@Entity
@Table(name = "ops_incident_events", schema = "aiops")
public class IncidentEventEntity {

    @Id
    private UUID id;

    @Column(name = "incident_id", nullable = false)
    private UUID incidentId;

    @Column(name = "correlation_id", nullable = false)
    private UUID correlationId;

    @Enumerated(EnumType.STRING)
    @Column(name = "event_type", nullable = false, length = 32)
    private IncidentEventKind eventType;

    @Column(nullable = false, length = 1000)
    private String summary;

    @Column(name = "occurred_at", nullable = false)
    private Instant occurredAt;

    protected IncidentEventEntity() {
    }

    static IncidentEventEntity create(
            UUID incidentId, UUID correlationId, IncidentEventKind kind, String summary, Instant occurredAt) {
        var event = new IncidentEventEntity();
        event.id = UUID.randomUUID();
        event.incidentId = incidentId;
        event.correlationId = correlationId;
        event.eventType = kind;
        event.summary = summary;
        event.occurredAt = occurredAt;
        return event;
    }

    IncidentTimelineEntry toTimelineEntry() {
        return new IncidentTimelineEntry(occurredAt, eventType, summary);
    }

    UUID getId() { return id; }
    UUID getIncidentId() { return incidentId; }
    UUID getCorrelationId() { return correlationId; }
    IncidentEventKind getEventType() { return eventType; }
    String getSummary() { return summary; }
    Instant getOccurredAt() { return occurredAt; }
}
