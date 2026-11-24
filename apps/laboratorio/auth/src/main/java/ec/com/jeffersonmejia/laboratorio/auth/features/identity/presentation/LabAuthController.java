package ec.com.jeffersonmejia.laboratorio.auth.features.identity.presentation;

import ec.com.jeffersonmejia.laboratorio.auth.features.identity.application.services.LabAuthService;
import ec.com.jeffersonmejia.laboratorio.auth.features.identity.domain.LabIdentity;
import ec.com.jeffersonmejia.laboratorio.auth.features.identity.domain.LabRole;
import ec.com.jeffersonmejia.laboratorio.auth.shared.observability.CorrelationIdFilter;
import jakarta.validation.Valid;
import jakarta.validation.constraints.NotBlank;
import jakarta.validation.constraints.NotNull;
import jakarta.validation.constraints.Pattern;
import jakarta.validation.constraints.Size;
import java.net.URI;
import java.util.UUID;
import org.springframework.http.ResponseEntity;
import org.springframework.security.core.annotation.AuthenticationPrincipal;
import org.springframework.security.oauth2.jwt.Jwt;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.PostMapping;
import org.springframework.web.bind.annotation.RequestAttribute;
import org.springframework.web.bind.annotation.RequestBody;
import org.springframework.web.bind.annotation.RequestHeader;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.RestController;

@RestController
@RequestMapping("/api/v1/auth")
public class LabAuthController {
    private final LabAuthService auth;

    public LabAuthController(LabAuthService auth) { this.auth = auth; }

    @PostMapping("/bootstrap")
    ResponseEntity<UserResponse> bootstrap(@Valid @RequestBody BootstrapRequest request,
            @RequestHeader(name = "X-Lab-Auth-Bootstrap-Key", required = false) String bootstrapKey,
            @RequestAttribute(CorrelationIdFilter.REQUEST_ATTRIBUTE) UUID correlationId) {
        var user = auth.bootstrap(request.username(), request.password(), bootstrapKey, correlationId);
        return ResponseEntity.created(URI.create("/api/v1/auth/users/" + user.id()))
                .body(UserResponse.from(user));
    }

    @PostMapping("/login")
    AccessTokenResponse login(@Valid @RequestBody LoginRequest request,
            @RequestAttribute(CorrelationIdFilter.REQUEST_ATTRIBUTE) UUID correlationId) {
        var issued = auth.login(request.username(), request.password(), correlationId);
        return new AccessTokenResponse(issued.accessToken(), "Bearer", issued.expiresInSeconds(),
                UserResponse.from(issued.user()));
    }

    @PostMapping("/users")
    ResponseEntity<UserResponse> createUser(@Valid @RequestBody CreateUserRequest request,
            @AuthenticationPrincipal Jwt actor,
            @RequestAttribute(CorrelationIdFilter.REQUEST_ATTRIBUTE) UUID correlationId) {
        var user = auth.createUser(request.username(), request.password(), request.role(),
                UUID.fromString(actor.getClaimAsString("uid")), correlationId);
        return ResponseEntity.created(URI.create("/api/v1/auth/users/" + user.id())).body(UserResponse.from(user));
    }

    @GetMapping("/me")
    UserResponse me(@AuthenticationPrincipal Jwt jwt) {
        return new UserResponse(UUID.fromString(jwt.getClaimAsString("uid")),
                jwt.getClaimAsString("name"), LabRole.valueOf(jwt.getClaimAsString("role")));
    }

    record BootstrapRequest(@NotBlank @Size(min = 3, max = 64)
            @Pattern(regexp = "[A-Za-z0-9][A-Za-z0-9._-]*") String username,
            @NotBlank @Size(min = 14, max = 72) String password) { }

    record LoginRequest(@NotBlank @Size(min = 3, max = 64)
            @Pattern(regexp = "[A-Za-z0-9][A-Za-z0-9._-]*") String username,
            @NotBlank @Size(max = 72) String password) { }

    record CreateUserRequest(@NotBlank @Size(min = 3, max = 64)
            @Pattern(regexp = "[A-Za-z0-9][A-Za-z0-9._-]*") String username,
            @NotBlank @Size(min = 14, max = 72) String password,
            @NotNull LabRole role) { }

    record UserResponse(UUID id, String username, LabRole role) {
        static UserResponse from(LabIdentity user) { return new UserResponse(user.id(), user.username(), user.role()); }
    }

    record AccessTokenResponse(String accessToken, String tokenType, long expiresInSeconds, UserResponse user) { }
}
