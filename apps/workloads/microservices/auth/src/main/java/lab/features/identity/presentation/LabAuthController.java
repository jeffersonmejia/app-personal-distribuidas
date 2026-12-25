package lab.features.identity.presentation;
import lab.features.identity.application.services.LabAuthService;
import lab.features.identity.domain.LabIdentity;
import lab.features.identity.domain.LabRole;
import lab.shared.observability.CorrelationContext;

import jakarta.annotation.security.PermitAll;
import jakarta.annotation.security.RolesAllowed;
import jakarta.inject.Inject;
import jakarta.validation.Valid;
import jakarta.validation.constraints.NotBlank;
import jakarta.validation.constraints.NotNull;
import jakarta.validation.constraints.Pattern;
import jakarta.validation.constraints.Size;
import jakarta.ws.rs.Consumes;
import jakarta.ws.rs.GET;
import jakarta.ws.rs.HeaderParam;
import jakarta.ws.rs.POST;
import jakarta.ws.rs.Path;
import jakarta.ws.rs.Produces;
import jakarta.ws.rs.core.MediaType;
import jakarta.ws.rs.core.Response;
import java.net.URI;
import java.util.UUID;
import io.quarkus.security.Authenticated;
import org.eclipse.microprofile.jwt.JsonWebToken;

@Path("/api/v1/auth")
@Consumes(MediaType.APPLICATION_JSON)
@Produces(MediaType.APPLICATION_JSON)
public class LabAuthController {
    @Inject LabAuthService auth;
    @Inject CorrelationContext correlation;
    @Inject JsonWebToken jwt;

    @POST
    @Path("/bootstrap")
    @PermitAll
    public Response bootstrap(@Valid @NotNull BootstrapRequest request,
            @HeaderParam("X-Lab-Auth-Bootstrap-Key") @NotNull @Size(min = 32, max = 128) String bootstrapKey) {
        var user = auth.bootstrap(request.username(), request.password(), bootstrapKey, correlation.id());
        return Response.created(URI.create("/api/v1/auth/users/" + user.id()))
                .entity(UserResponse.from(user)).build();
    }

    @POST
    @Path("/login")
    @PermitAll
    public AccessTokenResponse login(@Valid @NotNull LoginRequest request) {
        var issued = auth.login(request.username(), request.password(), correlation.id());
        return new AccessTokenResponse(issued.accessToken(), "Bearer", issued.expiresInSeconds(),
                UserResponse.from(issued.user()));
    }

    @POST
    @Path("/users")
    @RolesAllowed("ADMIN")
    public Response createUser(@Valid @NotNull CreateUserRequest request) {
        var actorId = UUID.fromString(jwt.getClaim("uid"));
        var user = auth.createUser(request.username(), request.password(), request.role(), actorId, correlation.id());
        return Response.created(URI.create("/api/v1/auth/users/" + user.id()))
                .entity(UserResponse.from(user)).build();
    }

    @GET
    @Path("/status")
    @PermitAll
    public StatusResponse status() {
        return new StatusResponse("microservices-auth", "UP");
    }

    @GET
    @Path("/me")
    @Authenticated
    public UserResponse me() {
        return new UserResponse(UUID.fromString(jwt.getClaim("uid")),
                jwt.getClaim("name"), LabRole.valueOf(jwt.getClaim("role")));
    }

    public record StatusResponse(String service, String status) { }

    public record BootstrapRequest(
            @NotBlank @Size(min = 3, max = 64) @Pattern(regexp = "[A-Za-z0-9][A-Za-z0-9._-]*") String username,
            @NotBlank @Size(min = 14, max = 72) String password) { }

    public record LoginRequest(
            @NotBlank @Size(min = 3, max = 64) @Pattern(regexp = "[A-Za-z0-9][A-Za-z0-9._-]*") String username,
            @NotBlank @Size(max = 72) String password) { }

    public record CreateUserRequest(
            @NotBlank @Size(min = 3, max = 64) @Pattern(regexp = "[A-Za-z0-9][A-Za-z0-9._-]*") String username,
            @NotBlank @Size(min = 14, max = 72) String password,
            @NotNull LabRole role) { }

    public record UserResponse(UUID id, String username, LabRole role) {
        static UserResponse from(LabIdentity user) {
            return new UserResponse(user.id(), user.username(), user.role());
        }
    }

    public record AccessTokenResponse(String accessToken, String tokenType, long expiresInSeconds, UserResponse user) { }
}
