package ec.com.jeffersonmejia.aiops.features.auth.presentation;

import ec.com.jeffersonmejia.aiops.features.auth.application.services.AuthSession;
import ec.com.jeffersonmejia.aiops.features.auth.application.services.AuthSessionService;
import ec.com.jeffersonmejia.aiops.features.auth.application.services.InvalidRefreshTokenException;
import jakarta.validation.Valid;
import jakarta.validation.constraints.NotBlank;
import jakarta.validation.constraints.Pattern;
import jakarta.validation.constraints.Size;
import java.time.Duration;
import java.util.UUID;
import org.springframework.http.HttpHeaders;
import org.springframework.http.ResponseCookie;
import org.springframework.http.ResponseEntity;
import org.springframework.security.web.csrf.CsrfToken;
import org.springframework.security.core.annotation.AuthenticationPrincipal;
import org.springframework.security.oauth2.jwt.Jwt;
import org.springframework.web.bind.annotation.CookieValue;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.PostMapping;
import org.springframework.web.bind.annotation.RequestBody;
import org.springframework.web.bind.annotation.RequestHeader;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.RestController;

@RestController
@RequestMapping("/api/v1/auth")
public class AuthSessionController {

    private static final String REFRESH_COOKIE = "aiops_refresh";
    private static final Duration REFRESH_TOKEN_LIFETIME = Duration.ofDays(7);

    private final AuthSessionService sessionService;

    public AuthSessionController(AuthSessionService sessionService) {
        this.sessionService = sessionService;
    }

    @GetMapping("/csrf")
    CsrfResponse csrf(CsrfToken csrfToken) {
        return new CsrfResponse(csrfToken.getToken(), csrfToken.getHeaderName());
    }

    @GetMapping("/me")
    AuthenticatedUserResponse currentUser(@AuthenticationPrincipal Jwt jwt) {
        return new AuthenticatedUserResponse(
                UUID.fromString(jwt.getClaimAsString("uid")),
                jwt.getClaimAsString("name"),
                jwt.getClaimAsString("role"));
    }

    @PostMapping("/login")
    ResponseEntity<AccessTokenResponse> login(
            @Valid @RequestBody LoginRequest request,
            @RequestHeader("X-Correlation-Id") UUID correlationId) {
        return sessionResponse(sessionService.login(request.username(), request.password(), correlationId));
    }

    @PostMapping("/refresh")
    ResponseEntity<AccessTokenResponse> refresh(
            @CookieValue(name = REFRESH_COOKIE, required = false) String refreshToken,
            @RequestHeader("X-Correlation-Id") UUID correlationId) {
        if (refreshToken == null || refreshToken.isBlank()) {
            throw new InvalidRefreshTokenException();
        }
        return sessionResponse(sessionService.refresh(refreshToken, correlationId));
    }

    @PostMapping("/logout")
    ResponseEntity<Void> logout(
            @CookieValue(name = REFRESH_COOKIE, required = false) String refreshToken,
            @RequestHeader("X-Correlation-Id") UUID correlationId) {
        sessionService.logout(refreshToken, correlationId);
        return ResponseEntity.noContent()
                .header(HttpHeaders.SET_COOKIE, refreshCookie("", Duration.ZERO).toString())
                .build();
    }

    private ResponseEntity<AccessTokenResponse> sessionResponse(AuthSession session) {
        var token = session.accessToken();
        var response = new AccessTokenResponse(
                token.value(),
                "Bearer",
                Duration.between(token.issuedAt(), token.expiresAt()).toSeconds(),
                session.user().id(),
                session.user().username(),
                session.user().role().name());
        return ResponseEntity.ok()
                .header(HttpHeaders.SET_COOKIE, refreshCookie(session.refreshToken(), REFRESH_TOKEN_LIFETIME).toString())
                .body(response);
    }

    private ResponseCookie refreshCookie(String value, Duration maxAge) {
        return ResponseCookie.from(REFRESH_COOKIE, value)
                .httpOnly(true)
                .secure(true)
                .sameSite("Strict")
                .path("/api/v1/auth")
                .maxAge(maxAge)
                .build();
    }

    record LoginRequest(
            @NotBlank @Size(min = 3, max = 64)
            @Pattern(regexp = "[A-Za-z0-9][A-Za-z0-9._-]*") String username,
            @NotBlank @Size(min = 14, max = 72) String password) {
    }

    record CsrfResponse(String token, String headerName) {
    }

    record AuthenticatedUserResponse(UUID id, String username, String role) {
    }

    record AccessTokenResponse(
            String accessToken,
            String tokenType,
            long expiresInSeconds,
            UUID userId,
            String username,
            String role) {
    }
}
