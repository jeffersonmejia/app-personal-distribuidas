package ec.com.jeffersonmejia.aiops.features.auth.infrastructure.adapters;

import ec.com.jeffersonmejia.aiops.features.auth.infrastructure.persistence.AioPsUserJpaRepository;
import java.util.Locale;
import org.springframework.security.core.userdetails.UserDetails;
import org.springframework.security.core.userdetails.UserDetailsService;
import org.springframework.security.core.userdetails.UsernameNotFoundException;
import org.springframework.stereotype.Service;

@Service
public class AioPsUserDetailsService implements UserDetailsService {

    private final AioPsUserJpaRepository users;

    public AioPsUserDetailsService(AioPsUserJpaRepository users) {
        this.users = users;
    }

    @Override
    public UserDetails loadUserByUsername(String username) {
        var normalized = username.toLowerCase(Locale.ROOT);
        return users.findByNormalizedUsername(normalized)
                .map(AioPsUserPrincipal::from)
                .orElseThrow(() -> new UsernameNotFoundException("User not found."));
    }
}
