package ec.com.jeffersonmejia.laboratorio.auth.features.identity.domain;

import java.time.Instant;
import java.util.UUID;

public record LabUser(UUID id, String username, String passwordHash, LabRole role, boolean active, Instant createdAt) {
}
