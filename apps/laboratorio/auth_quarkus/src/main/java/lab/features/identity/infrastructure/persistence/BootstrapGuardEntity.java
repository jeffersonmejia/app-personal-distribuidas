package lab.features.identity.infrastructure.persistence;

import jakarta.persistence.Entity;
import jakarta.persistence.Id;
import jakarta.persistence.Table;

@Entity
@Table(name = "bootstrap_guard", schema = "auth")
public class BootstrapGuardEntity {
    @Id private Short id;
    private boolean consumed;

    protected BootstrapGuardEntity() { }

    boolean isConsumed() { return consumed; }
    void consume() { consumed = true; }
}
