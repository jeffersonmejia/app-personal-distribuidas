package lab.shared.observability;
import lab.shared.error.ApiProblem;

import jakarta.annotation.Priority;
import jakarta.inject.Inject;
import jakarta.ws.rs.Priorities;
import jakarta.ws.rs.container.ContainerRequestContext;
import jakarta.ws.rs.container.ContainerRequestFilter;
import jakarta.ws.rs.container.ContainerResponseContext;
import jakarta.ws.rs.container.ContainerResponseFilter;
import jakarta.ws.rs.core.MediaType;
import jakarta.ws.rs.core.Response;
import jakarta.ws.rs.ext.Provider;
import jakarta.ws.rs.container.PreMatching;
import java.io.IOException;
import java.util.UUID;
import org.slf4j.MDC;

@Provider
@PreMatching
@Priority(Priorities.AUTHENTICATION - 100)
public class CorrelationIdFilter implements ContainerRequestFilter, ContainerResponseFilter {
    public static final String HEADER_NAME = "X-Correlation-Id";
    public static final String REQUEST_START = "labAuthRequestStartNanos";
    @Inject CorrelationContext correlation;

    @Override
    public void filter(ContainerRequestContext request) throws IOException {
        String raw = request.getHeaderString(HEADER_NAME);
        UUID id;
        try {
            id = raw == null ? UUID.randomUUID() : UUID.fromString(raw);
        } catch (IllegalArgumentException exception) {
            id = UUID.randomUUID();
            correlation.id(id);
            MDC.put("correlationId", id.toString());
            request.abortWith(problem(400, "Invalid correlation identifier", "INVALID_CORRELATION_ID",
                    "X-Correlation-Id must contain a UUID.", request.getUriInfo().getRequestUri().getPath(), id));
            return;
        }
        correlation.id(id);
        MDC.put("correlationId", id.toString());
        request.setProperty(REQUEST_START, System.nanoTime());
    }

    @Override
    public void filter(ContainerRequestContext request, ContainerResponseContext response) throws IOException {
        UUID id = correlation.id();
        if (id != null) response.getHeaders().putSingle(HEADER_NAME, id.toString());
        if ((response.getStatus() == 401 || response.getStatus() == 403)
                && !(response.getEntity() instanceof ApiProblem)) {
            boolean unauthorized = response.getStatus() == 401;
            response.setEntity(new ApiProblem("about:blank",
                    unauthorized ? "Authentication required" : "Access denied", response.getStatus(),
                    unauthorized ? "A valid microservices access token is required."
                            : "The actor is not allowed to perform this operation.",
                    request.getUriInfo().getRequestUri().getPath(),
                    unauthorized ? "AUTHENTICATION_REQUIRED" : "ACCESS_DENIED", id));
            response.getHeaders().putSingle("Content-Type", MediaType.valueOf("application/problem+json"));
        }
        MDC.remove("correlationId");
    }

    private Response problem(int status, String title, String code, String detail, String path, UUID id) {
        return Response.status(status).type("application/problem+json")
                .header(HEADER_NAME, id.toString())
                .entity(new ApiProblem("about:blank", title, status, detail, path, code, id)).build();
    }
}
