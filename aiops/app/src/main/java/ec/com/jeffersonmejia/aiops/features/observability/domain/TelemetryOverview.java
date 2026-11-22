package ec.com.jeffersonmejia.aiops.features.observability.domain;

import java.time.Instant;
import java.util.List;

public record TelemetryOverview(
        ObservationState collectionStatus,
        Instant observedAt,
        Long metricsAgeSeconds,
        Double requestsPerSecond,
        Double http5xxRate,
        Double httpP95Milliseconds,
        Double processCpuUsageRatio,
        Double jvmHeapUsageRatio,
        Integer activeIncidentCount,
        Integer resolvedIncidentCount24h,
        Integer recoveryCount24h,
        String recoveryDataStatus,
        List<MetricPoint> requestHistory,
        List<MetricPoint> errorHistory,
        List<MetricPoint> latencyHistory) {
}
