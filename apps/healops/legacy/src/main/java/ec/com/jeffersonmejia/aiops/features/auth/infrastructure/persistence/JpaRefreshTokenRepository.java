package ec.com.jeffersonmejia.aiops.features.auth.infrastructure.persistence;

import ec.com.jeffersonmejia.aiops.features.auth.application.ports.RefreshTokenRepository;
import ec.com.jeffersonmejia.aiops.features.auth.application.services.InvalidCredentialsException;
import ec.com.jeffersonmejia.aiops.features.auth.domain.AuthenticatedUser;
import ec.com.jeffersonmejia.aiops.features.auth.domain.RefreshRotation;
import jakarta.persistence.EntityManager;
import java.time.Instant;
import java.util.UUID;
import org.springframework.stereotype.Repository;
import org.springframework.transaction.annotation.Transactional;

@Repository
public class JpaRefreshTokenRepository implements RefreshTokenRepository {

    private final EntityManager entityManager;
    private final SpringDataRefreshTokenRepository refreshTokens;
    private final AioPsUserJpaRepository users;

    public JpaRefreshTokenRepository(
            EntityManager entityManager,
            SpringDataRefreshTokenRepository refreshTokens,
            AioPsUserJpaRepository users) {
        this.entityManager = entityManager;
        this.refreshTokens = refreshTokens;
        this.users = users;
    }

    @Override
    @Transactional
    public void createFamily(UUID userId, String tokenHash, Instant issuedAt, Instant expiresAt, UUID correlationId) {
        var user = users.findByIdForUpdate(userId).filter(AioPsUserEntity::isActive)
                .orElseThrow(InvalidCredentialsException::new);
        var familyId = UUID.randomUUID();
        refreshTokens.save(new RefreshTokenEntity(familyId, tokenHash, userId, issuedAt, expiresAt));
        entityManager.persist(AuditEventEntity.forUserEvent(
                "AIOPS_LOGIN_SUCCEEDED", userId, userId, correlationId, issuedAt));
    }

    @Override
    @Transactional
    public RefreshRotation rotate(
            String currentTokenHash,
            String replacementTokenHash,
            Instant issuedAt,
            Instant replacementExpiresAt,
            UUID correlationId) {
        var unprotected = refreshTokens.findByTokenHash(currentTokenHash);
        if (unprotected.isEmpty()) {
            return new RefreshRotation(RefreshRotation.State.INVALID, null);
        }

        var userId = unprotected.get().getUserId();
        var user = users.findByIdForUpdate(userId);
        var current = refreshTokens.findByTokenHashForUpdate(currentTokenHash);
        if (current.isEmpty()) {
            return new RefreshRotation(RefreshRotation.State.INVALID, null);
        }

        var token = current.get();
        if (token.getConsumedAt() != null) {
            revokeFamily(token.getFamilyId(), issuedAt);
            entityManager.persist(AuditEventEntity.forUserEvent(
                    "AIOPS_REFRESH_REUSE_DETECTED", userId, userId, correlationId, issuedAt));
            return new RefreshRotation(RefreshRotation.State.REUSED, null);
        }
        if (token.getRevokedAt() != null || !token.getExpiresAt().isAfter(issuedAt)) {
            revokeFamily(token.getFamilyId(), issuedAt);
            return new RefreshRotation(RefreshRotation.State.INVALID, null);
        }

        if (user.filter(AioPsUserEntity::isActive).isEmpty()) {
            revokeFamily(token.getFamilyId(), issuedAt);
            return new RefreshRotation(RefreshRotation.State.INVALID, null);
        }

        token.consume(issuedAt);
        refreshTokens.save(new RefreshTokenEntity(
                token.getFamilyId(), replacementTokenHash, userId, issuedAt, replacementExpiresAt));
        entityManager.persist(AuditEventEntity.forUserEvent(
                "AIOPS_REFRESH_ROTATED", userId, userId, correlationId, issuedAt));
        var activeUser = user.get();
        return new RefreshRotation(RefreshRotation.State.ROTATED,
                new AuthenticatedUser(activeUser.getId(), activeUser.getUsername(), activeUser.getRole()));
    }

    @Override
    @Transactional
    public void revokeFamily(String tokenHash, Instant revokedAt, UUID correlationId) {
        refreshTokens.findByTokenHashForUpdate(tokenHash).ifPresent(token -> {
            revokeFamily(token.getFamilyId(), revokedAt);
            entityManager.persist(AuditEventEntity.forUserEvent(
                    "AIOPS_REFRESH_FAMILY_REVOKED", token.getUserId(), token.getUserId(), correlationId, revokedAt));
        });
    }

    private void revokeFamily(UUID familyId, Instant revokedAt) {
        entityManager.createQuery("update RefreshTokenEntity token set token.revokedAt = :revokedAt "
                        + "where token.familyId = :familyId and token.revokedAt is null")
                .setParameter("revokedAt", revokedAt)
                .setParameter("familyId", familyId)
                .executeUpdate();
    }
}
