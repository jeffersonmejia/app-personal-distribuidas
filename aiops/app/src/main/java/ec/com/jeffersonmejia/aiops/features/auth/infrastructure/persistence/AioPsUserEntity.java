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
import java.util.Locale;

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

    AioPsUserEntity(UUID id, String username, String passwordHash, AioPsRole role, Instant createdAt) {
        this.id = id;
        this.username = username;
        normalizedUsername = username.toLowerCase(Locale.ROOT);
        this.passwordHash = passwordHash;
        this.role = role;
        active = true;
        this.createdAt = createdAt;
    }

    public UUID getId() {
        return id;
    }

    public String getUsername() {
        return username;
    }

    public String getNormalizedUsername() {
        return normalizedUsername;
    }

    public String getPasswordHash() {
        return passwordHash;
    }

    public AioPsRole getRole() {
        return role;
    }

    public boolean isActive() {
        return active;
    }

    public Instant getCreatedAt() { return createdAt; }

    void deactivate() { active = false; }

    ec.com.jeffersonmejia.aiops.features.auth.domain.ManagedAioPsUser toManagedUser() {
        return new ec.com.jeffersonmejia.aiops.features.auth.domain.ManagedAioPsUser(
                id, username, role, active, createdAt);
    }

    public static AioPsUserEntity from(
            UUID id, String username, String passwordHash, AioPsRole role, Instant createdAt) {
        var entity = new AioPsUserEntity();
        entity.id = id;
        entity.username = username;
        entity.normalizedUsername = username.toLowerCase(Locale.ROOT);
        entity.passwordHash = passwordHash;
        entity.role = role;
        entity.active = true;
        entity.createdAt = createdAt;
        return entity;
    }

    static AioPsUserEntity managed(UUID id, String username, String passwordHash, AioPsRole role, Instant createdAt) {
        return new AioPsUserEntity(id, username, passwordHash, role, createdAt);
    }
}
