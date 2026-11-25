package ec.com.jeffersonmejia.aiops.features.incidents.application.ports;

import ec.com.jeffersonmejia.aiops.features.incidents.domain.IncidentStatusEvent;

public interface IncidentEventPublisher {
    void publish(IncidentStatusEvent event);
}
