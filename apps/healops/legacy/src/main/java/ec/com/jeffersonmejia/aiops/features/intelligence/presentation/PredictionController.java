package ec.com.jeffersonmejia.aiops.features.intelligence.presentation;

import ec.com.jeffersonmejia.aiops.features.intelligence.domain.PredictionResponse;
import ec.com.jeffersonmejia.aiops.features.observability.application.services.TelemetryCollector;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.RestController;

@RestController
@RequestMapping("/api/v1/ai")
public class PredictionController {

    private final TelemetryCollector telemetry;

    public PredictionController(TelemetryCollector telemetry) {
        this.telemetry = telemetry;
    }

    @GetMapping("/predictions")
    public PredictionResponse prediction() {
        var observedAt = telemetry.overview().observedAt();
        return new PredictionResponse(PredictionResponse.Status.UNKNOWN, 60, null, false,
                observedAt);
    }
}
