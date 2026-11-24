package ec.com.jeffersonmejia.aiops.features.auth.presentation;

import ec.com.jeffersonmejia.aiops.features.auth.application.services.BootstrapAdministratorService;
import jakarta.validation.Valid;
import jakarta.validation.constraints.NotBlank;
import jakarta.validation.constraints.Pattern;
import jakarta.validation.constraints.Size;
import java.util.UUID;
import org.springframework.http.HttpStatus;
import org.springframework.http.ResponseEntity;
import org.springframework.web.bind.annotation.PostMapping;
import org.springframework.web.bind.annotation.RequestBody;
import org.springframework.web.bind.annotation.RequestHeader;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.RestController;

@RestController
@RequestMapping("/api/v1/auth")
public class AuthBootstrapController {

    private final BootstrapAdministratorService bootstrapService;

    public AuthBootstrapController(BootstrapAdministratorService bootstrapService) {
        this.bootstrapService = bootstrapService;
    }

    @PostMapping("/bootstrap")
    ResponseEntity<BootstrapResponse> bootstrap(
            @Valid @RequestBody BootstrapRequest request,
            @RequestHeader(name = "X-AIOps-Bootstrap-Key", required = false) String bootstrapKey,
            @RequestHeader("X-Correlation-Id") UUID correlationId) {
        var administrator = bootstrapService.bootstrap(
                request.username(), request.password(), bootstrapKey, correlationId);
        var response = new BootstrapResponse(
                administrator.id(), administrator.username(), administrator.role());
        return ResponseEntity.status(HttpStatus.CREATED).body(response);
    }

    record BootstrapRequest(
            @NotBlank
            @Size(min = 3, max = 64)
            @Pattern(regexp = "[A-Za-z0-9][A-Za-z0-9._-]*") String username,
            @NotBlank @Size(min = 14) String password) {
    }

    record BootstrapResponse(UUID id, String username, String role) {
    }
}
