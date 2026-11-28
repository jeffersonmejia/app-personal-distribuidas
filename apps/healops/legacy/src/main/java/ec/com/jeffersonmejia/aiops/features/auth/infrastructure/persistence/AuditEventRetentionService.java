package ec.com.jeffersonmejia.aiops.features.auth.infrastructure.persistence;

import java.time.Instant;
import java.time.temporal.ChronoUnit;
import org.springframework.scheduling.annotation.Scheduled;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;

@Service
public class AuditEventRetentionService {

    private final AuditEventJpaRepository events;

    public AuditEventRetentionService(AuditEventJpaRepository events) {
        this.events = events;
    }

    @Scheduled(cron = "${aiops.retention.audit-cleanup-cron:0 30 2 * * *}", zone = "UTC")
    @Transactional
    public void purgeExpiredAuditEvents() {
        events.deleteEventsBefore(Instant.now().minus(365, ChronoUnit.DAYS));
    }
}
