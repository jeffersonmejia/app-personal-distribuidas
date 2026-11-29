package lab.shared.error;
import lab.features.identity.application.services.BootstrapAlreadyUsedException;
import lab.features.identity.application.services.BootstrapRejectedException;
import lab.features.identity.application.services.InvalidCredentialsException;
import lab.features.identity.application.services.UserAlreadyExistsException;
import lab.shared.observability.CorrelationContext;

import jakarta.enterprise.context.ApplicationScoped;
import jakarta.inject.Inject;
import jakarta.validation.ConstraintViolationException;
import jakarta.ws.rs.WebApplicationException;
import jakarta.ws.rs.core.Context;
import jakarta.ws.rs.core.MediaType;
import jakarta.ws.rs.core.Response;
import jakarta.ws.rs.core.UriInfo;
import jakarta.ws.rs.ext.ExceptionMapper;
import jakarta.ws.rs.ext.Provider;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;

@Provider
@ApplicationScoped
public class LabApiExceptionHandler implements ExceptionMapper<Exception> {
    private static final Logger LOGGER = LoggerFactory.getLogger(LabApiExceptionHandler.class);
    @Inject CorrelationContext correlation;
    @Context UriInfo uriInfo;

    @Override
    public Response toResponse(Exception exception) {
        int status;
        String title;
        String code;
        String detail;
        if (exception instanceof BootstrapRejectedException) {
            status = 403; title = "Bootstrap rejected"; code = "BOOTSTRAP_REJECTED";
            detail = "The bootstrap authorization was rejected.";
        } else if (exception instanceof BootstrapAlreadyUsedException) {
            status = 409; title = "Bootstrap already used"; code = "BOOTSTRAP_ALREADY_USED";
            detail = "The initial administrator has already been created.";
        } else if (exception instanceof UserAlreadyExistsException) {
            status = 409; title = "Username already exists"; code = "USERNAME_ALREADY_EXISTS";
            detail = "A user with the supplied username already exists.";
        } else if (exception instanceof InvalidCredentialsException) {
            status = 401; title = "Authentication failed"; code = "INVALID_CREDENTIALS";
            detail = "The supplied credentials are invalid.";
        } else if (exception instanceof IllegalArgumentException || exception instanceof ConstraintViolationException) {
            status = 400; title = "Invalid request"; code = "INVALID_REQUEST";
            detail = "The request does not satisfy the required input constraints.";
        } else if (exception instanceof WebApplicationException webException) {
            status = webException.getResponse().getStatus();
            title = status == 404 ? "Not found" : "Request failed";
            code = status == 404 ? "NOT_FOUND" : "HTTP_ERROR";
            detail = status == 404 ? "The requested resource was not found." : "The request could not be completed.";
        } else {
            status = 500; title = "Internal server error"; code = "INTERNAL_ERROR";
            detail = "The request could not be completed.";
            LOGGER.error("Unhandled microservices auth failure type={} correlationId={}",
                    exception.getClass().getName(), correlation.id());
        }
        var id = correlation.id();
        var problem = new ApiProblem("about:blank", title, status, detail,
                uriInfo == null ? null : uriInfo.getRequestUri().getPath(), code, id);
        var response = Response.status(status).type(MediaType.valueOf("application/problem+json"));
        if (id != null) response.header("X-Correlation-Id", id.toString());
        return response.entity(problem).build();
    }
}
