package ec.com.jeffersonmejia.aiops.features.auth.infrastructure.persistence;

import ec.com.jeffersonmejia.aiops.features.auth.domain.AioPsRole;
import ec.com.jeffersonmejia.aiops.features.auth.domain.NewAdministrator;
import jakarta.persistence.Column;
import jakarta.persistence.Entity;
import jakarta.persistence.EnumType;
import jakarta.persistence.Enumerated;
import jakarta.persistence.Id;
import jakarta.persistence.Table;
import java.time.Instant;
import java.util.UUID;

@Entity
@Table(name = "aiops_users")
public class AioPsUserEntity {

    @Id
    private UUID id;

    @Column(nullable = false, length = 64)
    private String username;

    @Column(name = "normalized_username", nullable = false, unique = true, length = 64)
    private String normalizedUsername;

    @Column(name = "password_hash", nullable = false, length = 100)
    private String passwordHash;

    @Enumerated(EnumType.STRING)
    @Column(nullable = false, length = 16)
    private AioPsRole role;

    @Column(nullable = false)
    private boolean active;

    @Column(name = "created_at", nullable = false)
    private Instant createdAt;

    protected AioPsUserEntity() {
    }

    AioPsUserEntity(NewAdministrator administrator) {
        id = administrator.id();
        username = administrator.username();
        normalizedUsername = administrator.normalizedUsername();
        passwordHash = administrator.passwordHash();
        role = AioPsRole.ADMIN;
        active = true;
        createdAt = administrator.createdAt();
    }
}
