package ec.com.jeffersonmejia.aiops.features.incidents.infrastructure.persistence;

import jakarta.persistence.Embeddable;
import java.io.Serializable;
import java.util.Objects;
import java.util.UUID;

@Embeddable
public class NotificationReadId implements Serializable {
    private UUID eventId;
    private UUID userId;

    protected NotificationReadId() {
    }

    NotificationReadId(UUID eventId, UUID userId) {
        this.eventId = eventId;
        this.userId = userId;
    }

    UUID eventId() { return eventId; }
    UUID userId() { return userId; }

    @Override
    public boolean equals(Object other) {
        if (this == other) return true;
        if (!(other instanceof NotificationReadId that)) return false;
        return Objects.equals(eventId, that.eventId) && Objects.equals(userId, that.userId);
    }

    @Override
    public int hashCode() {
        return Objects.hash(eventId, userId);
    }
}
