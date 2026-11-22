package ec.com.jeffersonmejia.aiops.features.auth.infrastructure.persistence;

import static org.junit.jupiter.api.Assertions.assertFalse;
import static org.junit.jupiter.api.Assertions.assertTrue;
import static org.mockito.Mockito.inOrder;
import static org.mockito.Mockito.mock;

import java.time.Instant;
import java.time.temporal.ChronoUnit;
import org.junit.jupiter.api.Test;
import org.mockito.ArgumentCaptor;

class AuditEventRetentionServiceTest {

    @Test
    void purgesOnlyEventsOutsideThe365DayRetentionWindow() {
        var repository = mock(AuditEventJpaRepository.class);
        var service = new AuditEventRetentionService(repository);
        Instant started = Instant.now();

        service.purgeExpiredAuditEvents();

        Instant finished = Instant.now();
        ArgumentCaptor<Instant> cutoff = ArgumentCaptor.forClass(Instant.class);
        inOrder(repository).verify(repository).deleteEventsBefore(cutoff.capture());
        assertFalse(cutoff.getValue().isBefore(started.minus(365, ChronoUnit.DAYS)));
        assertFalse(cutoff.getValue().isAfter(finished.minus(365, ChronoUnit.DAYS)));
    }
}
