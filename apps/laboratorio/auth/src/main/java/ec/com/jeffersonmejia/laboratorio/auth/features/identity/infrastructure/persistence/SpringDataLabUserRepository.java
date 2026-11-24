package ec.com.jeffersonmejia.laboratorio.auth.features.identity.infrastructure.persistence;

import java.util.Optional;
import java.util.UUID;
import org.springframework.data.jpa.repository.JpaRepository;

public interface SpringDataLabUserRepository extends JpaRepository<LabUserEntity, UUID> {
    Optional<LabUserEntity> findByNormalizedUsername(String normalizedUsername);
}
