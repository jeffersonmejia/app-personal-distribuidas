package ec.com.jeffersonmejia.aiops.features.auth.application.ports;

import ec.com.jeffersonmejia.aiops.features.auth.domain.NewAdministrator;
import java.util.UUID;

public interface InitialAdministratorRepository {
    void createIfNotInitialized(NewAdministrator administrator, UUID correlationId);
}
