package ec.com.jeffersonmejia.aiops.features.incidents.infrastructure.persistence;

import java.util.List;
import java.util.UUID;
import org.springframework.data.domain.Page;
import org.springframework.data.domain.Pageable;
import org.springframework.data.jpa.repository.Modifying;
import org.springframework.data.jpa.repository.JpaRepository;
import org.springframework.data.jpa.repository.Query;
import org.springframework.transaction.annotation.Transactional;
import org.springframework.data.repository.query.Param;

public interface IncidentEventJpaRepository extends JpaRepository<IncidentEventEntity, UUID> {
    List<IncidentEventEntity> findAllByIncidentIdOrderByOccurredAt(UUID incidentId);

    Page<IncidentEventEntity> findAllByOrderByOccurredAtDesc(Pageable pageable);

    @Modifying
    @Transactional
    @Query(value = "DELETE FROM aiops.ops_incident_events WHERE occurred_at < :cutoff", nativeQuery = true)
    int deleteEventsBefore(@Param("cutoff") java.time.Instant cutoff);

    @Query(value = "SELECT COUNT(*) FROM aiops.ops_incident_events e "
            + "LEFT JOIN aiops.ops_notification_reads r ON r.event_id = e.id AND r.user_id = :userId "
            + "WHERE r.event_id IS NULL", nativeQuery = true)
    long countUnreadForUser(@Param("userId") UUID userId);

    @Modifying
    @Query(value = "INSERT INTO aiops.ops_notification_reads (event_id, user_id, read_at) "
            + "VALUES (:eventId, :userId, CURRENT_TIMESTAMP) ON CONFLICT (event_id, user_id) DO NOTHING",
            nativeQuery = true)
    int markReadForUser(@Param("eventId") UUID eventId, @Param("userId") UUID userId);
}
