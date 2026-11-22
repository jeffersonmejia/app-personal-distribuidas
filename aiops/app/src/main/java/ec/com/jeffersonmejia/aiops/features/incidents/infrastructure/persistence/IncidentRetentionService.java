package ec.com.jeffersonmejia.aiops.features.incidents.infrastructure.persistence;

import java.time.Instant;
import java.time.temporal.ChronoUnit;
import org.springframework.scheduling.annotation.Scheduled;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;

@Service
public class IncidentRetentionService {

    private final NotificationReadJpaRepository notificationReads;
    private final IncidentEventJpaRepository events;
    private final IncidentJpaRepository incidents;

    public IncidentRetentionService(
            NotificationReadJpaRepository notificationReads,
            IncidentEventJpaRepository events,
            IncidentJpaRepository incidents) {
        this.notificationReads = notificationReads;
        this.events = events;
        this.incidents = incidents;
    }

    @Scheduled(cron = "${aiops.retention.cleanup-cron:0 15 2 * * *}", zone = "UTC")
    @Transactional
    public void purgeExpiredOperationalHistory() {
        Instant cutoff = Instant.now().minus(90, ChronoUnit.DAYS);
        notificationReads.deleteReadMarkersForExpiredEvents(cutoff);
        events.deleteEventsBefore(cutoff);
        incidents.deleteTerminalIncidentsBefore(cutoff);
    }
}
