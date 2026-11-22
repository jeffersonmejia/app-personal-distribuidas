package ec.com.jeffersonmejia.aiops.features.incidents.infrastructure.persistence;

import ec.com.jeffersonmejia.aiops.features.incidents.application.ports.NotificationReader;
import ec.com.jeffersonmejia.aiops.features.incidents.domain.IncidentNotification;
import ec.com.jeffersonmejia.aiops.features.incidents.domain.IncidentNotificationPage;
import java.time.Instant;
import java.util.Map;
import java.util.Set;
import java.util.UUID;
import java.util.function.Function;
import java.util.stream.Collectors;
import org.springframework.data.domain.PageRequest;
import org.springframework.stereotype.Component;
import org.springframework.transaction.annotation.Transactional;

@Component
class JpaNotificationReader implements NotificationReader {

    private final IncidentEventJpaRepository events;
    private final IncidentJpaRepository incidents;
    private final NotificationReadJpaRepository reads;

    JpaNotificationReader(
            IncidentEventJpaRepository events,
            IncidentJpaRepository incidents,
            NotificationReadJpaRepository reads) {
        this.events = events;
        this.incidents = incidents;
        this.reads = reads;
    }

    @Override
    @Transactional(readOnly = true)
    public IncidentNotificationPage findForUser(UUID userId, int page, int size) {
        var result = events.findAllByOrderByOccurredAtDesc(PageRequest.of(page, size));
        var incidentIds = result.getContent().stream()
                .map(IncidentEventEntity::getIncidentId).distinct().toList();
        Map<UUID, IncidentEntity> incidentById = incidents.findAllById(incidentIds).stream()
                .collect(Collectors.toMap(IncidentEntity::getId, Function.identity()));
        var eventIds = result.getContent().stream().map(IncidentEventEntity::getId).toList();
        Set<UUID> readIds = eventIds.isEmpty() ? Set.of()
                : Set.copyOf(reads.findReadEventIds(userId, eventIds));
        var items = result.getContent().stream()
                .filter(event -> incidentById.containsKey(event.getIncidentId()))
                .map(event -> {
                    var incident = incidentById.get(event.getIncidentId());
                    return new IncidentNotification(event.getId(), incident.getId(), incident.getSeverity(),
                            event.getSummary(), event.getOccurredAt(), readIds.contains(event.getId()),
                            incident.getStatus());
                }).toList();
        return new IncidentNotificationPage(items, result.getNumber(), result.getSize(),
                result.getTotalElements(), result.getTotalPages(), events.countUnreadForUser(userId));
    }

    @Override
    @Transactional
    public boolean markRead(UUID userId, UUID notificationId) {
        if (events.findByIdForUpdate(notificationId).isEmpty()) {
            return false;
        }
        var readId = new NotificationReadId(notificationId, userId);
        if (!reads.existsById(readId)) {
            reads.save(new NotificationReadEntity(readId, Instant.now()));
        }
        return true;
    }
}
