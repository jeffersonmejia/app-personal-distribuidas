package ec.com.jeffersonmejia.aiops.features.incidents.infrastructure.persistence;

import java.util.Collection;
import java.util.List;
import java.util.UUID;
import org.springframework.data.jpa.repository.JpaRepository;
import org.springframework.data.jpa.repository.Query;
import org.springframework.data.jpa.repository.Modifying;
import org.springframework.data.repository.query.Param;
import org.springframework.transaction.annotation.Transactional;

interface NotificationReadJpaRepository extends JpaRepository<NotificationReadEntity, NotificationReadId> {

    @Modifying
    @Transactional
    @Query(value = "DELETE FROM aiops.ops_notification_reads r WHERE r.event_id IN "
            + "(SELECT e.id FROM aiops.ops_incident_events e WHERE e.occurred_at < :cutoff)", nativeQuery = true)
    int deleteReadMarkersForExpiredEvents(@Param("cutoff") java.time.Instant cutoff);

    @Query(value = "SELECT event_id FROM aiops.ops_notification_reads "
            + "WHERE user_id = :userId AND event_id IN (:eventIds)", nativeQuery = true)
    List<UUID> findReadEventIds(@Param("userId") UUID userId, @Param("eventIds") Collection<UUID> eventIds);
}
