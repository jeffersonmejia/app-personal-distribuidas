package ec.com.jeffersonmejia.aiops.features.observability.domain;

import java.time.Instant;
import java.util.List;

public record ServiceTopology(Instant observedAt, List<ServiceNode> nodes, List<ServiceEdge> edges) {
}
