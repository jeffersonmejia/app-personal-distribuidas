package ec.com.jeffersonmejia.aiops.features.auth.application.services;

import ec.com.jeffersonmejia.aiops.features.auth.domain.AuthenticatedUser;
import ec.com.jeffersonmejia.aiops.features.auth.domain.IssuedAccessToken;

public record AuthSession(AuthenticatedUser user, IssuedAccessToken accessToken, String refreshToken) {
}
