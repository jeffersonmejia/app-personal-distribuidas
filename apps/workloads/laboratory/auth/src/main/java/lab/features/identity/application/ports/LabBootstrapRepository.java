package lab.features.identity.application.ports;

import java.time.Instant;
import java.util.UUID;

/** Persistence contract for the one-time administrator bootstrap. */
public interface LabBootstrapRepository {
    /** Locks the single bootstrap guard until the current transaction ends; fail closed if it is missing. */
    void lockBootstrapGuard();

    /** Returns true when bootstrap has been consumed or its required guard is missing. */
    boolean bootstrapConsumed();

    /** Atomically consumes the locked guard and appends its system bootstrap audit event. */
    void consumeBootstrap(UUID administratorId, UUID correlationId, Instant occurredAt);
}
