package ec.com.jeffersonmejia.aiops.features.intelligence.domain;

import java.time.Instant;

public record PredictionResponse(
        Status status,
        int horizonSeconds,
        Double probability,
        boolean eligibleForDecision,
        Instant observedAt) {

    public enum Status { AVAILABLE, UNKNOWN, DEGRADED }
}
