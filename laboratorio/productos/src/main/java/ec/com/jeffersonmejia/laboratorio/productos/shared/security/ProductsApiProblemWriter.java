package ec.com.jeffersonmejia.laboratorio.productos.shared.security;

import ec.com.jeffersonmejia.laboratorio.productos.shared.observability.ProductsCorrelationIdFilter;
import jakarta.servlet.http.HttpServletRequest;
import jakarta.servlet.http.HttpServletResponse;
import java.io.IOException;
import org.slf4j.MDC;
import org.springframework.http.HttpStatus;
import org.springframework.http.MediaType;
import org.springframework.http.ProblemDetail;
import org.springframework.stereotype.Component;
import tools.jackson.databind.ObjectMapper;

@Component
public class ProductsApiProblemWriter {
    private final ObjectMapper objectMapper;

    public ProductsApiProblemWriter(ObjectMapper objectMapper) {
        this.objectMapper = objectMapper;
    }

    public void write(HttpServletRequest request, HttpServletResponse response,
            int status, String title, String code, String detail) throws IOException {
        var problem = ProblemDetail.forStatusAndDetail(HttpStatus.valueOf(status), detail);
        problem.setTitle(title);
        problem.setInstance(java.net.URI.create(request.getRequestURI()));
        var correlationId = MDC.get(ProductsCorrelationIdFilter.MDC_KEY);
        problem.setProperty("code", code);
        problem.setProperty("correlationId", correlationId);
        response.setStatus(status);
        response.setContentType(MediaType.APPLICATION_PROBLEM_JSON_VALUE);
        response.setHeader(ProductsCorrelationIdFilter.HEADER_NAME, correlationId);
        objectMapper.writeValue(response.getOutputStream(), problem);
    }
}
