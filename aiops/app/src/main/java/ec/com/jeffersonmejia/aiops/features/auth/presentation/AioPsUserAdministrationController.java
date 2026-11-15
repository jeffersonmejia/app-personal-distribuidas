package ec.com.jeffersonmejia.aiops.features.auth.presentation;

import ec.com.jeffersonmejia.aiops.features.auth.application.services.AioPsUserAdministrationService;
import ec.com.jeffersonmejia.aiops.features.auth.domain.AioPsRole;
import ec.com.jeffersonmejia.aiops.features.auth.domain.ManagedAioPsUser;
import jakarta.validation.Valid;
import jakarta.validation.constraints.NotBlank;
import jakarta.validation.constraints.NotNull;
import jakarta.validation.constraints.Pattern;
import jakarta.validation.constraints.Size;
import java.net.URI;
import java.time.Instant;
import java.util.UUID;
import org.springframework.http.ResponseEntity;
import org.springframework.security.core.annotation.AuthenticationPrincipal;
import org.springframework.security.oauth2.jwt.Jwt;
import org.springframework.web.bind.annotation.DeleteMapping;
import org.springframework.web.bind.annotation.PathVariable;
import org.springframework.web.bind.annotation.PostMapping;
import org.springframework.web.bind.annotation.RequestBody;
import org.springframework.web.bind.annotation.RequestHeader;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.RestController;

@RestController
@RequestMapping("/api/v1/auth/users")
public class AioPsUserAdministrationController {
    private final AioPsUserAdministrationService service;

    public AioPsUserAdministrationController(AioPsUserAdministrationService service) {
        this.service = service;
    }

    @PostMapping
    ResponseEntity<ManagedUserResponse> create(@Valid @RequestBody CreateUserRequest request,
            @AuthenticationPrincipal Jwt actor, @RequestHeader("X-Correlation-Id") UUID correlationId) {
        var user = service.create(request.username(), request.password(), request.role(),
                UUID.fromString(actor.getClaimAsString("uid")), correlationId);
        return ResponseEntity.created(URI.create("/api/v1/auth/users/" + user.id()))
                .body(ManagedUserResponse.from(user));
    }

    @DeleteMapping("/{userId}")
    ManagedUserResponse deactivate(@PathVariable UUID userId,
            @AuthenticationPrincipal Jwt actor, @RequestHeader("X-Correlation-Id") UUID correlationId) {
        return ManagedUserResponse.from(service.deactivate(
                userId, UUID.fromString(actor.getClaimAsString("uid")), correlationId));
    }

    record CreateUserRequest(@NotBlank @Size(min = 3, max = 64)
            @Pattern(regexp = "[A-Za-z0-9][A-Za-z0-9._-]*") String username,
            @NotBlank @Size(min = 14, max = 72) String password,
            @NotNull AioPsRole role) {
    }

    record ManagedUserResponse(UUID id, String username, AioPsRole role, boolean active, Instant createdAt) {
        static ManagedUserResponse from(ManagedAioPsUser user) {
            return new ManagedUserResponse(user.id(), user.username(), user.role(), user.active(), user.createdAt());
        }
    }
}
