package lab.features.identity.application.ports;

import java.time.Instant;
import java.util.UUID;

/** Append-only audit persistence contract for user-triggered identity events. */
public interface LabAuditRepository {
    /** Appends an audit event in the caller's transaction without changing user state. */
    void audit(String eventType, UUID actorId, UUID subjectId, UUID correlationId, Instant occurredAt);
}
