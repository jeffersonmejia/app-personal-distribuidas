package ec.com.jeffersonmejia.aiops.features.incidents.infrastructure.persistence;

import ec.com.jeffersonmejia.aiops.features.incidents.domain.IncidentStatus;
import java.util.Collection;
import java.util.Optional;
import java.util.UUID;
import java.time.Instant;
import org.springframework.data.domain.Page;
import org.springframework.data.domain.Pageable;
import org.springframework.data.jpa.repository.JpaRepository;
import org.springframework.data.jpa.repository.Modifying;
import org.springframework.data.jpa.repository.Query;
import org.springframework.data.repository.query.Param;
import org.springframework.transaction.annotation.Transactional;

public interface IncidentJpaRepository extends JpaRepository<IncidentEntity, UUID> {
    Optional<IncidentEntity> findFirstByFingerprintAndStatusNotIn(
            String fingerprint, Collection<IncidentStatus> terminalStatuses);

    Page<IncidentEntity> findAllByOrderByLastObservedAtDesc(Pageable pageable);

    Page<IncidentEntity> findAllByStatusOrderByLastObservedAtDesc(IncidentStatus status, Pageable pageable);

    long countByStatusNotIn(Collection<IncidentStatus> terminalStatuses);

    long countByStatusAndLastObservedAtAfter(IncidentStatus status, Instant after);

    @Modifying
    @Transactional
    @Query(value = "DELETE FROM aiops.ops_incidents WHERE status IN ('RESUELTO', 'FALLIDO') "
            + "AND last_observed_at < :cutoff", nativeQuery = true)
    int deleteTerminalIncidentsBefore(@Param("cutoff") Instant cutoff);
}
