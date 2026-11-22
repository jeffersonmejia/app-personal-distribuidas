package ec.com.jeffersonmejia.aiops.features.incidents;

import static org.mockito.Mockito.never;
import static org.mockito.Mockito.verify;
import static org.mockito.Mockito.when;

import ec.com.jeffersonmejia.aiops.features.incidents.application.ports.IncidentEventPublisher;
import ec.com.jeffersonmejia.aiops.features.incidents.application.ports.IncidentObservationStore;
import ec.com.jeffersonmejia.aiops.features.incidents.application.services.IncidentMonitor;
import ec.com.jeffersonmejia.aiops.features.observability.domain.ObservationState;
import ec.com.jeffersonmejia.aiops.features.observability.domain.ServiceNode;
import java.time.Instant;
import java.util.List;
import java.util.Optional;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.extension.ExtendWith;
import org.mockito.Mock;
import org.mockito.junit.jupiter.MockitoExtension;

@ExtendWith(MockitoExtension.class)
class IncidentMonitorTest {

    @Mock IncidentObservationStore store;
    @Mock IncidentEventPublisher publisher;

    @Test
    void unknownOrMissingObservationsNeverResolveIncidents() {
        var monitor = new IncidentMonitor(store, publisher);

        monitor.accept(List.of(
                node("missing-time", ObservationState.UP, null),
                node("unknown", ObservationState.UNKNOWN, Instant.parse("2026-11-22T16:00:00Z")),
                node("database", ObservationState.DOWN, Instant.parse("2026-11-22T16:00:00Z"), "DATABASE")));

        verify(store, never()).resolve(org.mockito.ArgumentMatchers.anyString(), org.mockito.ArgumentMatchers.any());
        verify(store, never()).observe(org.mockito.ArgumentMatchers.any());
        verify(publisher, never()).publish(org.mockito.ArgumentMatchers.any());
    }

    @Test
    void downAndDegradedServicesAreRecordedWithObservedMeasurements() {
        var observedAt = Instant.parse("2026-11-22T16:00:00Z");
        var monitor = new IncidentMonitor(store, publisher);
        when(store.observe(org.mockito.ArgumentMatchers.any())).thenReturn(Optional.empty());

        monitor.accept(List.of(
                node("orders", ObservationState.DOWN, observedAt),
                node("products", ObservationState.DEGRADED, observedAt)));

        verify(store).observe(org.mockito.ArgumentMatchers.argThat(observation ->
                observation.serviceId().equals("orders") && observation.state() == ObservationState.DOWN));
        verify(store).observe(org.mockito.ArgumentMatchers.argThat(observation ->
                observation.serviceId().equals("products") && observation.state() == ObservationState.DEGRADED));
        verify(store, never()).resolve(org.mockito.ArgumentMatchers.anyString(), org.mockito.ArgumentMatchers.any());
    }

    private static ServiceNode node(String id, ObservationState state, Instant observedAt) {
        return node(id, state, observedAt, "SERVICE");
    }

    private static ServiceNode node(String id, ObservationState state, Instant observedAt, String kind) {
        return new ServiceNode(id, id, kind, state, observedAt,
                null, null, null, null, null, null, null, null);
    }
}
