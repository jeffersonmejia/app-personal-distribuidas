package ec.com.jeffersonmejia.aiops.features.incidents.application.ports;

import ec.com.jeffersonmejia.aiops.features.incidents.domain.IncidentDetail;
import ec.com.jeffersonmejia.aiops.features.incidents.domain.IncidentPage;
import ec.com.jeffersonmejia.aiops.features.incidents.domain.IncidentStatus;
import java.util.Optional;
import java.util.UUID;

public interface IncidentReader {
    IncidentPage find(int page, int size, IncidentStatus status);

    Optional<IncidentDetail> findById(UUID id);
}
