package ec.com.jeffersonmejia.aiops.features.incidents.domain;

import java.util.List;

public record IncidentPage(
        List<IncidentSummary> items,
        int page,
        int size,
        long totalElements,
        int totalPages) {
}
