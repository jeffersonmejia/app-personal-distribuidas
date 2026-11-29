package ec.com.jeffersonmejia.laboratorio.pedidos.shared.error;

import ec.com.jeffersonmejia.laboratorio.pedidos.features.orders.application.services.IdempotencyConflictException;
import ec.com.jeffersonmejia.laboratorio.pedidos.features.orders.application.services.InvalidOrderException;
import ec.com.jeffersonmejia.laboratorio.pedidos.features.orders.application.services.OrderNotFoundException;
import ec.com.jeffersonmejia.laboratorio.pedidos.features.orders.application.services.ProductUnavailableException;
import ec.com.jeffersonmejia.laboratorio.pedidos.features.orders.application.services.ProductsServiceUnavailableException;
import ec.com.jeffersonmejia.laboratorio.pedidos.shared.observability.OrdersCorrelationIdFilter;
import jakarta.servlet.http.HttpServletRequest;
import java.net.URI;
import java.util.UUID;
import org.springframework.http.HttpStatus;
import org.springframework.http.ProblemDetail;
import org.springframework.web.bind.MethodArgumentNotValidException;
import org.springframework.web.bind.annotation.ExceptionHandler;
import org.springframework.web.bind.annotation.RestControllerAdvice;
import org.springframework.web.method.annotation.HandlerMethodValidationException;

@RestControllerAdvice
@org.springframework.core.annotation.Order(org.springframework.core.Ordered.HIGHEST_PRECEDENCE)
public class OrdersExceptionHandler {
    @ExceptionHandler({ MethodArgumentNotValidException.class, HandlerMethodValidationException.class,
            org.springframework.http.converter.HttpMessageNotReadableException.class,
            org.springframework.web.method.annotation.MethodArgumentTypeMismatchException.class,
            org.springframework.web.bind.MissingRequestHeaderException.class,
            jakarta.validation.ConstraintViolationException.class })
    ProblemDetail invalidRequest(Exception exception, HttpServletRequest request) {
        return problem(HttpStatus.BAD_REQUEST, "Invalid request", "INVALID_REQUEST",
                "The request contains invalid or missing values.", request);
    }

    @ExceptionHandler(InvalidOrderException.class)
    ProblemDetail invalidOrder(InvalidOrderException exception, HttpServletRequest request) {
        return problem(HttpStatus.UNPROCESSABLE_ENTITY, "Order cannot be accepted", "ORDER_INVALID",
                exception.getMessage(), request);
    }

    @ExceptionHandler(ProductUnavailableException.class)
    ProblemDetail unavailableProduct(ProductUnavailableException exception, HttpServletRequest request) {
        return problem(HttpStatus.NOT_FOUND, "Product unavailable", "PRODUCT_UNAVAILABLE",
                exception.getMessage(), request);
    }

    @ExceptionHandler(ProductsServiceUnavailableException.class)
    ProblemDetail productsUnavailable(ProductsServiceUnavailableException exception, HttpServletRequest request) {
        return problem(HttpStatus.SERVICE_UNAVAILABLE, "Product catalog unavailable", "PRODUCTS_UNAVAILABLE",
                "The product catalog could not validate the requested order. No order was saved.", request);
    }

    @ExceptionHandler(IdempotencyConflictException.class)
    ProblemDetail idempotencyConflict(IdempotencyConflictException exception, HttpServletRequest request) {
        return problem(HttpStatus.CONFLICT, "Idempotency key conflict", "IDEMPOTENCY_KEY_REUSED",
                exception.getMessage(), request);
    }

    @ExceptionHandler(OrderNotFoundException.class)
    ProblemDetail orderNotFound(OrderNotFoundException exception, HttpServletRequest request) {
        return problem(HttpStatus.NOT_FOUND, "Order not found", "ORDER_NOT_FOUND",
                exception.getMessage(), request);
    }

    private ProblemDetail problem(HttpStatus status, String title, String code, String detail,
            HttpServletRequest request) {
        var correlationId = request.getAttribute(OrdersCorrelationIdFilter.REQUEST_ATTRIBUTE)
                instanceof UUID value ? value : UUID.randomUUID();
        var problem = ProblemDetail.forStatusAndDetail(status, detail);
        problem.setTitle(title);
        problem.setInstance(URI.create(request.getRequestURI()));
        problem.setProperty("code", code);
        problem.setProperty("correlationId", correlationId);
        return problem;
    }
}
