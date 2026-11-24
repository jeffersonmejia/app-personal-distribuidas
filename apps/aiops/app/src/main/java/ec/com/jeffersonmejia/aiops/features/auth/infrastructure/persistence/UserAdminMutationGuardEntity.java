package ec.com.jeffersonmejia.aiops.features.auth.infrastructure.persistence;

import jakarta.persistence.Entity;
import jakarta.persistence.Id;
import jakarta.persistence.Table;

@Entity
@Table(name = "user_admin_mutation_guard")
public class UserAdminMutationGuardEntity {
    @Id private Short id;
    protected UserAdminMutationGuardEntity() {}
}
