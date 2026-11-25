package ec.com.jeffersonmejia.aiops.shared.error;

import org.slf4j.MDC;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.http.HttpStatus;
import org.springframework.http.ProblemDetail;
import org.springframework.http.ResponseEntity;
import org.springframework.web.bind.MethodArgumentNotValidException;
import org.springframework.web.method.annotation.HandlerMethodValidationException;
import org.springframework.web.bind.annotation.ExceptionHandler;
import org.springframework.web.bind.annotation.RestControllerAdvice;
import ec.com.jeffersonmejia.aiops.features.auth.application.services.BootstrapAlreadyUsedException;
import ec.com.jeffersonmejia.aiops.features.auth.application.services.BootstrapRejectedException;
import ec.com.jeffersonmejia.aiops.features.auth.application.services.BootstrapUnavailableException;
import ec.com.jeffersonmejia.aiops.features.auth.application.services.InvalidCredentialsException;
import ec.com.jeffersonmejia.aiops.features.auth.application.services.InvalidRefreshTokenException;
import ec.com.jeffersonmejia.aiops.features.auth.application.services.LastActiveAdministratorException;
import ec.com.jeffersonmejia.aiops.features.auth.application.services.ManagedUserNotFoundException;
import ec.com.jeffersonmejia.aiops.features.auth.application.services.UserAlreadyExistsException;

import ec.com.jeffersonmejia.aiops.shared.observability.CorrelationIdFilter;

@RestControllerAdvice
public class ApiExceptionHandler {

    private static final Logger LOGGER = LoggerFactory.getLogger(ApiExceptionHandler.class);

    @ExceptionHandler(BootstrapRejectedException.class)
    ResponseEntity<ProblemDetail> handleBootstrapRejected(BootstrapRejectedException exception) {
        return problem(HttpStatus.FORBIDDEN, "Bootstrap rejected", "BOOTSTRAP_REJECTED",
                "The bootstrap authorization was rejected.");
    }

    @ExceptionHandler(BootstrapUnavailableException.class)
    ResponseEntity<ProblemDetail> handleBootstrapUnavailable(BootstrapUnavailableException exception) {
        return problem(HttpStatus.SERVICE_UNAVAILABLE, "Bootstrap unavailable", "BOOTSTRAP_UNAVAILABLE",
                "Bootstrap authorization is not configured.");
    }

    @ExceptionHandler(BootstrapAlreadyUsedException.class)
    ResponseEntity<ProblemDetail> handleBootstrapAlreadyUsed(BootstrapAlreadyUsedException exception) {
        return problem(HttpStatus.CONFLICT, "Bootstrap already used", "BOOTSTRAP_ALREADY_USED",
                "The initial administrator has already been created.");
    }

    @ExceptionHandler(UserAlreadyExistsException.class)
    ResponseEntity<ProblemDetail> handleUserAlreadyExists(UserAlreadyExistsException exception) {
        return problem(HttpStatus.CONFLICT, "Username already exists", "USERNAME_ALREADY_EXISTS",
                "A user with the supplied username already exists.");
    }

    @ExceptionHandler(ManagedUserNotFoundException.class)
    ResponseEntity<ProblemDetail> handleManagedUserNotFound(ManagedUserNotFoundException exception) {
        return problem(HttpStatus.NOT_FOUND, "User not found", "USER_NOT_FOUND",
                "The requested user does not exist.");
    }

    @ExceptionHandler(LastActiveAdministratorException.class)
    ResponseEntity<ProblemDetail> handleLastActiveAdministrator(LastActiveAdministratorException exception) {
        return problem(HttpStatus.CONFLICT, "Last administrator is protected", "LAST_ADMINISTRATOR_PROTECTED",
                "The last active administrator cannot be deactivated.");
    }

    @ExceptionHandler({InvalidCredentialsException.class, InvalidRefreshTokenException.class})
    ResponseEntity<ProblemDetail> handleInvalidAuthentication(Exception exception) {
        return problem(HttpStatus.UNAUTHORIZED, "Authentication failed", "INVALID_AUTHENTICATION",
                "The supplied credentials or refresh token are invalid.");
    }

    @ExceptionHandler({MethodArgumentNotValidException.class, HandlerMethodValidationException.class,
            IllegalArgumentException.class})
    ResponseEntity<ProblemDetail> handleInvalidRequest(Exception exception) {
        return problem(HttpStatus.BAD_REQUEST, "Invalid request", "INVALID_REQUEST",
                "The request does not satisfy the required input constraints.");
    }

    @ExceptionHandler(Exception.class)
    ResponseEntity<ProblemDetail> handleUnexpectedException(Exception exception) {
        var problem = ProblemDetail.forStatusAndDetail(
                HttpStatus.INTERNAL_SERVER_ERROR,
                "The request could not be completed.");
        problem.setTitle("Internal server error");
        problem.setProperty("code", "INTERNAL_ERROR");
        var correlationId = MDC.get(CorrelationIdFilter.MDC_KEY);
        problem.setProperty("correlationId", correlationId);
        LOGGER.error("Unhandled request failure type={} correlationId={}",
                exception.getClass().getName(), correlationId);
        return ResponseEntity.status(HttpStatus.INTERNAL_SERVER_ERROR).body(problem);
    }

    private ResponseEntity<ProblemDetail> problem(
            HttpStatus status, String title, String code, String detail) {
        var problem = ProblemDetail.forStatusAndDetail(status, detail);
        problem.setTitle(title);
        problem.setProperty("code", code);
        problem.setProperty("correlationId", MDC.get(CorrelationIdFilter.MDC_KEY));
        return ResponseEntity.status(status).body(problem);
    }
}
