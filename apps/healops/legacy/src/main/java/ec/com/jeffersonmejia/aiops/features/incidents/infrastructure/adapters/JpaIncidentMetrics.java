package ec.com.jeffersonmejia.aiops.features.incidents.infrastructure.adapters;

import ec.com.jeffersonmejia.aiops.features.incidents.application.ports.IncidentMetrics;
import ec.com.jeffersonmejia.aiops.features.incidents.domain.IncidentStatus;
import ec.com.jeffersonmejia.aiops.features.incidents.infrastructure.persistence.IncidentJpaRepository;
import java.time.Instant;
import java.util.EnumSet;
import org.springframework.stereotype.Component;

@Component
public class JpaIncidentMetrics implements IncidentMetrics {

    private static final EnumSet<IncidentStatus> TERMINAL =
            EnumSet.of(IncidentStatus.RESUELTO, IncidentStatus.FALLIDO);

    private final IncidentJpaRepository incidents;

    public JpaIncidentMetrics(IncidentJpaRepository incidents) {
        this.incidents = incidents;
    }

    @Override
    public long countActive() {
        return incidents.countByStatusNotIn(TERMINAL);
    }

    @Override
    public long countResolvedAfter(Instant instant) {
        return incidents.countByStatusAndLastObservedAtAfter(IncidentStatus.RESUELTO, instant);
    }
}
