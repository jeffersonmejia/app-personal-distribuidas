package ec.com.jeffersonmejia.aiops.features.incidents.infrastructure.persistence;

import jakarta.persistence.EmbeddedId;
import jakarta.persistence.Entity;
import jakarta.persistence.Table;
import java.time.Instant;

@Entity
@Table(name = "ops_notification_reads", schema = "aiops")
class NotificationReadEntity {
    @EmbeddedId
    private NotificationReadId id;

    private Instant readAt;

    protected NotificationReadEntity() {
    }

    NotificationReadEntity(NotificationReadId id, Instant readAt) {
        this.id = id;
        this.readAt = readAt;
    }
}
