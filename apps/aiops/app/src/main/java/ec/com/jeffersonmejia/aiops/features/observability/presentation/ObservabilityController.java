package ec.com.jeffersonmejia.aiops.features.observability.presentation;

import ec.com.jeffersonmejia.aiops.features.observability.application.services.TelemetryCollector;
import ec.com.jeffersonmejia.aiops.features.observability.domain.ServiceTopology;
import ec.com.jeffersonmejia.aiops.features.observability.domain.TelemetryOverview;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.RestController;

@RestController
@RequestMapping("/api/v1")
public class ObservabilityController {

    private final TelemetryCollector telemetry;

    public ObservabilityController(TelemetryCollector telemetry) {
        this.telemetry = telemetry;
    }

    @GetMapping("/observability/overview")
    public TelemetryOverview overview() {
        return telemetry.overview();
    }

    @GetMapping("/services")
    public ServiceTopology topology() {
        return telemetry.topology();
    }
}
