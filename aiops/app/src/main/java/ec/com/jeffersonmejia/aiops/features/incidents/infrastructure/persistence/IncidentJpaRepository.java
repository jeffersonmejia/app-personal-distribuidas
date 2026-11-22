package ec.com.jeffersonmejia.aiops.features.incidents.infrastructure.persistence;

import ec.com.jeffersonmejia.aiops.features.incidents.domain.IncidentStatus;
import java.util.Collection;
import java.util.Optional;
import java.util.UUID;
import java.time.Instant;
import org.springframework.data.domain.Page;
import org.springframework.data.domain.Pageable;
import org.springframework.data.jpa.repository.JpaRepository;

public interface IncidentJpaRepository extends JpaRepository<IncidentEntity, UUID> {
    Optional<IncidentEntity> findFirstByFingerprintAndStatusNotIn(
            String fingerprint, Collection<IncidentStatus> terminalStatuses);

    Page<IncidentEntity> findAllByOrderByLastObservedAtDesc(Pageable pageable);

    Page<IncidentEntity> findAllByStatusOrderByLastObservedAtDesc(IncidentStatus status, Pageable pageable);

    long countByStatusNotIn(Collection<IncidentStatus> terminalStatuses);

    long countByStatusAndLastObservedAtAfter(IncidentStatus status, Instant after);
}
