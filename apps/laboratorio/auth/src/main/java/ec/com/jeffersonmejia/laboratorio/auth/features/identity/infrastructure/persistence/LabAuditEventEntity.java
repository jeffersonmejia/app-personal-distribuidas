package ec.com.jeffersonmejia.laboratorio.auth.features.identity.infrastructure.persistence;

import jakarta.persistence.Column;
import jakarta.persistence.Entity;
import jakarta.persistence.Id;
import jakarta.persistence.Table;
import java.time.Instant;
import java.util.UUID;

@Entity
@Table(name = "audit_events")
public class LabAuditEventEntity {
    @Id private UUID id;
    @Column(name = "event_type", nullable = false, length = 64) private String eventType;
    @Column(name = "actor_type", nullable = false, length = 32) private String actorType;
    @Column(name = "actor_id") private UUID actorId;
    @Column(name = "subject_id", nullable = false) private UUID subjectId;
    @Column(name = "correlation_id", nullable = false) private UUID correlationId;
    @Column(name = "occurred_at", nullable = false) private Instant occurredAt;
    protected LabAuditEventEntity() { }

    static LabAuditEventEntity systemBootstrap(UUID subjectId, UUID correlationId, Instant occurredAt) {
        return create("LAB_ADMIN_BOOTSTRAPPED", "SYSTEM_BOOTSTRAP", null, subjectId, correlationId, occurredAt);
    }

    static LabAuditEventEntity userEvent(String eventType, UUID actorId, UUID subjectId,
            UUID correlationId, Instant occurredAt) {
        return create(eventType, "USER", actorId, subjectId, correlationId, occurredAt);
    }

    private static LabAuditEventEntity create(String eventType, String actorType, UUID actorId,
            UUID subjectId, UUID correlationId, Instant occurredAt) {
        var event = new LabAuditEventEntity();
        event.id = UUID.randomUUID();
        event.eventType = eventType;
        event.actorType = actorType;
        event.actorId = actorId;
        event.subjectId = subjectId;
        event.correlationId = correlationId;
        event.occurredAt = occurredAt;
        return event;
    }
}
