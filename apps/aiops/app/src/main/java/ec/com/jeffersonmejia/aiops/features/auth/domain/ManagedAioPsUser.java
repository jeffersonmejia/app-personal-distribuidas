package ec.com.jeffersonmejia.aiops.features.auth.domain;

import java.time.Instant;
import java.util.UUID;

public record ManagedAioPsUser(UUID id, String username, AioPsRole role, boolean active, Instant createdAt) {
}
