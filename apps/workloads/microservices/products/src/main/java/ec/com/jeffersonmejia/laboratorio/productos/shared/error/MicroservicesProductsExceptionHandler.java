package ec.com.jeffersonmejia.laboratorio.productos.shared.error;

import ec.com.jeffersonmejia.laboratorio.productos.features.catalog.application.services.ProductNotFoundException;
import ec.com.jeffersonmejia.laboratorio.productos.shared.observability.ProductsCorrelationIdFilter;
import java.net.URI;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.slf4j.MDC;
import org.springframework.http.HttpStatus;
import org.springframework.http.ProblemDetail;
import org.springframework.http.ResponseEntity;
import org.springframework.http.converter.HttpMessageNotReadableException;
import org.springframework.web.bind.MethodArgumentNotValidException;
import org.springframework.web.bind.annotation.ExceptionHandler;
import org.springframework.web.bind.annotation.RestControllerAdvice;
import org.springframework.web.method.annotation.MethodArgumentTypeMismatchException;
import jakarta.validation.ConstraintViolationException;

@RestControllerAdvice
public class MicroservicesProductsExceptionHandler {
    private static final Logger LOGGER = LoggerFactory.getLogger(MicroservicesProductsExceptionHandler.class);

    @ExceptionHandler(ProductNotFoundException.class)
    ResponseEntity<ProblemDetail> productNotFound(Exception exception) {
        return problem(HttpStatus.NOT_FOUND, "Product not found", "PRODUCT_NOT_FOUND",
                "The requested product does not exist or is inactive.");
    }

    @ExceptionHandler({IllegalArgumentException.class, ConstraintViolationException.class,
            MethodArgumentNotValidException.class, MethodArgumentTypeMismatchException.class,
            HttpMessageNotReadableException.class})
    ResponseEntity<ProblemDetail> invalidRequest(Exception exception) {
        return problem(HttpStatus.BAD_REQUEST, "Invalid request", "INVALID_REQUEST",
                "The request does not satisfy the required input constraints.");
    }

    @ExceptionHandler(Exception.class)
    ResponseEntity<ProblemDetail> unexpected(Exception exception) {
        LOGGER.error("Unhandled microservices products failure type={} correlationId={}",
                exception.getClass().getName(), MDC.get(ProductsCorrelationIdFilter.MDC_KEY));
        return problem(HttpStatus.INTERNAL_SERVER_ERROR, "Internal server error", "INTERNAL_ERROR",
                "The request could not be completed.");
    }

    private ResponseEntity<ProblemDetail> problem(HttpStatus status, String title, String code, String detail) {
        var body = ProblemDetail.forStatusAndDetail(status, detail);
        body.setTitle(title);
        body.setInstance(URI.create("/api/v1/products"));
        body.setProperty("code", code);
        body.setProperty("correlationId", MDC.get(ProductsCorrelationIdFilter.MDC_KEY));
        return ResponseEntity.status(status).body(body);
    }
}
