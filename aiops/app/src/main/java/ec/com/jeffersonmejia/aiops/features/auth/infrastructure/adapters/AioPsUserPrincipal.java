package ec.com.jeffersonmejia.aiops.features.auth.infrastructure.adapters;

import ec.com.jeffersonmejia.aiops.features.auth.domain.AioPsRole;
import ec.com.jeffersonmejia.aiops.features.auth.infrastructure.persistence.AioPsUserEntity;
import java.util.Collection;
import java.util.List;
import java.util.UUID;
import org.springframework.security.core.GrantedAuthority;
import org.springframework.security.core.authority.SimpleGrantedAuthority;
import org.springframework.security.core.userdetails.UserDetails;

public final class AioPsUserPrincipal implements UserDetails {

    private final UUID id;
    private final String username;
    private final String normalizedUsername;
    private final String passwordHash;
    private final AioPsRole role;
    private final boolean active;

    private AioPsUserPrincipal(AioPsUserEntity user) {
        id = user.getId();
        username = user.getUsername();
        normalizedUsername = user.getNormalizedUsername();
        passwordHash = user.getPasswordHash();
        role = user.getRole();
        active = user.isActive();
    }

    public static AioPsUserPrincipal from(AioPsUserEntity user) {
        return new AioPsUserPrincipal(user);
    }

    public UUID id() {
        return id;
    }

    public String displayUsername() {
        return username;
    }

    public AioPsRole role() {
        return role;
    }

    @Override
    public Collection<? extends GrantedAuthority> getAuthorities() {
        return List.of(new SimpleGrantedAuthority("ROLE_" + role.name()));
    }

    @Override
    public String getPassword() {
        return passwordHash;
    }

    @Override
    public String getUsername() {
        return normalizedUsername;
    }

    @Override
    public boolean isEnabled() {
        return active;
    }
}
