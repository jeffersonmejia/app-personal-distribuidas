package ec.com.jeffersonmejia.aiops.features.incidents.infrastructure.persistence;

import ec.com.jeffersonmejia.aiops.features.incidents.application.ports.IncidentReader;
import ec.com.jeffersonmejia.aiops.features.incidents.domain.IncidentDetail;
import ec.com.jeffersonmejia.aiops.features.incidents.domain.IncidentPage;
import ec.com.jeffersonmejia.aiops.features.incidents.domain.IncidentStatus;
import java.util.List;
import java.util.Optional;
import java.util.UUID;
import org.springframework.data.domain.PageRequest;
import org.springframework.stereotype.Component;
import org.springframework.transaction.annotation.Transactional;

@Component
class JpaIncidentReader implements IncidentReader {

    private final IncidentJpaRepository incidents;
    private final IncidentEventJpaRepository events;

    JpaIncidentReader(IncidentJpaRepository incidents, IncidentEventJpaRepository events) {
        this.incidents = incidents;
        this.events = events;
    }

    @Override
    @Transactional(readOnly = true)
    public IncidentPage find(int page, int size, IncidentStatus status) {
        var pageable = PageRequest.of(page, size);
        var result = status == null
                ? incidents.findAllByOrderByLastObservedAtDesc(pageable)
                : incidents.findAllByStatusOrderByLastObservedAtDesc(status, pageable);
        return new IncidentPage(
                result.getContent().stream().map(IncidentEntity::toSummary).toList(),
                result.getNumber(), result.getSize(), result.getTotalElements(), result.getTotalPages());
    }

    @Override
    @Transactional(readOnly = true)
    public Optional<IncidentDetail> findById(UUID id) {
        return incidents.findById(id).map(incident -> new IncidentDetail(
                incident.getId(), incident.getCorrelationId(), incident.getServiceId(), incident.getSeverity(),
                incident.getStatus(), incident.getTitle(), incident.getFirstObservedAt(), incident.getLastObservedAt(),
                incident.getProbableCause(), incident.getConfidence(), List.of(incident.getServiceId()),
                events.findAllByIncidentIdOrderByOccurredAt(id).stream()
                        .map(IncidentEventEntity::toTimelineEntry).toList()));
    }
}
