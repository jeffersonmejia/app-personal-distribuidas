package ec.com.jeffersonmejia.aiops.features.incidents.application.ports;

import ec.com.jeffersonmejia.aiops.features.incidents.domain.IncidentObservation;
import ec.com.jeffersonmejia.aiops.features.incidents.domain.IncidentStatusEvent;
import java.time.Instant;
import java.util.Optional;

public interface IncidentObservationStore {
    Optional<IncidentStatusEvent> observe(IncidentObservation observation);

    Optional<IncidentStatusEvent> resolve(String serviceId, Instant observedAt);
}
