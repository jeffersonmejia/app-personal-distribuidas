package ec.com.jeffersonmejia.aiops.features.observability;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertNotNull;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.ArgumentMatchers.anyString;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.when;

import ec.com.jeffersonmejia.aiops.features.incidents.application.ports.IncidentMetrics;
import ec.com.jeffersonmejia.aiops.features.incidents.application.services.IncidentMonitor;
import ec.com.jeffersonmejia.aiops.features.observability.application.services.TelemetryCollector;
import ec.com.jeffersonmejia.aiops.features.observability.domain.ObservationState;
import ec.com.jeffersonmejia.aiops.features.observability.infrastructure.adapters.PrometheusQueryAdapter;
import ec.com.jeffersonmejia.aiops.features.observability.infrastructure.adapters.PrometheusQueryAdapter.RangeMode;
import ec.com.jeffersonmejia.aiops.features.observability.infrastructure.adapters.PrometheusQueryAdapter.Sample;
import java.time.Duration;
import java.time.Instant;
import java.util.List;
import java.util.Map;
import org.junit.jupiter.api.Test;
import org.mockito.ArgumentCaptor;

class TelemetryCollectorTest {

    @Test
    void exposesAllLatencyPercentilesAndTreatsMissingFiveXSeriesAsZeroWithTraffic() {
        var prometheus = mock(PrometheusQueryAdapter.class);
        var incidentMetrics = mock(IncidentMetrics.class);
        var incidentMonitor = mock(IncidentMonitor.class);
        Instant now = Instant.now();
        when(prometheus.queryVector(anyString(), anyString())).thenAnswer(invocation -> {
            String expression = invocation.getArgument(0);
            if (expression.startsWith("up{")) {
                return Map.of("aiops-app", new Sample(now, 1.0));
            }
            if (expression.contains("status=~\"5..\"")) {
                return Map.of();
            }
            if (expression.startsWith("sum by (application) (rate(http_server_requests_seconds_count")) {
                return Map.of("aiops-app", new Sample(now, 10.0));
            }
            if (expression.contains("histogram_quantile(0.50")) {
                return Map.of("aiops-app", new Sample(now, 0.05));
            }
            if (expression.contains("histogram_quantile(0.95")) {
                return Map.of("aiops-app", new Sample(now, 0.10));
            }
            if (expression.contains("histogram_quantile(0.99")) {
                return Map.of("aiops-app", new Sample(now, 0.20));
            }
            if (expression.startsWith("process_cpu_usage")) {
                return Map.of("aiops-app", new Sample(now, 0.25));
            }
            if (expression.startsWith("sum by (application) (jvm_memory_used_bytes")) {
                return Map.of("aiops-app", new Sample(now, 50));
            }
            if (expression.startsWith("sum by (application) (jvm_memory_max_bytes")) {
                return Map.of("aiops-app", new Sample(now, 100));
            }
            return Map.of();
        });
        when(prometheus.queryRange(anyString(), any(Duration.class), any(Duration.class), any(RangeMode.class)))
                .thenReturn(List.of());
        when(incidentMetrics.countActive()).thenReturn(0L);
        when(incidentMetrics.countResolvedAfter(any())).thenReturn(0L);

        var collector = new TelemetryCollector(prometheus, incidentMetrics, incidentMonitor);
        collector.refresh();

        var overview = collector.overview();
        assertEquals(ObservationState.DEGRADED, overview.collectionStatus());
        assertEquals(10.0, overview.requestsPerSecond());
        assertEquals(0.0, overview.http5xxRate());
        assertEquals(50.0, overview.httpP50Milliseconds());
        assertEquals(100.0, overview.httpP95Milliseconds());
        assertEquals(200.0, overview.httpP99Milliseconds());
        assertNotNull(collector.topology().nodes().stream()
                .filter(node -> node.id().equals("aiops-app")).findFirst().orElseThrow().observedAt());

        ArgumentCaptor<String> expression = ArgumentCaptor.forClass(String.class);
        org.mockito.Mockito.verify(prometheus, org.mockito.Mockito.atLeastOnce())
                .queryRange(expression.capture(), any(Duration.class), any(Duration.class), any(RangeMode.class));
        org.junit.jupiter.api.Assertions.assertTrue(expression.getAllValues().stream()
                .anyMatch(query -> query.contains("or vector(0)")));
    }
}
