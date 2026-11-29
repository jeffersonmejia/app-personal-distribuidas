package lab.shared.observability;

import jakarta.enterprise.context.RequestScoped;
import java.util.UUID;

@RequestScoped
public class CorrelationContext {
    private UUID id;

    public UUID id() { return id; }
    void id(UUID value) { id = value; }
}
