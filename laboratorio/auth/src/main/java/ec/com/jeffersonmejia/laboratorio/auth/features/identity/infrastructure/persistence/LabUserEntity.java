package ec.com.jeffersonmejia.laboratorio.auth.features.identity.infrastructure.persistence;

import ec.com.jeffersonmejia.laboratorio.auth.features.identity.domain.LabRole;
import ec.com.jeffersonmejia.laboratorio.auth.features.identity.domain.LabUser;
import jakarta.persistence.Column;
import jakarta.persistence.Entity;
import jakarta.persistence.EnumType;
import jakarta.persistence.Enumerated;
import jakarta.persistence.Id;
import jakarta.persistence.Table;
import java.time.Instant;
import java.util.Locale;
import java.util.UUID;

@Entity
@Table(name = "lab_users")
public class LabUserEntity {
    @Id private UUID id;
    @Column(nullable = false, length = 64) private String username;
    @Column(name = "normalized_username", nullable = false, unique = true, length = 64)
    private String normalizedUsername;
    @Column(name = "password_hash", nullable = false, length = 100) private String passwordHash;
    @Enumerated(EnumType.STRING) @Column(nullable = false, length = 16) private LabRole role;
    @Column(nullable = false) private boolean active;
    @Column(name = "created_at", nullable = false) private Instant createdAt;

    protected LabUserEntity() { }

    LabUserEntity(UUID id, String username, String passwordHash, LabRole role, Instant createdAt) {
        this.id = id;
        this.username = username;
        normalizedUsername = username.toLowerCase(Locale.ROOT);
        this.passwordHash = passwordHash;
        this.role = role;
        active = true;
        this.createdAt = createdAt;
    }

    LabUser toDomain() {
        return new LabUser(id, username, passwordHash, role, active, createdAt);
    }
}
