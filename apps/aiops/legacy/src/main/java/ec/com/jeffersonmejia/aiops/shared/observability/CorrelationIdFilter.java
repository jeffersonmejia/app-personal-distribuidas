package ec.com.jeffersonmejia.aiops.shared.observability;

import java.io.IOException;
import java.util.UUID;
import java.util.regex.Pattern;

import org.slf4j.MDC;
import org.springframework.http.HttpStatus;
import org.springframework.http.ProblemDetail;
import org.springframework.http.MediaType;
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
    private static final Pattern UUID_PATTERN = Pattern.compile(
            "(?i)^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$");

    private final ObjectMapper objectMapper;

    public CorrelationIdFilter(ObjectMapper objectMapper) {
        this.objectMapper = objectMapper;
    }

    @Override
    protected void doFilterInternal(
            HttpServletRequest request,
            HttpServletResponse response,
            FilterChain filterChain) throws ServletException, IOException {
        var suppliedId = request.getHeader(HEADER_NAME);
        var correlationId = suppliedId == null ? UUID.randomUUID().toString() : suppliedId;

        if (!UUID_PATTERN.matcher(correlationId).matches()) {
            writeInvalidCorrelationId(response);
            return;
        }

        MDC.put(MDC_KEY, correlationId);
        response.setHeader(HEADER_NAME, correlationId);
        try {
            filterChain.doFilter(request, response);
        } finally {
            MDC.remove(MDC_KEY);
        }
    }

    private void writeInvalidCorrelationId(HttpServletResponse response) throws IOException {
        var correlationId = UUID.randomUUID().toString();
        var problem = ProblemDetail.forStatusAndDetail(
                HttpStatus.BAD_REQUEST, "X-Correlation-Id must contain a UUID.");
        problem.setTitle("Invalid correlation identifier");
        problem.setProperty("code", "INVALID_CORRELATION_ID");
        problem.setProperty("correlationId", correlationId);

        response.setStatus(HttpStatus.BAD_REQUEST.value());
        response.setContentType(MediaType.APPLICATION_PROBLEM_JSON_VALUE);
        response.setHeader(HEADER_NAME, correlationId);
        objectMapper.writeValue(response.getOutputStream(), problem);
    }
}
