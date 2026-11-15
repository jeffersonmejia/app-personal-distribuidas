package ec.com.jeffersonmejia.aiops.features.auth.infrastructure.persistence;

import ec.com.jeffersonmejia.aiops.features.auth.application.ports.AioPsUserAdministration;
import ec.com.jeffersonmejia.aiops.features.auth.domain.AioPsRole;
import ec.com.jeffersonmejia.aiops.features.auth.domain.ManagedAioPsUser;
import jakarta.persistence.EntityManager;
import java.time.Instant;
import java.util.Optional;
import java.util.UUID;
import org.springframework.stereotype.Repository;

@Repository
public class JpaAioPsUserAdministration implements AioPsUserAdministration {
    private final AioPsUserJpaRepository users;
    private final UserAdminMutationGuardRepository mutationGuard;
    private final EntityManager entityManager;

    public JpaAioPsUserAdministration(AioPsUserJpaRepository users,
            UserAdminMutationGuardRepository mutationGuard, EntityManager entityManager) {
        this.users = users;
        this.mutationGuard = mutationGuard;
        this.entityManager = entityManager;
    }

    @Override
    public void lockMutations() {
        mutationGuard.findForUpdate()
                .orElseThrow(() -> new IllegalStateException("User administration guard is unavailable."));
    }

    @Override
    public Optional<ManagedAioPsUser> findById(UUID userId) {
        return users.findByIdForUpdate(userId).map(AioPsUserEntity::toManagedUser);
    }

    @Override
    public boolean usernameExists(String normalizedUsername) {
        return users.existsByNormalizedUsername(normalizedUsername);
    }

    @Override
    public long countActiveAdministrators() {
        return users.countByRoleAndActiveTrue(AioPsRole.ADMIN);
    }

    @Override
    public ManagedAioPsUser create(UUID userId, String username, String passwordHash,
            AioPsRole role, UUID actorId, UUID correlationId, Instant now) {
        var user = users.saveAndFlush(AioPsUserEntity.managed(userId, username, passwordHash, role, now));
        entityManager.persist(AuditEventEntity.forUserEvent(
                "AIOPS_USER_CREATED", actorId, userId, correlationId, now));
        return user.toManagedUser();
    }

    @Override
    public ManagedAioPsUser deactivate(UUID userId, UUID actorId, UUID correlationId, Instant now) {
        var user = users.findById(userId)
                .orElseThrow(() -> new IllegalStateException("User disappeared during serialized mutation."));
        user.deactivate();
        entityManager.createQuery("update RefreshTokenEntity token set token.revokedAt = :revokedAt "
                        + "where token.userId = :userId and token.revokedAt is null")
                .setParameter("revokedAt", now)
                .setParameter("userId", userId)
                .executeUpdate();
        entityManager.persist(AuditEventEntity.forUserEvent(
                "AIOPS_USER_DEACTIVATED", actorId, userId, correlationId, now));
        return user.toManagedUser();
    }
}
