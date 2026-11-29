package ec.com.jeffersonmejia.aiops.features.observability.application.services;

import ec.com.jeffersonmejia.aiops.features.incidents.application.ports.IncidentMetrics;
import ec.com.jeffersonmejia.aiops.features.incidents.application.services.IncidentMonitor;
import ec.com.jeffersonmejia.aiops.features.observability.domain.MetricPoint;
import ec.com.jeffersonmejia.aiops.features.observability.domain.ObservationState;
import ec.com.jeffersonmejia.aiops.features.observability.domain.ServiceEdge;
import ec.com.jeffersonmejia.aiops.features.observability.domain.ServiceNode;
import ec.com.jeffersonmejia.aiops.features.observability.domain.ServiceTopology;
import ec.com.jeffersonmejia.aiops.features.observability.domain.TelemetryOverview;
import ec.com.jeffersonmejia.aiops.features.observability.infrastructure.adapters.PrometheusQueryAdapter;
import ec.com.jeffersonmejia.aiops.features.observability.infrastructure.adapters.PrometheusQueryAdapter.RangeMode;
import ec.com.jeffersonmejia.aiops.features.observability.infrastructure.adapters.PrometheusQueryAdapter.Sample;
import java.time.Duration;
import java.time.Instant;
import java.time.temporal.ChronoUnit;
import java.util.ArrayList;
import java.util.List;
import java.util.Map;
import java.util.concurrent.atomic.AtomicReference;
import org.springframework.scheduling.annotation.Scheduled;
import org.springframework.stereotype.Service;

@Service
public class TelemetryCollector {

    private static final String APPLICATIONS =
            "aiops-app|microservices-auth|microservices-products|microservices-orders";
    private static final List<NodeDefinition> NODES = List.of(
            new NodeDefinition("aiops-app", "AIOps", "APPLICATION", "aiops-app"),
            new NodeDefinition("microservices-auth", "Auth", "SERVICE", "microservices-auth"),
            new NodeDefinition("microservices-products", "Productos", "SERVICE", "microservices-products"),
            new NodeDefinition("microservices-orders", "Pedidos", "SERVICE", "microservices-orders"));
    private static final List<ServiceEdge> EDGES = List.of(
            new ServiceEdge("microservices-orders", "microservices-products", "CALLS"),
            new ServiceEdge("aiops-app", "aiops_db", "PERSISTS_TO"),
            new ServiceEdge("microservices-auth", "auth_db", "PERSISTS_TO"),
            new ServiceEdge("microservices-products", "products_db", "PERSISTS_TO"),
            new ServiceEdge("microservices-orders", "orders_db", "PERSISTS_TO"),
            new ServiceEdge("aiops-app", "microservices-auth", "SCRAPES"),
            new ServiceEdge("aiops-app", "microservices-products", "SCRAPES"),
            new ServiceEdge("aiops-app", "microservices-orders", "SCRAPES"));
    private static final List<NodeDefinition> DATABASES = List.of(
            new NodeDefinition("aiops_db", "AIOps PostgreSQL", "DATABASE", null),
            new NodeDefinition("auth_db", "Auth PostgreSQL", "DATABASE", null),
            new NodeDefinition("products_db", "Productos PostgreSQL", "DATABASE", null),
            new NodeDefinition("orders_db", "Pedidos PostgreSQL", "DATABASE", null));

    private final PrometheusQueryAdapter prometheus;
    private final IncidentMetrics incidentMetrics;
    private final IncidentMonitor incidentMonitor;
    private final AtomicReference<Snapshot> latest = new AtomicReference<>(Snapshot.unknown());

    public TelemetryCollector(
            PrometheusQueryAdapter prometheus,
            IncidentMetrics incidentMetrics,
            IncidentMonitor incidentMonitor) {
        this.prometheus = prometheus;
        this.incidentMetrics = incidentMetrics;
        this.incidentMonitor = incidentMonitor;
    }

    @Scheduled(fixedDelayString = "${aiops.observability.aggregate-interval-ms:3000}")
    public void refresh() {
        String appSelector = "application=~\"" + APPLICATIONS + "\"";
        var up = prometheus.queryVector("up{job=~\"" + APPLICATIONS + "\"}", "job");
        var requests = prometheus.queryVector(
                "sum by (application) (rate(http_server_requests_seconds_count{" + appSelector + "}[1m]))",
                "application");
        var errors = prometheus.queryVector(
                "sum by (application) (rate(http_server_requests_seconds_count{" + appSelector
                        + ",status=~\"5..\"}[1m]))",
                "application");
        var p95 = prometheus.queryVector(
                "histogram_quantile(0.95, sum by (application,le) "
                        + "(rate(http_server_requests_seconds_bucket{" + appSelector + "}[5m])))",
                "application");
        var p50 = prometheus.queryVector(
                "histogram_quantile(0.50, sum by (application,le) "
                        + "(rate(http_server_requests_seconds_bucket{" + appSelector + "}[5m])))",
                "application");
        var p99 = prometheus.queryVector(
                "histogram_quantile(0.99, sum by (application,le) "
                        + "(rate(http_server_requests_seconds_bucket{" + appSelector + "}[5m])))",
                "application");
        var cpu = prometheus.queryVector("process_cpu_usage{" + appSelector + "}", "application");
        var memory = prometheus.queryVector("system_memory_usage_ratio{" + appSelector + "}", "application");
        var heapUsed = prometheus.queryVector(
                "sum by (application) (jvm_memory_used_bytes{" + appSelector + ",area=\"heap\"})",
                "application");
        var heapMax = prometheus.queryVector(
                "sum by (application) (jvm_memory_max_bytes{" + appSelector + ",area=\"heap\"})",
                "application");
        var rpsHistory = prometheus.queryRange(
                "sum by (application) (rate(http_server_requests_seconds_count{" + appSelector + "}[1m]))",
                Duration.ofMinutes(30), Duration.ofSeconds(3), RangeMode.SUM);
        String totalRequestRate = "sum(rate(http_server_requests_seconds_count{" + appSelector + "}[1m]))";
        var errorHistory = prometheus.queryRange(
                "((sum(rate(http_server_requests_seconds_count{" + appSelector
                        + ",status=~\"5..\"}[1m])) or vector(0)) / clamp_min(" + totalRequestRate
                        + ", 1e-9)) and on() (" + totalRequestRate + " > 0)",
                Duration.ofMinutes(30), Duration.ofSeconds(3), RangeMode.SUM);
        var p50History = prometheus.queryRange(
                "histogram_quantile(0.50, sum by (application,le) "
                        + "(rate(http_server_requests_seconds_bucket{" + appSelector + "}[5m])))",
                Duration.ofMinutes(30), Duration.ofSeconds(3), RangeMode.MAX);
        var latencyHistory = prometheus.queryRange(
                "histogram_quantile(0.95, sum by (application,le) "
                        + "(rate(http_server_requests_seconds_bucket{" + appSelector + "}[5m])))",
                Duration.ofMinutes(30), Duration.ofSeconds(3), RangeMode.MAX);
        var p99History = prometheus.queryRange(
                "histogram_quantile(0.99, sum by (application,le) "
                        + "(rate(http_server_requests_seconds_bucket{" + appSelector + "}[5m])))",
                Duration.ofMinutes(30), Duration.ofSeconds(3), RangeMode.MAX);

        var nodes = new ArrayList<ServiceNode>();
        Instant lastObserved = null;
        for (var definition : NODES) {
            Sample scrape = up.get(definition.id());
            Sample request = requests.get(definition.id());
            Sample failure = errors.get(definition.id());
            Sample medianLatency = p50.get(definition.id());
            Sample latency = p95.get(definition.id());
            Sample tailLatency = p99.get(definition.id());
            Sample processCpu = cpu.get(definition.id());
            Sample systemMemory = memory.get(definition.id());
            Sample used = heapUsed.get(definition.id());
            Sample max = heapMax.get(definition.id());
            Instant observedAt = scrape == null ? null : scrape.observedAt();
            Double rps = request == null ? null : Math.max(0.0, request.value());
            Double errorRate = null;
            if (request != null && request.value() > 0.0) {
                errorRate = Math.min(1.0,
                        Math.max(0.0, failure == null ? 0.0 : failure.value() / request.value()));
            } else if (request != null && failure != null) {
                errorRate = 0.0;
            }
            Double p50Millis = medianLatency == null ? null : Math.max(0.0, medianLatency.value() * 1000.0);
            Double p95Millis = latency == null ? null : Math.max(0.0, latency.value() * 1000.0);
            Double p99Millis = tailLatency == null ? null : Math.max(0.0, tailLatency.value() * 1000.0);
            Double cpuRatio = processCpu == null ? null : ratio(processCpu.value());
            Double memoryRatio = systemMemory == null ? null : ratio(systemMemory.value());
            Double heapRatio = used == null || max == null || max.value() <= 0
                    ? null
                    : ratio(used.value() / max.value());
            ObservationState state = state(scrape, errorRate, p95Millis);
            if (observedAt != null && (lastObserved == null || observedAt.isAfter(lastObserved))) {
                lastObserved = observedAt;
            }
            nodes.add(new ServiceNode(
                    definition.id(), definition.name(), definition.kind(), state, observedAt,
                    rps, p50Millis, p95Millis, p99Millis, errorRate, cpuRatio, memoryRatio, heapRatio));
        }
        for (var database : DATABASES) {
            nodes.add(new ServiceNode(
                    database.id(), database.name(), database.kind(), ObservationState.UNKNOWN,
                    null, null, null, null, null, null, null, null, null));
        }

        Instant now = Instant.now();
        Instant freshest = lastObserved;
        double totalRequestsPerSecond = requests.values().stream().mapToDouble(Sample::value).sum();
        double totalServerErrorsPerSecond = errors.values().stream().mapToDouble(Sample::value).sum();
        Integer activeIncidentCount = null;
        Integer resolvedIncidentCount24h = null;
        try {
            activeIncidentCount = Math.toIntExact(incidentMetrics.countActive());
            resolvedIncidentCount24h = Math.toIntExact(
                    incidentMetrics.countResolvedAfter(now.minus(24, ChronoUnit.HOURS)));
        } catch (RuntimeException ignored) {
            // Telemetry remains available in degraded mode when the operations database is unavailable.
        }
        TelemetryOverview overview = new TelemetryOverview(
                collectionState(nodes),
                freshest,
                freshest == null ? null : Math.max(0L, Duration.between(freshest, now).toSeconds()),
                requests.isEmpty() ? null : totalRequestsPerSecond,
                requests.isEmpty() || totalRequestsPerSecond <= 0.0
                        ? null
                        : Math.min(1.0, Math.max(0.0, totalServerErrorsPerSecond / totalRequestsPerSecond)),
                maxMetric(nodes, ServiceNode::httpP50Milliseconds),
                maxMetric(nodes, ServiceNode::httpP95Milliseconds),
                maxMetric(nodes, ServiceNode::httpP99Milliseconds),
                maxMetric(nodes, ServiceNode::processCpuUsageRatio),
                maxMetric(nodes, ServiceNode::systemMemoryUsageRatio),
                maxMetric(nodes, ServiceNode::jvmHeapUsageRatio),
                activeIncidentCount,
                resolvedIncidentCount24h,
                null,
                "NOT_IMPLEMENTED",
                rpsHistory,
                errorHistory,
                latencyHistory.stream().map(point -> new MetricPoint(point.timestamp(), point.value() * 1000.0)).toList(),
                p50History.stream().map(point -> new MetricPoint(point.timestamp(), point.value() * 1000.0)).toList(),
                p99History.stream().map(point -> new MetricPoint(point.timestamp(), point.value() * 1000.0)).toList());
        latest.set(new Snapshot(overview, new ServiceTopology(freshest, List.copyOf(nodes), EDGES)));
        incidentMonitor.accept(nodes);
    }

    public TelemetryOverview overview() {
        return latest.get().overview();
    }

    public ServiceTopology topology() {
        return latest.get().topology();
    }

    private static ObservationState collectionState(List<ServiceNode> nodes) {
        List<ServiceNode> observed = nodes.stream()
                .filter(node -> node.state() != ObservationState.UNKNOWN)
                .toList();
        if (observed.isEmpty()) {
            return ObservationState.UNKNOWN;
        }
        long up = observed.stream().filter(node -> node.state() == ObservationState.UP).count();
        if (up == nodes.stream().filter(node -> !"DATABASE".equals(node.kind())).count()) {
            return ObservationState.UP;
        }
        return ObservationState.DEGRADED;
    }

    private static ObservationState state(Sample scrape, Double errorRate, Double p95Milliseconds) {
        if (scrape == null || Instant.now().minusSeconds(15).isAfter(scrape.observedAt())) {
            return ObservationState.UNKNOWN;
        }
        if (scrape.value() < 0.5) {
            return ObservationState.DOWN;
        }
        if ((errorRate != null && errorRate >= 0.01)
                || (p95Milliseconds != null && p95Milliseconds > 500.0)) {
            return ObservationState.DEGRADED;
        }
        return ObservationState.UP;
    }

    private static Double maxMetric(List<ServiceNode> nodes, java.util.function.Function<ServiceNode, Double> field) {
        return nodes.stream().map(field).filter(java.util.Objects::nonNull)
                .mapToDouble(Double::doubleValue).max().stream().boxed().findFirst().orElse(null);
    }

    private static double ratio(double value) {
        return Math.max(0.0, Math.min(1.0, value));
    }

    private static Snapshot unknown() {
        return new Snapshot(
                new TelemetryOverview(ObservationState.UNKNOWN, null, null, null, null, null, null, null,
                        null, null, null, null, null, null, "NOT_IMPLEMENTED",
                        List.of(), List.of(), List.of(), List.of(), List.of()),
                new ServiceTopology(null, List.of(), EDGES));
    }

    private record NodeDefinition(String id, String name, String kind, String application) {
    }

    private record Snapshot(TelemetryOverview overview, ServiceTopology topology) {
        static Snapshot unknown() {
            return TelemetryCollector.unknown();
        }
    }
}
