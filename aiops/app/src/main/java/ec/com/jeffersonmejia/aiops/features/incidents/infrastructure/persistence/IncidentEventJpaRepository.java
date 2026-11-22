package ec.com.jeffersonmejia.aiops.features.incidents.infrastructure.persistence;

import java.util.List;
import java.util.UUID;
import org.springframework.data.jpa.repository.JpaRepository;

public interface IncidentEventJpaRepository extends JpaRepository<IncidentEventEntity, UUID> {
    List<IncidentEventEntity> findAllByIncidentIdOrderByOccurredAt(UUID incidentId);
}
