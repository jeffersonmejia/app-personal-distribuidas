package lab.features.identity.domain;

import java.util.UUID;

public record LabIdentity(UUID id, String username, LabRole role) {
}
