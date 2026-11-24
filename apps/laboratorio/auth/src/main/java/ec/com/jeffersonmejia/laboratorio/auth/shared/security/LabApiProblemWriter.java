package ec.com.jeffersonmejia.laboratorio.auth.shared.security;

import java.io.IOException;
import org.slf4j.MDC;
import org.springframework.http.HttpStatus;
import org.springframework.http.MediaType;
import org.springframework.http.ProblemDetail;
import org.springframework.stereotype.Component;
import ec.com.jeffersonmejia.laboratorio.auth.shared.observability.CorrelationIdFilter;
import jakarta.servlet.http.HttpServletRequest;
import jakarta.servlet.http.HttpServletResponse;
import tools.jackson.databind.ObjectMapper;

@Component
public class LabApiProblemWriter {
    private final ObjectMapper objectMapper;
    public LabApiProblemWriter(ObjectMapper objectMapper) { this.objectMapper = objectMapper; }

    public void write(HttpServletRequest request, HttpServletResponse response, int status,
            String title, String code, String detail) throws IOException {
        var problem = ProblemDetail.forStatusAndDetail(HttpStatus.valueOf(status), detail);
        problem.setTitle(title);
        problem.setInstance(java.net.URI.create(request.getRequestURI()));
        var id = MDC.get(CorrelationIdFilter.MDC_KEY);
        problem.setProperty("code", code);
        problem.setProperty("correlationId", id);
        response.setStatus(status);
        response.setContentType(MediaType.APPLICATION_PROBLEM_JSON_VALUE);
        response.setHeader(CorrelationIdFilter.HEADER_NAME, id);
        objectMapper.writeValue(response.getOutputStream(), problem);
    }
}
