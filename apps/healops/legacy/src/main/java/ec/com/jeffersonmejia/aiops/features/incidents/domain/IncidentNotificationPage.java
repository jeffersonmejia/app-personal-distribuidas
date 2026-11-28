package ec.com.jeffersonmejia.aiops.features.incidents.domain;

import java.util.List;

public record IncidentNotificationPage(
        List<IncidentNotification> items,
        int page,
        int size,
        long totalElements,
        int totalPages,
        long unreadCount) {
}
