package ec.com.jeffersonmejia.aiops.features.incidents.application.ports;

import ec.com.jeffersonmejia.aiops.features.incidents.domain.IncidentNotificationPage;
import java.util.UUID;

public interface NotificationReader {
    IncidentNotificationPage findForUser(UUID userId, int page, int size);

    boolean markRead(UUID userId, UUID notificationId);
}
