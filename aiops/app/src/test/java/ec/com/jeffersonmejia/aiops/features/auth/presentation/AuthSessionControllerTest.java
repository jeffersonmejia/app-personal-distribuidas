package ec.com.jeffersonmejia.aiops.features.auth.presentation;

import static org.assertj.core.api.Assertions.assertThat;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.get;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.post;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.delete;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.jsonPath;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.status;

import jakarta.servlet.http.Cookie;
import java.util.UUID;
import java.util.regex.Pattern;
import org.junit.jupiter.api.AfterEach;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.boot.webmvc.test.autoconfigure.AutoConfigureMockMvc;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.test.context.ActiveProfiles;
import org.springframework.test.web.servlet.MockMvc;
import org.springframework.test.web.servlet.MvcResult;

@SpringBootTest
@AutoConfigureMockMvc
@ActiveProfiles("test")
class AuthSessionControllerTest {

    private static final String BOOTSTRAP_SECRET = "test-only-bootstrap-key-DO-NOT-use-in-production";
    private static final String USERNAME = "First.Admin";
    private static final String PASSWORD = "correct-horse-battery";

    @Autowired
    private MockMvc mockMvc;

    @Autowired
    private JdbcTemplate jdbcTemplate;

    @AfterEach
    void clearAuthState() {
        jdbcTemplate.update("DELETE FROM aiops.refresh_tokens");
        jdbcTemplate.update("DELETE FROM aiops.audit_events");
        jdbcTemplate.update("DELETE FROM aiops.aiops_users");
        jdbcTemplate.update("UPDATE aiops.auth_bootstrap_guard SET consumed = FALSE WHERE id = 1");
    }

    @Test
    void loginReturnsFifteenMinuteAccessJwtAndHttpOnlyRefreshCookie() throws Exception {
        bootstrapAdmin();
        var csrf = csrfToken();
        var login = performLogin(csrf);
        login.andExpect(status().isOk())
                .andExpect(jsonPath("$.tokenType").value("Bearer"))
                .andExpect(jsonPath("$.expiresInSeconds").value(900))
                .andExpect(jsonPath("$.username").value(USERNAME))
                .andExpect(jsonPath("$.role").value("ADMIN"))
                .andExpect(jsonPath("$.refreshToken").doesNotExist());

        var response = login.andReturn().getResponse();
        var accessToken = response.getContentAsString().contains("accessToken")
                ? jsonString(response.getContentAsString(), "accessToken")
                : "";
        var refreshCookie = cookieValue(response.getHeaders("Set-Cookie"), "aiops_refresh");
        assertThat(accessToken).contains(".");
        assertThat(refreshCookie).hasSizeGreaterThanOrEqualTo(40);
        var cookieHeader = response.getHeader("Set-Cookie");
        assertThat(cookieHeader).contains("HttpOnly", "Secure", "SameSite=Strict", "Path=/api/v1/auth");

        mockMvc.perform(get("/api/v1/auth/me").header("Authorization", "Bearer " + accessToken))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.id").isNotEmpty())
                .andExpect(jsonPath("$.username").value(USERNAME))
                .andExpect(jsonPath("$.role").value("ADMIN"));

        assertThat(jdbcTemplate.queryForObject(
                "SELECT COUNT(*) FROM aiops.audit_events WHERE event_type = 'AIOPS_LOGIN_SUCCEEDED'",
                Integer.class)).isEqualTo(1);
    }

    @Test
    void refreshRotatesTokenAndReuseRevokesTheWholeFamily() throws Exception {
        bootstrapAdmin();
        var csrf = csrfToken();
        var login = performLogin(csrf).andExpect(status().isOk()).andReturn();
        var oldRefreshToken = cookieValue(login.getResponse().getHeaders("Set-Cookie"), "aiops_refresh");

        var rotated = performRefresh(csrf, oldRefreshToken).andExpect(status().isOk()).andReturn();
        var newRefreshToken = cookieValue(rotated.getResponse().getHeaders("Set-Cookie"), "aiops_refresh");
        assertThat(newRefreshToken).isNotEqualTo(oldRefreshToken);
        assertThat(jdbcTemplate.queryForObject(
                "SELECT COUNT(*) FROM aiops.refresh_tokens WHERE consumed_at IS NOT NULL", Integer.class))
                .isEqualTo(1);

        performRefresh(csrf, oldRefreshToken)
                .andExpect(status().isUnauthorized())
                .andExpect(jsonPath("$.code").value("INVALID_AUTHENTICATION"));
        performRefresh(csrf, newRefreshToken)
                .andExpect(status().isUnauthorized())
                .andExpect(jsonPath("$.code").value("INVALID_AUTHENTICATION"));

        assertThat(jdbcTemplate.queryForObject(
                "SELECT COUNT(*) FROM aiops.refresh_tokens WHERE revoked_at IS NOT NULL", Integer.class))
                .isEqualTo(2);
        assertThat(jdbcTemplate.queryForObject(
                "SELECT COUNT(*) FROM aiops.audit_events WHERE event_type = 'AIOPS_REFRESH_REUSE_DETECTED'",
                Integer.class)).isEqualTo(1);
    }

    @Test
    void loginRequiresValidCsrfTokenAndRejectsWrongCredentialsUniformly() throws Exception {
        bootstrapAdmin();
        var body = """
                {"username":"%s","password":"%s"}
                """.formatted(USERNAME, PASSWORD);
        mockMvc.perform(post("/api/v1/auth/login")
                        .header("X-Correlation-Id", UUID.randomUUID())
                        .contentType("application/json")
                        .content(body))
                .andExpect(status().isForbidden());

        var csrf = csrfToken();
        var invalidBody = """
                {"username":"%s","password":"incorrect-password-value"}
                """.formatted(USERNAME);
        mockMvc.perform(post("/api/v1/auth/login")
                        .cookie(new Cookie("XSRF-TOKEN", csrf.cookieToken()))
                        .header("X-CSRF-TOKEN", csrf.requestToken())
                        .header("X-Correlation-Id", UUID.randomUUID())
                        .contentType("application/json")
                        .content(invalidBody))
                .andExpect(status().isUnauthorized())
                .andExpect(jsonPath("$.code").value("INVALID_AUTHENTICATION"));
    }

    @Test
    void logoutRevokesRefreshTokenFamily() throws Exception {
        bootstrapAdmin();
        var csrf = csrfToken();
        var login = performLogin(csrf).andExpect(status().isOk()).andReturn();
        var refreshToken = cookieValue(login.getResponse().getHeaders("Set-Cookie"), "aiops_refresh");
        mockMvc.perform(post("/api/v1/auth/logout")
                        .cookie(new Cookie("XSRF-TOKEN", csrf.cookieToken()), new Cookie("aiops_refresh", refreshToken))
                        .header("X-CSRF-TOKEN", csrf.requestToken())
                        .header("X-Correlation-Id", UUID.randomUUID()))
                .andExpect(status().isNoContent());
        assertThat(jdbcTemplate.queryForObject(
                "SELECT COUNT(*) FROM aiops.refresh_tokens WHERE revoked_at IS NOT NULL", Integer.class))
                .isEqualTo(1);
    }

    @Test
    void administratorCanCreateUsersButCannotRemoveTheLastActiveAdministrator() throws Exception {
        bootstrapAdmin();
        var csrf = csrfToken();
        var login = performLogin(csrf).andExpect(status().isOk()).andReturn();
        var adminAccessToken = jsonString(login.getResponse().getContentAsString(), "accessToken");
        var adminId = UUID.fromString(jsonString(login.getResponse().getContentAsString(), "userId"));

        var created = mockMvc.perform(post("/api/v1/auth/users")
                        .cookie(new Cookie("XSRF-TOKEN", csrf.cookieToken()))
                        .header("X-CSRF-TOKEN", csrf.requestToken())
                        .header("X-Correlation-Id", UUID.randomUUID())
                        .header("Authorization", "Bearer " + adminAccessToken)
                        .contentType("application/json")
                        .content("""
                                {"username":"backup-admin","password":"another-strong-password","role":"ADMIN"}
                                """))
                .andExpect(status().isCreated())
                .andExpect(jsonPath("$.active").value(true))
                .andReturn();
        var secondAdminId = UUID.fromString(jsonString(created.getResponse().getContentAsString(), "id"));
        var secondAdminLogin = mockMvc.perform(post("/api/v1/auth/login")
                        .cookie(new Cookie("XSRF-TOKEN", csrf.cookieToken()))
                        .header("X-CSRF-TOKEN", csrf.requestToken())
                        .header("X-Correlation-Id", UUID.randomUUID())
                        .contentType("application/json")
                        .content("""
                                {"username":"backup-admin","password":"another-strong-password"}
                                """))
                .andExpect(status().isOk()).andReturn();
        var secondAdminAccessToken = jsonString(secondAdminLogin.getResponse().getContentAsString(), "accessToken");

        mockMvc.perform(delete("/api/v1/auth/users/{id}", adminId)
                        .cookie(new Cookie("XSRF-TOKEN", csrf.cookieToken()))
                        .header("X-CSRF-TOKEN", csrf.requestToken())
                        .header("X-Correlation-Id", UUID.randomUUID())
                        .header("Authorization", "Bearer " + adminAccessToken))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.active").value(false));

        mockMvc.perform(get("/api/v1/auth/me").header("Authorization", "Bearer " + adminAccessToken))
                .andExpect(status().isUnauthorized());

        mockMvc.perform(delete("/api/v1/auth/users/{id}", secondAdminId)
                        .cookie(new Cookie("XSRF-TOKEN", csrf.cookieToken()))
                        .header("X-CSRF-TOKEN", csrf.requestToken())
                        .header("X-Correlation-Id", UUID.randomUUID())
                        .header("Authorization", "Bearer " + secondAdminAccessToken))
                .andExpect(status().isConflict())
                .andExpect(jsonPath("$.code").value("LAST_ADMINISTRATOR_PROTECTED"));
        mockMvc.perform(get("/api/v1/auth/me").header("Authorization", "Bearer " + secondAdminAccessToken))
                .andExpect(status().isOk());

        assertThat(jdbcTemplate.queryForObject(
                "SELECT COUNT(*) FROM aiops.aiops_users WHERE role='ADMIN' AND active=TRUE", Integer.class))
                .isEqualTo(1);
        assertThat(jdbcTemplate.queryForObject(
                "SELECT COUNT(*) FROM aiops.audit_events WHERE event_type='AIOPS_USER_CREATED'", Integer.class))
                .isEqualTo(1);
    }

    @Test
    void operatorCannotUseAdministratorEndpointsAndDeactivationRevokesItsSessions() throws Exception {
        bootstrapAdmin();
        var csrf = csrfToken();
        var adminLogin = performLogin(csrf).andExpect(status().isOk()).andReturn();
        var adminAccessToken = jsonString(adminLogin.getResponse().getContentAsString(), "accessToken");
        var operatorCreated = mockMvc.perform(post("/api/v1/auth/users")
                        .cookie(new Cookie("XSRF-TOKEN", csrf.cookieToken()))
                        .header("X-CSRF-TOKEN", csrf.requestToken())
                        .header("X-Correlation-Id", UUID.randomUUID())
                        .header("Authorization", "Bearer " + adminAccessToken)
                        .contentType("application/json")
                        .content("""
                                {"username":"operator-user","password":"operator-strong-password","role":"OPERADOR"}
                                """))
                .andExpect(status().isCreated())
                .andReturn();
        var operatorId = UUID.fromString(jsonString(operatorCreated.getResponse().getContentAsString(), "id"));
        var operatorLogin = mockMvc.perform(post("/api/v1/auth/login")
                        .cookie(new Cookie("XSRF-TOKEN", csrf.cookieToken()))
                        .header("X-CSRF-TOKEN", csrf.requestToken())
                        .header("X-Correlation-Id", UUID.randomUUID())
                        .contentType("application/json")
                        .content("""
                                {"username":"operator-user","password":"operator-strong-password"}
                                """))
                .andExpect(status().isOk()).andReturn();
        var operatorAccessToken = jsonString(operatorLogin.getResponse().getContentAsString(), "accessToken");
        var operatorRefreshToken = cookieValue(operatorLogin.getResponse().getHeaders("Set-Cookie"), "aiops_refresh");

        mockMvc.perform(post("/api/v1/auth/users")
                        .cookie(new Cookie("XSRF-TOKEN", csrf.cookieToken()))
                        .header("X-CSRF-TOKEN", csrf.requestToken())
                        .header("X-Correlation-Id", UUID.randomUUID())
                        .header("Authorization", "Bearer " + operatorAccessToken)
                        .contentType("application/json")
                        .content("""
                                {"username":"forbidden-user","password":"another-strong-password","role":"OPERADOR"}
                                """))
                .andExpect(status().isForbidden());

        mockMvc.perform(delete("/api/v1/auth/users/{id}", operatorId)
                        .cookie(new Cookie("XSRF-TOKEN", csrf.cookieToken()))
                        .header("X-CSRF-TOKEN", csrf.requestToken())
                        .header("X-Correlation-Id", UUID.randomUUID())
                        .header("Authorization", "Bearer " + adminAccessToken))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.active").value(false));

        mockMvc.perform(get("/api/v1/auth/me").header("Authorization", "Bearer " + operatorAccessToken))
                .andExpect(status().isUnauthorized());
        performRefresh(csrf, operatorRefreshToken)
                .andExpect(status().isUnauthorized());
        assertThat(jdbcTemplate.queryForObject(
                "SELECT COUNT(*) FROM aiops.refresh_tokens WHERE user_id=? AND revoked_at IS NOT NULL",
                Integer.class, operatorId)).isEqualTo(1);
    }

    private void bootstrapAdmin() throws Exception {
        mockMvc.perform(post("/api/v1/auth/bootstrap")
                        .header("X-AIOps-Bootstrap-Key", BOOTSTRAP_SECRET)
                        .header("X-Correlation-Id", UUID.randomUUID())
                        .contentType("application/json")
                        .content("""
                                {"username":"%s","password":"%s"}
                                """.formatted(USERNAME, PASSWORD)))
                .andExpect(status().isCreated());
    }

    private CsrfValues csrfToken() throws Exception {
        var result = mockMvc.perform(get("/api/v1/auth/csrf").header("X-Correlation-Id", UUID.randomUUID()))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.headerName").value("X-CSRF-TOKEN"))
                .andReturn();
        assertThat(result.getResponse().getHeader("Set-Cookie"))
                .contains("XSRF-TOKEN=", "Secure");
        return new CsrfValues(
                jsonString(result.getResponse().getContentAsString(), "token"),
                cookieValue(result.getResponse().getHeaders("Set-Cookie"), "XSRF-TOKEN"));
    }

    private org.springframework.test.web.servlet.ResultActions performLogin(CsrfValues csrf) throws Exception {
        return mockMvc.perform(post("/api/v1/auth/login")
                .cookie(new Cookie("XSRF-TOKEN", csrf.cookieToken()))
                .header("X-CSRF-TOKEN", csrf.requestToken())
                .header("X-Correlation-Id", UUID.randomUUID())
                .contentType("application/json")
                .content("""
                        {"username":"%s","password":"%s"}
                        """.formatted(USERNAME, PASSWORD)));
    }

    private org.springframework.test.web.servlet.ResultActions performRefresh(CsrfValues csrf, String refreshToken)
            throws Exception {
        return mockMvc.perform(post("/api/v1/auth/refresh")
                .cookie(new Cookie("XSRF-TOKEN", csrf.cookieToken()), new Cookie("aiops_refresh", refreshToken))
                .header("X-CSRF-TOKEN", csrf.requestToken())
                .header("X-Correlation-Id", UUID.randomUUID()));
    }

    private static String cookieValue(Iterable<String> setCookieHeaders, String name) {
        for (var header : setCookieHeaders) {
            var matcher = Pattern.compile("(?:^|;\\s*)" + Pattern.quote(name) + "=([^;]+)").matcher(header);
            if (matcher.find()) {
                return matcher.group(1);
            }
        }
        throw new AssertionError("Cookie was not set: " + name);
    }

    private static String jsonString(String json, String field) {
        return com.jayway.jsonpath.JsonPath.parse(json).read("$." + field, String.class);
    }

    private record CsrfValues(String requestToken, String cookieToken) {
    }
}
