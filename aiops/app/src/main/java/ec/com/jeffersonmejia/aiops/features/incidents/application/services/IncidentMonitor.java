package ec.com.jeffersonmejia.aiops.features.incidents.application.services;

import ec.com.jeffersonmejia.aiops.features.incidents.application.ports.IncidentEventPublisher;
import ec.com.jeffersonmejia.aiops.features.incidents.application.ports.IncidentObservationStore;
import ec.com.jeffersonmejia.aiops.features.incidents.domain.IncidentObservation;
import ec.com.jeffersonmejia.aiops.features.observability.domain.ObservationState;
import ec.com.jeffersonmejia.aiops.features.observability.domain.ServiceNode;
import java.util.List;
import org.slf4j.LoggerFactory;
import org.springframework.stereotype.Service;

@Service
public class IncidentMonitor {

    private static final org.slf4j.Logger LOGGER = LoggerFactory.getLogger(IncidentMonitor.class);
    private final IncidentObservationStore store;
    private final IncidentEventPublisher publisher;

    public IncidentMonitor(IncidentObservationStore store, IncidentEventPublisher publisher) {
        this.store = store;
        this.publisher = publisher;
    }

    public void accept(List<ServiceNode> nodes) {
        for (ServiceNode node : nodes) {
            if ("DATABASE".equals(node.kind()) || node.observedAt() == null) {
                continue;
            }
            try {
                switch (node.state()) {
                    case DOWN, DEGRADED -> store.observe(new IncidentObservation(
                            node.id(), node.name(), node.state(), node.requestsPerSecond(),
                            node.httpP95Milliseconds(), node.http5xxRate(), node.observedAt()))
                            .ifPresent(this::publish);
                    case UP -> store.resolve(node.id(), node.observedAt()).ifPresent(this::publish);
                    case UNKNOWN -> { }
                }
            } catch (RuntimeException exception) {
                LOGGER.warn("Could not persist observation for service {}; telemetry remains available.", node.id());
            }
        }
    }

    private void publish(ec.com.jeffersonmejia.aiops.features.incidents.domain.IncidentStatusEvent event) {
        try {
            publisher.publish(event);
        } catch (RuntimeException exception) {
            LOGGER.warn("Could not publish incident event {}.", event.incidentId());
        }
    }
}
