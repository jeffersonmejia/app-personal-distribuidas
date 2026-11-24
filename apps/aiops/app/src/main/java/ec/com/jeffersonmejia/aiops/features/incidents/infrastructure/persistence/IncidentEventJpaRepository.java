package ec.com.jeffersonmejia.aiops.features.incidents.infrastructure.persistence;

import java.util.List;
import java.util.Optional;
import java.util.UUID;
import jakarta.persistence.LockModeType;
import org.springframework.data.domain.Page;
import org.springframework.data.domain.Pageable;
import org.springframework.data.jpa.repository.Lock;
import org.springframework.data.jpa.repository.Modifying;
import org.springframework.data.jpa.repository.JpaRepository;
import org.springframework.data.jpa.repository.Query;
import org.springframework.transaction.annotation.Transactional;
import org.springframework.data.repository.query.Param;

public interface IncidentEventJpaRepository extends JpaRepository<IncidentEventEntity, UUID> {
    List<IncidentEventEntity> findAllByIncidentIdOrderByOccurredAt(UUID incidentId);

    Page<IncidentEventEntity> findAllByOrderByOccurredAtDesc(Pageable pageable);

    @Lock(LockModeType.PESSIMISTIC_WRITE)
    @Query("SELECT event FROM IncidentEventEntity event WHERE event.id = :eventId")
    Optional<IncidentEventEntity> findByIdForUpdate(@Param("eventId") UUID eventId);

    @Modifying
    @Transactional
    @Query(value = "DELETE FROM aiops.ops_incident_events WHERE occurred_at < :cutoff", nativeQuery = true)
    int deleteEventsBefore(@Param("cutoff") java.time.Instant cutoff);

    @Query("SELECT COUNT(event) FROM IncidentEventEntity event "
            + "LEFT JOIN NotificationReadEntity read ON read.id.eventId = event.id "
            + "AND read.id.userId = :userId WHERE read.id.eventId IS NULL")
    long countUnreadForUser(@Param("userId") UUID userId);

}
