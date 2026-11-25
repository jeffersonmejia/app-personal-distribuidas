package ec.com.jeffersonmejia.aiops.features.auth.infrastructure.persistence;

import jakarta.persistence.LockModeType;
import java.util.Optional;
import org.springframework.data.jpa.repository.JpaRepository;
import org.springframework.data.jpa.repository.Lock;
import org.springframework.data.jpa.repository.Query;

public interface UserAdminMutationGuardRepository extends JpaRepository<UserAdminMutationGuardEntity, Short> {
    @Lock(LockModeType.PESSIMISTIC_WRITE)
    @Query("select guard from UserAdminMutationGuardEntity guard where guard.id = 1")
    Optional<UserAdminMutationGuardEntity> findForUpdate();
}
