package ec.com.jeffersonmejia.aiops.shared.error;

import org.slf4j.MDC;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.http.HttpStatus;
import org.springframework.http.ProblemDetail;
import org.springframework.http.ResponseEntity;
import org.springframework.web.bind.annotation.ExceptionHandler;
import org.springframework.web.bind.annotation.RestControllerAdvice;

import ec.com.jeffersonmejia.aiops.shared.observability.CorrelationIdFilter;

@RestControllerAdvice
public class ApiExceptionHandler {

    private static final Logger LOGGER = LoggerFactory.getLogger(ApiExceptionHandler.class);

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
}
