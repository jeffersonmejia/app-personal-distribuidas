package ec.com.jeffersonmejia.aiops.features.observability.domain;

import java.time.Instant;

public record ServiceNode(
        String id,
        String name,
        String kind,
        ObservationState state,
        Instant observedAt,
        Double requestsPerSecond,
        Double httpP95Milliseconds,
        Double http5xxRate,
        Double processCpuUsageRatio,
        Double jvmHeapUsageRatio) {
}
