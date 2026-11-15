package ec.com.jeffersonmejia.aiops.features.auth.infrastructure.persistence;

import java.util.Optional;
import java.util.UUID;
import org.springframework.data.jpa.repository.JpaRepository;
import org.springframework.data.jpa.repository.Lock;
import org.springframework.data.jpa.repository.Query;
import org.springframework.data.repository.query.Param;
import jakarta.persistence.LockModeType;

public interface AioPsUserJpaRepository extends JpaRepository<AioPsUserEntity, UUID> {
    Optional<AioPsUserEntity> findByNormalizedUsername(String normalizedUsername);

    @Lock(LockModeType.PESSIMISTIC_WRITE)
    @Query("select user from AioPsUserEntity user where user.id = :id")
    Optional<AioPsUserEntity> findByIdForUpdate(@Param("id") UUID id);
    boolean existsByNormalizedUsername(String normalizedUsername);
    long countByRoleAndActiveTrue(ec.com.jeffersonmejia.aiops.features.auth.domain.AioPsRole role);
}
