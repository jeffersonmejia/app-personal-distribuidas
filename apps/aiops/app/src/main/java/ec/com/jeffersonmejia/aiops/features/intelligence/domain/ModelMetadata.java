package ec.com.jeffersonmejia.aiops.features.intelligence.domain;

public record ModelMetadata(
        String id,
        Task task,
        String version,
        ModelStatus status,
        boolean eligibleForDecision,
        String checksum) {

    public enum Task { DIAGNOSIS, PREDICTION }

    public enum ModelStatus { NOT_CONFIGURED, INVALID, DEVELOPMENT_ONLY, VALIDATED }
}
