package lab.shared.observability;

import com.sun.management.OperatingSystemMXBean;
import io.micrometer.core.instrument.Gauge;
import io.micrometer.core.instrument.MeterRegistry;
import jakarta.enterprise.context.ApplicationScoped;
import jakarta.inject.Inject;
import io.quarkus.runtime.Startup;
import io.agroal.api.AgroalDataSource;
import java.lang.management.ManagementFactory;
import java.nio.file.Files;
import java.nio.file.Path;

@ApplicationScoped
@Startup
public class SystemMemoryMetrics {
    private final MemorySource source = MemorySource.create();

    @Inject
    public SystemMemoryMetrics(MeterRegistry registry, AgroalDataSource dataSource) {
        var heap = ManagementFactory.getMemoryMXBean();
        Gauge.builder("aiops_jvm_heap_used_bytes", heap, bean -> bean.getHeapMemoryUsage().getUsed())
                .strongReference(true).register(registry);
        Gauge.builder("aiops_jvm_heap_max_bytes", heap, bean -> bean.getHeapMemoryUsage().getMax())
                .strongReference(true).register(registry);
        Gauge.builder("hikaricp_connections_active", dataSource.getMetrics(),
                        metrics -> metrics.activeCount())
                .description("Active Auth JDBC connections, exported with the existing microservices pool metric name")
                .register(registry);
        Gauge.builder("hikaricp_connections_max", dataSource,
                        pool -> pool.getConfiguration().connectionPoolConfiguration().maxSize())
                .description("Configured maximum Auth JDBC connections, exported with the existing microservices pool metric name")
                .register(registry);
        if (source != null) {
            Gauge.builder("system_memory_total_bytes", source, MemorySource::totalBytes).register(registry);
            Gauge.builder("system_memory_used_bytes", source, MemorySource::usedBytes).register(registry);
            Gauge.builder("system_memory_usage_ratio", source, MemorySource::usageRatio).register(registry);
            Gauge.builder("system_memory_cgroup_limited", source, value -> value.cgroupLimited ? 1.0 : 0.0)
                    .register(registry);
        }
    }

    private static final class MemorySource {
        private static final Path CGROUP_CURRENT = Path.of("/sys/fs/cgroup/memory.current");
        private static final Path CGROUP_MAX = Path.of("/sys/fs/cgroup/memory.max");
        private final OperatingSystemMXBean operatingSystem;
        private final boolean cgroupLimited;

        private MemorySource(OperatingSystemMXBean operatingSystem, boolean cgroupLimited) {
            this.operatingSystem = operatingSystem;
            this.cgroupLimited = cgroupLimited;
        }

        static MemorySource create() {
            Object bean = ManagementFactory.getOperatingSystemMXBean();
            if (!(bean instanceof OperatingSystemMXBean osBean)) return null;
            return new MemorySource(osBean, hasFiniteCgroupLimit());
        }

        double totalBytes() {
            return cgroupLimited ? readCgroup(CGROUP_MAX) : operatingSystem.getTotalMemorySize();
        }

        double usedBytes() {
            return cgroupLimited ? readCgroup(CGROUP_CURRENT)
                    : Math.max(0.0, operatingSystem.getTotalMemorySize() - operatingSystem.getFreeMemorySize());
        }

        double usageRatio() {
            double total = totalBytes();
            return total <= 0.0 ? Double.NaN : Math.max(0.0, Math.min(1.0, usedBytes() / total));
        }

        private static boolean hasFiniteCgroupLimit() {
            try {
                return Files.isReadable(CGROUP_CURRENT) && Files.isReadable(CGROUP_MAX)
                        && !Files.readString(CGROUP_MAX).trim().equals("max");
            } catch (Exception ignored) {
                return false;
            }
        }

        private static double readCgroup(Path path) {
            try {
                return Double.parseDouble(Files.readString(path).trim());
            } catch (Exception ignored) {
                return Double.NaN;
            }
        }
    }
}
