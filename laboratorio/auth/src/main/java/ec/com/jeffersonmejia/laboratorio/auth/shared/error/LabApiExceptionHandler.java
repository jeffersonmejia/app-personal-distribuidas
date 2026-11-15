package ec.com.jeffersonmejia.laboratorio.auth.shared.error;

import ec.com.jeffersonmejia.laboratorio.auth.features.identity.application.services.BootstrapAlreadyUsedException;
import ec.com.jeffersonmejia.laboratorio.auth.features.identity.application.services.BootstrapRejectedException;
import ec.com.jeffersonmejia.laboratorio.auth.features.identity.application.services.InvalidCredentialsException;
import ec.com.jeffersonmejia.laboratorio.auth.features.identity.application.services.UserAlreadyExistsException;
import ec.com.jeffersonmejia.laboratorio.auth.shared.observability.CorrelationIdFilter;
import org.slf4j.MDC;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.http.HttpStatus;
import org.springframework.http.ProblemDetail;
import org.springframework.http.ResponseEntity;
import org.springframework.web.bind.MethodArgumentNotValidException;
import org.springframework.web.bind.annotation.ExceptionHandler;
import org.springframework.web.bind.annotation.RestControllerAdvice;

@RestControllerAdvice
public class LabApiExceptionHandler {
    private static final Logger LOGGER = LoggerFactory.getLogger(LabApiExceptionHandler.class);

    @ExceptionHandler(BootstrapRejectedException.class)
    ResponseEntity<ProblemDetail> bootstrapRejected() {
        return problem(HttpStatus.FORBIDDEN, "Bootstrap rejected", "BOOTSTRAP_REJECTED",
                "The bootstrap authorization was rejected.");
    }

    @ExceptionHandler(BootstrapAlreadyUsedException.class)
    ResponseEntity<ProblemDetail> bootstrapUsed() {
        return problem(HttpStatus.CONFLICT, "Bootstrap already used", "BOOTSTRAP_ALREADY_USED",
                "The initial administrator has already been created.");
    }

    @ExceptionHandler(UserAlreadyExistsException.class)
    ResponseEntity<ProblemDetail> duplicateUser() {
        return problem(HttpStatus.CONFLICT, "Username already exists", "USERNAME_ALREADY_EXISTS",
                "A user with the supplied username already exists.");
    }

    @ExceptionHandler(InvalidCredentialsException.class)
    ResponseEntity<ProblemDetail> invalidCredentials() {
        return problem(HttpStatus.UNAUTHORIZED, "Authentication failed", "INVALID_CREDENTIALS",
                "The supplied credentials are invalid.");
    }

    @ExceptionHandler({MethodArgumentNotValidException.class, IllegalArgumentException.class})
    ResponseEntity<ProblemDetail> invalidRequest() {
        return problem(HttpStatus.BAD_REQUEST, "Invalid request", "INVALID_REQUEST",
                "The request does not satisfy the required input constraints.");
    }

    @ExceptionHandler(Exception.class)
    ResponseEntity<ProblemDetail> unexpected(Exception exception) {
        var correlationId = MDC.get(CorrelationIdFilter.MDC_KEY);
        LOGGER.error("Unhandled laboratory auth failure type={} correlationId={}",
                exception.getClass().getName(), correlationId);
        return problem(HttpStatus.INTERNAL_SERVER_ERROR, "Internal server error", "INTERNAL_ERROR",
                "The request could not be completed.");
    }

    private ResponseEntity<ProblemDetail> problem(HttpStatus status, String title, String code, String detail) {
        var body = ProblemDetail.forStatusAndDetail(status, detail);
        body.setTitle(title);
        body.setProperty("code", code);
        body.setProperty("correlationId", MDC.get(CorrelationIdFilter.MDC_KEY));
        return ResponseEntity.status(status).body(body);
    }
}
