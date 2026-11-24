package ec.com.jeffersonmejia.laboratorio.auth.features.identity.infrastructure.adapters;

import ec.com.jeffersonmejia.laboratorio.auth.features.identity.infrastructure.persistence.SpringDataLabUserRepository;
import ec.com.jeffersonmejia.laboratorio.auth.shared.security.LabApiProblemWriter;
import java.security.interfaces.RSAPrivateKey;
import java.security.interfaces.RSAPublicKey;
import java.time.Clock;
import java.util.Arrays;
import java.util.List;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.context.annotation.Bean;
import org.springframework.context.annotation.Configuration;
import org.springframework.security.config.Customizer;
import org.springframework.security.config.annotation.web.builders.HttpSecurity;
import org.springframework.security.config.annotation.web.configurers.AbstractHttpConfigurer;
import org.springframework.security.config.http.SessionCreationPolicy;
import org.springframework.security.crypto.bcrypt.BCryptPasswordEncoder;
import org.springframework.security.crypto.password.PasswordEncoder;
import org.springframework.security.oauth2.jose.jws.SignatureAlgorithm;
import org.springframework.security.oauth2.jwt.JwtDecoder;
import org.springframework.security.oauth2.jwt.JwtEncoder;
import org.springframework.security.oauth2.jwt.JwtValidators;
import org.springframework.security.oauth2.jwt.NimbusJwtDecoder;
import org.springframework.security.oauth2.jwt.NimbusJwtEncoder;
import org.springframework.security.oauth2.server.resource.authentication.JwtAuthenticationConverter;
import org.springframework.security.oauth2.server.resource.authentication.JwtGrantedAuthoritiesConverter;
import org.springframework.security.web.SecurityFilterChain;
import org.springframework.web.cors.CorsConfiguration;
import org.springframework.web.cors.CorsConfigurationSource;
import org.springframework.web.cors.UrlBasedCorsConfigurationSource;
import com.nimbusds.jose.jwk.JWKSet;
import com.nimbusds.jose.jwk.RSAKey;
import com.nimbusds.jose.jwk.source.ImmutableJWKSet;

@Configuration
public class LabSecurityConfiguration {
    @Bean Clock labClock() { return Clock.systemUTC(); }
    @Bean PasswordEncoder labPasswordEncoder() { return new BCryptPasswordEncoder(12); }

    @Bean RSAPrivateKey labJwtPrivateKey(
            @Value("${lab.auth.jwt-private-key-file:.secrets/laboratory-auth-private-key.pem}") String path) {
        return PemKeyLoader.privateKey(path);
    }

    @Bean RSAPublicKey labJwtPublicKey(
            @Value("${lab.auth.jwt-public-key-file:.secrets/laboratory-auth-public-key.pem}") String path) {
        return PemKeyLoader.publicKey(path);
    }

    @Bean JwtEncoder labJwtEncoder(RSAPrivateKey privateKey, RSAPublicKey publicKey) {
        if (privateKey.getModulus().bitLength() < 3072
                || !privateKey.getModulus().equals(publicKey.getModulus())) {
            throw new IllegalStateException("Laboratory JWT key pair must match and use RSA 3072 bits or stronger.");
        }
        var jwk = new RSAKey.Builder(publicKey).privateKey(privateKey).keyID("laboratory-auth-rs256").build();
        return new NimbusJwtEncoder(new ImmutableJWKSet<>(new JWKSet(jwk)));
    }

    @Bean JwtDecoder labJwtDecoder(RSAPublicKey publicKey,
            @Value("${lab.auth.jwt-issuer:laboratory-auth}") String issuer) {
        var decoder = NimbusJwtDecoder.withPublicKey(publicKey)
                .signatureAlgorithm(SignatureAlgorithm.RS256).build();
        decoder.setJwtValidator(JwtValidators.createDefaultWithIssuer(issuer));
        return decoder;
    }

    @Bean JwtAuthenticationConverter labJwtAuthenticationConverter() {
        var authorities = new JwtGrantedAuthoritiesConverter();
        authorities.setAuthoritiesClaimName("roles");
        authorities.setAuthorityPrefix("ROLE_");
        var converter = new JwtAuthenticationConverter();
        converter.setJwtGrantedAuthoritiesConverter(authorities);
        return converter;
    }

    @Bean SecurityFilterChain labSecurity(HttpSecurity http, JwtAuthenticationConverter labJwtAuthenticationConverter,
            LabApiProblemWriter problemWriter) throws Exception {
        return http.cors(Customizer.withDefaults())
                .csrf(AbstractHttpConfigurer::disable)
                .authorizeHttpRequests(auth -> auth
                        .requestMatchers("/actuator/health", "/actuator/health/**", "/actuator/prometheus").permitAll()
                        .requestMatchers("/api/v1/auth/bootstrap", "/api/v1/auth/login").permitAll()
                        .requestMatchers("/api/v1/auth/users/**").hasRole("ADMIN")
                        .anyRequest().authenticated())
                .exceptionHandling(errors -> errors
                        .authenticationEntryPoint((request, response, exception) -> problemWriter.write(
                                request, response, 401, "Authentication required", "AUTHENTICATION_REQUIRED",
                                "A valid laboratory access token is required."))
                        .accessDeniedHandler((request, response, exception) -> problemWriter.write(
                                request, response, 403, "Access denied", "ACCESS_DENIED",
                                "The actor is not allowed to perform this operation.")))
                .formLogin(AbstractHttpConfigurer::disable)
                .httpBasic(AbstractHttpConfigurer::disable)
                .sessionManagement(session -> session.sessionCreationPolicy(SessionCreationPolicy.STATELESS))
                .oauth2ResourceServer(oauth2 -> oauth2.jwt(jwt ->
                        jwt.jwtAuthenticationConverter(labJwtAuthenticationConverter)))
                .headers(headers -> headers
                        .contentSecurityPolicy(policy -> policy
                                .policyDirectives("default-src 'none'; frame-ancestors 'none'; base-uri 'none'"))
                        .frameOptions(frame -> frame.deny()))
                .build();
    }

    @Bean CorsConfigurationSource labCorsConfigurationSource(
            @Value("${lab.auth.cors-allowed-origins:}") String allowedOrigins) {
        var config = new CorsConfiguration();
        var origins = allowedOrigins.isBlank() ? List.<String>of()
                : Arrays.stream(allowedOrigins.split(",")).map(String::trim).filter(value -> !value.isEmpty()).toList();
        if (origins.contains("*")) throw new IllegalArgumentException("Wildcard CORS origins are not allowed.");
        config.setAllowedOrigins(origins);
        config.setAllowedMethods(List.of("GET", "POST", "OPTIONS"));
        config.setAllowedHeaders(List.of("Authorization", "Content-Type", "X-Correlation-Id"));
        config.setExposedHeaders(List.of("X-Correlation-Id", "Location"));
        config.setAllowCredentials(false);
        var source = new UrlBasedCorsConfigurationSource();
        source.registerCorsConfiguration("/**", config);
        return source;
    }
}
