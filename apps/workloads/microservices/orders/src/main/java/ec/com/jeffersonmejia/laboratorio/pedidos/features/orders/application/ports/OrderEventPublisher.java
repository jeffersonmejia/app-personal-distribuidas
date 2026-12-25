package ec.com.jeffersonmejia.laboratorio.pedidos.features.orders.application.ports;

import ec.com.jeffersonmejia.laboratorio.pedidos.features.orders.domain.LabOrder;
import java.util.UUID;

public interface OrderEventPublisher {
    void publishOrderCreated(LabOrder order, UUID correlationId);
}
