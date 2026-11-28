package lab.features.identity.infrastructure.persistence;
import lab.features.identity.application.ports.LabUserRepository;
import lab.features.identity.application.services.UserAlreadyExistsException;
import lab.features.identity.domain.LabRole;
import lab.features.identity.domain.LabUser;

import io.quarkus.arc.DefaultBean;
import jakarta.enterprise.context.ApplicationScoped;
import jakarta.inject.Inject;
import jakarta.persistence.EntityManager;
import jakarta.persistence.PersistenceException;
import java.sql.SQLException;
import java.time.Instant;
import java.util.Optional;
import java.util.UUID;
import org.hibernate.exception.ConstraintViolationException;

@ApplicationScoped
@DefaultBean
public class JpaLabUserRepository implements LabUserRepository {
    @Inject EntityManager entityManager;

    @Override
    public Optional<LabUser> findByNormalizedUsername(String normalizedUsername) {
        return entityManager.createQuery(
                        "select user from LabUserEntity user where user.normalizedUsername = :username",
                        LabUserEntity.class)
                .setParameter("username", normalizedUsername)
                .getResultStream()
                .findFirst()
                .map(LabUserEntity::toDomain);
    }

    @Override
    public LabUser create(UUID id, String username, String passwordHash, LabRole role, Instant createdAt) {
        var entity = new LabUserEntity(id, username, passwordHash, role, createdAt);
        try {
            entityManager.persist(entity);
            entityManager.flush();
            return entity.toDomain();
        } catch (PersistenceException exception) {
            if (isUsernameUniqueViolation(exception)) throw new UserAlreadyExistsException();
            throw exception;
        }
    }

    private boolean isUsernameUniqueViolation(Throwable failure) {
        for (Throwable cause = failure; cause != null; cause = cause.getCause()) {
            if (cause instanceof ConstraintViolationException violation
                    && violation.getConstraintName() != null
                    && violation.getConstraintName().contains("normalized_username")) return true;
            if (cause instanceof SQLException sql && "23505".equals(sql.getSQLState())
                    && sql.getMessage() != null && sql.getMessage().contains("normalized_username")) return true;
        }
        return false;
    }
}
