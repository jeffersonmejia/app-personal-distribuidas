package ec.com.jeffersonmejia.aiops.features.auth.infrastructure.persistence;

import jakarta.persistence.Column;
import jakarta.persistence.Entity;
import jakarta.persistence.Id;
import jakarta.persistence.Table;

@Entity
@Table(name = "auth_bootstrap_guard")
public class AuthBootstrapGuardEntity {

    @Id
    private short id;

    @Column(nullable = false)
    private boolean consumed;

    protected AuthBootstrapGuardEntity() {
    }

    public boolean isConsumed() {
        return consumed;
    }

    public void consume() {
        consumed = true;
    }
}
