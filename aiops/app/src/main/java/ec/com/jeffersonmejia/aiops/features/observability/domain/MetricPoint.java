package ec.com.jeffersonmejia.aiops.features.observability.domain;

import java.time.Instant;

public record MetricPoint(Instant timestamp, double value) {
}
