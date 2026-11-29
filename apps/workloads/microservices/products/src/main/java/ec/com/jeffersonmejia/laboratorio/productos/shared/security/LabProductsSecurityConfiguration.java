package ec.com.jeffersonmejia.laboratorio.productos.shared.security;

import java.util.Arrays;
import java.util.List;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.context.annotation.Bean;
import org.springframework.context.annotation.Configuration;
import org.springframework.security.config.Customizer;
import org.springframework.security.config.annotation.web.builders.HttpSecurity;
import org.springframework.security.config.annotation.web.configurers.AbstractHttpConfigurer;
import org.springframework.security.config.http.SessionCreationPolicy;
import org.springframework.security.oauth2.jose.jws.SignatureAlgorithm;
import org.springframework.security.oauth2.jwt.JwtDecoder;
import org.springframework.security.oauth2.jwt.JwtValidators;
import org.springframework.security.oauth2.jwt.NimbusJwtDecoder;
import org.springframework.security.oauth2.server.resource.authentication.JwtAuthenticationConverter;
import org.springframework.security.oauth2.server.resource.authentication.JwtGrantedAuthoritiesConverter;
import org.springframework.security.web.SecurityFilterChain;
import org.springframework.web.cors.CorsConfiguration;
import org.springframework.web.cors.CorsConfigurationSource;
import org.springframework.web.cors.UrlBasedCorsConfigurationSource;
import ec.com.jeffersonmejia.laboratorio.productos.features.catalog.infrastructure.adapters.LabProductsPublicKeyLoader;

@Configuration
public class LabProductsSecurityConfiguration {
    @Bean
    JwtDecoder microservicesJwtDecoder(
            @Value("${lab.products.jwt-public-key-file:.secrets/microservices-auth-public-key.pem}") String keyPath,
            @Value("${lab.products.jwt-issuer:microservices-auth}") String issuer) {
        var decoder = NimbusJwtDecoder.withPublicKey(LabProductsPublicKeyLoader.load(keyPath))
                .signatureAlgorithm(SignatureAlgorithm.RS256)
                .build();
        decoder.setJwtValidator(JwtValidators.createDefaultWithIssuer(issuer));
        return decoder;
    }

    @Bean
    JwtAuthenticationConverter microservicesJwtAuthenticationConverter() {
        var authorities = new JwtGrantedAuthoritiesConverter();
        authorities.setAuthoritiesClaimName("roles");
        authorities.setAuthorityPrefix("ROLE_");
        var converter = new JwtAuthenticationConverter();
        converter.setJwtGrantedAuthoritiesConverter(authorities);
        return converter;
    }

    @Bean
    SecurityFilterChain microservicesProductsSecurity(
            HttpSecurity http,
            JwtAuthenticationConverter microservicesJwtAuthenticationConverter,
            ProductsApiProblemWriter problemWriter) throws Exception {
        return http.cors(Customizer.withDefaults())
                .csrf(AbstractHttpConfigurer::disable)
                .authorizeHttpRequests(auth -> auth
                        .requestMatchers("/internal/evaluation/v1/faults", "/internal/evaluation/v1/faults/**")
                        .permitAll()
                        .requestMatchers("/actuator/health", "/actuator/health/**", "/actuator/prometheus")
                        .permitAll()
                        .anyRequest().authenticated())
                .exceptionHandling(errors -> errors
                        .authenticationEntryPoint((request, response, exception) -> problemWriter.write(
                                request, response, 401, "Authentication required", "AUTHENTICATION_REQUIRED",
                                "A valid microservices access token is required."))
                        .accessDeniedHandler((request, response, exception) -> problemWriter.write(
                                request, response, 403, "Access denied", "ACCESS_DENIED",
                                "The actor is not allowed to perform this operation.")))
                .formLogin(AbstractHttpConfigurer::disable)
                .httpBasic(AbstractHttpConfigurer::disable)
                .sessionManagement(session -> session.sessionCreationPolicy(SessionCreationPolicy.STATELESS))
                .oauth2ResourceServer(oauth2 -> oauth2
                        .authenticationEntryPoint((request, response, exception) -> problemWriter.write(
                                request, response, 401, "Authentication required", "AUTHENTICATION_REQUIRED",
                                "A valid microservices access token is required."))
                        .jwt(jwt ->
                        jwt.jwtAuthenticationConverter(microservicesJwtAuthenticationConverter)))
                .headers(headers -> headers
                        .contentSecurityPolicy(policy -> policy
                                .policyDirectives("default-src 'none'; frame-ancestors 'none'; base-uri 'none'"))
                        .frameOptions(frame -> frame.deny()))
                .build();
    }

    @Bean
    CorsConfigurationSource microservicesProductsCorsConfigurationSource(
            @Value("${lab.products.cors-allowed-origins:}") String allowedOrigins) {
        var config = new CorsConfiguration();
        var origins = allowedOrigins.isBlank() ? List.<String>of()
                : Arrays.stream(allowedOrigins.split(",")).map(String::trim)
                        .filter(value -> !value.isEmpty()).toList();
        if (origins.contains("*")) {
            throw new IllegalArgumentException("Wildcard CORS origins are not allowed.");
        }
        config.setAllowedOrigins(origins);
        config.setAllowedMethods(List.of("GET", "OPTIONS"));
        config.setAllowedHeaders(List.of("Authorization", "Content-Type", "X-Correlation-Id"));
        config.setExposedHeaders(List.of("X-Correlation-Id"));
        config.setAllowCredentials(false);
        var source = new UrlBasedCorsConfigurationSource();
        source.registerCorsConfiguration("/**", config);
        return source;
    }
}
