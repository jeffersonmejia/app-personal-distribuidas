package ec.com.jeffersonmejia.aiops.features.auth.infrastructure.persistence;

import java.time.Instant;
import java.util.UUID;
import org.springframework.data.jpa.repository.JpaRepository;
import org.springframework.data.jpa.repository.Modifying;
import org.springframework.data.jpa.repository.Query;
import org.springframework.data.repository.query.Param;
import org.springframework.transaction.annotation.Transactional;

interface AuditEventJpaRepository extends JpaRepository<AuditEventEntity, UUID> {

    @Modifying
    @Transactional
    @Query(value = "DELETE FROM aiops.audit_events WHERE occurred_at < :cutoff", nativeQuery = true)
    int deleteEventsBefore(@Param("cutoff") Instant cutoff);
}
