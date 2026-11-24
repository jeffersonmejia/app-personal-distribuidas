package ec.com.jeffersonmejia.laboratorio.auth.features.identity.infrastructure.persistence;

import jakarta.persistence.Entity;
import jakarta.persistence.Id;
import jakarta.persistence.Table;

@Entity
@Table(name = "bootstrap_guard")
public class BootstrapGuardEntity {
    @Id private Short id;
    private boolean consumed;
    protected BootstrapGuardEntity() { }
    boolean isConsumed() { return consumed; }
    void consume() { consumed = true; }
}
