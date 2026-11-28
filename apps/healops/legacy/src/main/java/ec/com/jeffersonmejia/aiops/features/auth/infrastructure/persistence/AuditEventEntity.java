package ec.com.jeffersonmejia.aiops.features.auth.infrastructure.persistence;

import jakarta.persistence.Column;
import jakarta.persistence.Entity;
import jakarta.persistence.Id;
import jakarta.persistence.Table;
import java.time.Instant;
import java.util.UUID;

@Entity
@Table(name = "audit_events")
public class AuditEventEntity {

    @Id
    private UUID id;

    @Column(name = "event_type", nullable = false, length = 64)
    private String eventType;

    @Column(name = "actor_type", nullable = false, length = 32)
    private String actorType;

    @Column(name = "actor_id")
    private UUID actorId;

    @Column(name = "subject_id", nullable = false)
    private UUID subjectId;

    @Column(name = "correlation_id", nullable = false)
    private UUID correlationId;

    @Column(name = "occurred_at", nullable = false)
    private Instant occurredAt;

    protected AuditEventEntity() {
    }

    AuditEventEntity(UUID administratorId, UUID correlationId, Instant occurredAt) {
        id = UUID.randomUUID();
        eventType = "AIOPS_ADMIN_BOOTSTRAPPED";
        actorType = "SYSTEM_BOOTSTRAP";
        actorId = null;
        subjectId = administratorId;
        this.correlationId = correlationId;
        this.occurredAt = occurredAt;
    }

    static AuditEventEntity forUserEvent(
            String eventType, UUID actorId, UUID subjectId, UUID correlationId, Instant occurredAt) {
        var event = new AuditEventEntity();
        event.id = UUID.randomUUID();
        event.eventType = eventType;
        event.actorType = "USER";
        event.actorId = actorId;
        event.subjectId = subjectId;
        event.correlationId = correlationId;
        event.occurredAt = occurredAt;
        return event;
    }
}
