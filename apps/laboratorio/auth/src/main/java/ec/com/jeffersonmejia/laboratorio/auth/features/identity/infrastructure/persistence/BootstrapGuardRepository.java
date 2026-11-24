package ec.com.jeffersonmejia.laboratorio.auth.features.identity.infrastructure.persistence;

import jakarta.persistence.LockModeType;
import java.util.Optional;
import org.springframework.data.jpa.repository.JpaRepository;
import org.springframework.data.jpa.repository.Lock;
import org.springframework.data.jpa.repository.Query;

public interface BootstrapGuardRepository extends JpaRepository<BootstrapGuardEntity, Short> {
    @Lock(LockModeType.PESSIMISTIC_WRITE)
    @Query("select guard from BootstrapGuardEntity guard where guard.id = 1")
    Optional<BootstrapGuardEntity> findForUpdate();
}
