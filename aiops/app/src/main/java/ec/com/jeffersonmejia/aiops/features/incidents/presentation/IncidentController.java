package ec.com.jeffersonmejia.aiops.features.incidents.presentation;

import ec.com.jeffersonmejia.aiops.features.incidents.application.ports.IncidentReader;
import ec.com.jeffersonmejia.aiops.features.incidents.domain.IncidentDetail;
import ec.com.jeffersonmejia.aiops.features.incidents.domain.IncidentPage;
import ec.com.jeffersonmejia.aiops.features.incidents.domain.IncidentStatus;
import java.util.UUID;
import org.springframework.http.HttpStatus;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.PathVariable;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.RequestParam;
import org.springframework.web.bind.annotation.ResponseStatus;
import org.springframework.web.bind.annotation.RestController;
import org.springframework.web.server.ResponseStatusException;

@RestController
@RequestMapping("/api/v1/incidents")
public class IncidentController {

    private final IncidentReader incidents;

    public IncidentController(IncidentReader incidents) {
        this.incidents = incidents;
    }

    @GetMapping
    public IncidentPage list(
            @RequestParam(defaultValue = "0") int page,
            @RequestParam(defaultValue = "20") int size,
            @RequestParam(required = false) IncidentStatus status) {
        if (page < 0 || size < 1 || size > 100) {
            throw new ResponseStatusException(HttpStatus.BAD_REQUEST, "Invalid pagination parameters.");
        }
        return incidents.find(page, size, status);
    }

    @GetMapping("/{incidentId}")
    public IncidentDetail get(@PathVariable UUID incidentId) {
        return incidents.findById(incidentId)
                .orElseThrow(() -> new ResponseStatusException(HttpStatus.NOT_FOUND, "Incident not found."));
    }
}
