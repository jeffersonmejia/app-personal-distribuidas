package ec.com.jeffersonmejia.aiops.features.incidents.domain;

public record EventTicket(String ticket, int expiresInSeconds, String webSocketPath, String subprotocol) {
}
