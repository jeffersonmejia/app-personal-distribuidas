use serde::{Deserialize, Serialize};

#[derive(Clone, Debug, Deserialize, Eq, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct EventTicket {
    pub ticket: String,
    pub expires_in_seconds: u16,
    pub web_socket_path: String,
    pub subprotocol: String,
}

impl EventTicket {
    pub const TTL_SECONDS: u16 = 30;
    pub const WEB_SOCKET_PATH: &'static str = "/api/v1/events/incidents";
    pub const SUBPROTOCOL: &'static str = "aiops.events.v1";

    pub fn issued(ticket: impl Into<String>) -> Self {
        Self {
            ticket: ticket.into(),
            expires_in_seconds: Self::TTL_SECONDS,
            web_socket_path: Self::WEB_SOCKET_PATH.into(),
            subprotocol: Self::SUBPROTOCOL.into(),
        }
    }
}

#[cfg(test)]
mod tests {
    use super::EventTicket;

    #[test]
    fn preserves_the_existing_single_use_websocket_ticket_contract_values() {
        let ticket = EventTicket::issued("opaque-ticket");
        assert_eq!(ticket.expires_in_seconds, 30);
        assert_eq!(ticket.web_socket_path, "/api/v1/events/incidents");
        assert_eq!(ticket.subprotocol, "aiops.events.v1");
    }
}
