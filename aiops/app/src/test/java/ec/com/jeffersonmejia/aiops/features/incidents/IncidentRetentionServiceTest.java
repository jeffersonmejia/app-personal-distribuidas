package ec.com.jeffersonmejia.aiops.features.incidents.infrastructure.persistence;

import static org.mockito.Mockito.inOrder;
import static org.mockito.Mockito.mock;

import java.time.Instant;
import java.time.temporal.ChronoUnit;
import org.junit.jupiter.api.Test;
import org.mockito.InOrder;

class IncidentRetentionServiceTest {

    @Test
    void purgesExpiredMarkersBeforeEventsAndOnlyThenTerminalIncidents() {
        var reads = mock(NotificationReadJpaRepository.class);
        var events = mock(IncidentEventJpaRepository.class);
        var incidents = mock(IncidentJpaRepository.class);
        var service = new IncidentRetentionService(reads, events, incidents);

        Instant started = Instant.now();
        service.purgeExpiredOperationalHistory();
        Instant finished = Instant.now();

        InOrder order = inOrder(reads, events, incidents);
        org.mockito.ArgumentCaptor<Instant> cutoff = org.mockito.ArgumentCaptor.forClass(Instant.class);
        order.verify(reads).deleteReadMarkersForExpiredEvents(cutoff.capture());
        order.verify(events).deleteEventsBefore(cutoff.capture());
        order.verify(incidents).deleteTerminalIncidentsBefore(cutoff.capture());
        var cutoffValues = cutoff.getAllValues();
        org.junit.jupiter.api.Assertions.assertEquals(3, cutoffValues.size());
        org.junit.jupiter.api.Assertions.assertFalse(cutoffValues.getFirst().isBefore(started.minus(90, ChronoUnit.DAYS)));
        org.junit.jupiter.api.Assertions.assertFalse(cutoffValues.getFirst().isAfter(finished.minus(90, ChronoUnit.DAYS)));
        org.junit.jupiter.api.Assertions.assertEquals(cutoffValues.getFirst(), cutoffValues.get(1));
        org.junit.jupiter.api.Assertions.assertEquals(cutoffValues.getFirst(), cutoffValues.get(2));
    }
}
