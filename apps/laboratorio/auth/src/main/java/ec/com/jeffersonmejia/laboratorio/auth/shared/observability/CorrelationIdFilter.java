package ec.com.jeffersonmejia.laboratorio.auth.shared.observability;

import java.io.IOException;
import java.util.UUID;
import org.slf4j.MDC;
import org.springframework.http.HttpStatus;
import org.springframework.http.MediaType;
import org.springframework.http.ProblemDetail;
import org.springframework.stereotype.Component;
import org.springframework.web.filter.OncePerRequestFilter;
import jakarta.servlet.FilterChain;
import jakarta.servlet.ServletException;
import jakarta.servlet.http.HttpServletRequest;
import jakarta.servlet.http.HttpServletResponse;
import tools.jackson.databind.ObjectMapper;

@Component
public class CorrelationIdFilter extends OncePerRequestFilter {
    public static final String HEADER_NAME = "X-Correlation-Id";
    public static final String MDC_KEY = "correlationId";
    public static final String REQUEST_ATTRIBUTE = "correlationId";
    private final ObjectMapper objectMapper;

    public CorrelationIdFilter(ObjectMapper objectMapper) { this.objectMapper = objectMapper; }

    @Override
    protected void doFilterInternal(HttpServletRequest request, HttpServletResponse response, FilterChain chain)
            throws ServletException, IOException {
        var raw = request.getHeader(HEADER_NAME);
        final UUID correlationId;
        try {
            correlationId = raw == null ? UUID.randomUUID() : UUID.fromString(raw);
        } catch (IllegalArgumentException exception) {
            writeInvalidCorrelationId(response);
            return;
        }
        MDC.put(MDC_KEY, correlationId.toString());
        request.setAttribute(REQUEST_ATTRIBUTE, correlationId);
        response.setHeader(HEADER_NAME, correlationId.toString());
        try {
            chain.doFilter(request, response);
        } finally {
            MDC.remove(MDC_KEY);
        }
    }

    private void writeInvalidCorrelationId(HttpServletResponse response) throws IOException {
        var id = UUID.randomUUID();
        var problem = ProblemDetail.forStatusAndDetail(HttpStatus.BAD_REQUEST, "X-Correlation-Id must contain a UUID.");
        problem.setTitle("Invalid correlation identifier");
        problem.setProperty("code", "INVALID_CORRELATION_ID");
        problem.setProperty("correlationId", id);
        response.setStatus(400);
        response.setContentType(MediaType.APPLICATION_PROBLEM_JSON_VALUE);
        response.setHeader(HEADER_NAME, id.toString());
        objectMapper.writeValue(response.getOutputStream(), problem);
    }
}
