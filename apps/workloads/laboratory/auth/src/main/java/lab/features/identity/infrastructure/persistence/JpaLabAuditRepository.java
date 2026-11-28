package lab.features.identity.infrastructure.persistence;

import lab.features.identity.application.ports.LabAuditRepository;

import io.quarkus.arc.DefaultBean;
import jakarta.enterprise.context.ApplicationScoped;
import jakarta.inject.Inject;
import jakarta.persistence.EntityManager;
import java.time.Instant;
import java.util.UUID;

@ApplicationScoped
@DefaultBean
public class JpaLabAuditRepository implements LabAuditRepository {
    @Inject EntityManager entityManager;

    @Override
    public void audit(String eventType, UUID actorId, UUID subjectId, UUID correlationId, Instant occurredAt) {
        entityManager.persist(LabAuditEventEntity.userEvent(eventType, actorId, subjectId, correlationId, occurredAt));
    }
}
