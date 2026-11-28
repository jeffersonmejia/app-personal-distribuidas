package ec.com.jeffersonmejia.aiops.features.auth.domain;

import java.util.UUID;

public record AuthenticatedUser(UUID id, String username, AioPsRole role) {
}
