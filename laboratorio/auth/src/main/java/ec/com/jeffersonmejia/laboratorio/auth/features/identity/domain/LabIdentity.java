package ec.com.jeffersonmejia.laboratorio.auth.features.identity.domain;

import java.util.UUID;

public record LabIdentity(UUID id, String username, LabRole role) {
}
