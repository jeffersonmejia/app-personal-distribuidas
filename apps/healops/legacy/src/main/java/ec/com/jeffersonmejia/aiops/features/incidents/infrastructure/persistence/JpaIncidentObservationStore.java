package ec.com.jeffersonmejia.aiops.features.incidents.infrastructure.persistence;

import ec.com.jeffersonmejia.aiops.features.incidents.application.ports.IncidentObservationStore;
import ec.com.jeffersonmejia.aiops.features.incidents.domain.IncidentEventKind;
import ec.com.jeffersonmejia.aiops.features.incidents.domain.IncidentObservation;
import ec.com.jeffersonmejia.aiops.features.incidents.domain.IncidentSeverity;
import ec.com.jeffersonmejia.aiops.features.incidents.domain.IncidentStatus;
import ec.com.jeffersonmejia.aiops.features.incidents.domain.IncidentStatusEvent;
import ec.com.jeffersonmejia.aiops.features.observability.domain.ObservationState;
import java.time.Instant;
import java.util.List;
import java.util.Optional;
import java.util.UUID;
import org.springframework.stereotype.Component;
import org.springframework.transaction.annotation.Transactional;

@Component
class JpaIncidentObservationStore implements IncidentObservationStore {

    private static final List<IncidentStatus> TERMINAL =
            List.of(IncidentStatus.RESUELTO, IncidentStatus.FALLIDO);
    private final IncidentJpaRepository incidents;
    private final IncidentEventJpaRepository events;

    JpaIncidentObservationStore(IncidentJpaRepository incidents, IncidentEventJpaRepository events) {
        this.incidents = incidents;
        this.events = events;
    }

    @Override
    @Transactional
    public Optional<IncidentStatusEvent> observe(IncidentObservation observation) {
        if (observation.state() != ObservationState.DOWN && observation.state() != ObservationState.DEGRADED) {
            return Optional.empty();
        }
        Instant at = observation.observedAt();
        String fingerprint = fingerprint(observation.serviceId());
        var active = incidents.findFirstByFingerprintAndStatusNotIn(fingerprint, TERMINAL);
        IncidentSeverity severity = observation.state() == ObservationState.DOWN
                ? IncidentSeverity.CRITICAL : IncidentSeverity.WARNING;
        String title = observation.state() == ObservationState.DOWN
                ? observation.serviceName() + " no responde"
                : observation.serviceName() + " presenta degradación";
        String evidence = evidence(observation);
        if (active.isPresent()) {
            var incident = active.get();
            boolean changed = incident.getSeverity() != severity;
            incident.observe(severity, evidence, null, null, at);
            incidents.save(incident);
            if (!changed) {
                return Optional.empty();
            }
            var event = events.save(IncidentEventEntity.create(incident.getId(), incident.getCorrelationId(),
                    IncidentEventKind.STATE_CHANGE, "Severidad actualizada a " + severity + ": " + evidence, at));
            return Optional.of(statusEvent(incident.getId(), incident.getCorrelationId(), incident.getStatus(),
                    event.getOccurredAt()));
        }

        UUID correlationId = UUID.randomUUID();
        var incident = incidents.save(IncidentEntity.detected(fingerprint, correlationId, observation.serviceId(),
                severity, title, null, null, evidence, at));
        var event = events.save(IncidentEventEntity.create(incident.getId(), correlationId,
                IncidentEventKind.OBSERVATION, evidence, at));
        return Optional.of(statusEvent(incident.getId(), correlationId, incident.getStatus(), event.getOccurredAt()));
    }

    @Override
    @Transactional
    public Optional<IncidentStatusEvent> resolve(String serviceId, Instant observedAt) {
        var active = incidents.findFirstByFingerprintAndStatusNotIn(
                fingerprint(serviceId), TERMINAL);
        if (active.isEmpty()) {
            return Optional.empty();
        }
        var incident = active.get();
        incident.resolve(observedAt);
        incidents.save(incident);
        var event = events.save(IncidentEventEntity.create(incident.getId(), incident.getCorrelationId(),
                IncidentEventKind.STATE_CHANGE, "Servicio observado UP; incidente marcado RESUELTO.", observedAt));
        return Optional.of(statusEvent(incident.getId(), incident.getCorrelationId(),
                IncidentStatus.RESUELTO, event.getOccurredAt()));
    }

    private static IncidentStatusEvent statusEvent(UUID id, UUID correlationId, IncidentStatus status, Instant at) {
        return new IncidentStatusEvent("incident.status.v1", 1, id, correlationId, at,
                new IncidentStatusEvent.Payload(status));
    }

    private static String fingerprint(String serviceId) {
        return "service-health:" + serviceId;
    }

    private static String evidence(IncidentObservation observation) {
        return "Observed state=" + observation.state()
                + ", RPS=" + value(observation.requestsPerSecond())
                + ", HTTP p95 ms=" + value(observation.httpP95Milliseconds())
                + ", HTTP 5xx ratio=" + value(observation.http5xxRate()) + ".";
    }

    private static String value(Double value) {
        return value == null ? "UNKNOWN" : Double.toString(value);
    }
}
