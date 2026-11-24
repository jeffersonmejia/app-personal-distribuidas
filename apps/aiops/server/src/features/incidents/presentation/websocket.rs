use std::{
    collections::HashSet,
    sync::Arc,
    time::{SystemTime, UNIX_EPOCH},
};

use axum::{
    Router,
    extract::{
        State, WebSocketUpgrade,
        ws::{Message, WebSocket},
    },
    http::{HeaderMap, header},
    response::{IntoResponse, Response},
    routing::get,
};
use futures_util::{SinkExt, StreamExt};
use tokio::sync::broadcast;
use uuid::Uuid;

use crate::features::incidents::{
    application::ports::{
        EventTicketGrantStore, IncidentEventPublisher, IncidentPublishError, TicketStoreError,
    },
    domain::IncidentStatusEvent,
};

const EVENT_PATH: &str = "/api/v1/events/incidents";
const EVENT_PROTOCOL: &str = "aiops.events.v1";
const TICKET_PROTOCOL_PREFIX: &str = "aiops-ticket.";
const MAX_SOCKET_MESSAGE_BYTES: usize = 64 * 1024;

#[derive(Clone)]
pub struct IncidentWebSocketState {
    tickets: Arc<dyn EventTicketGrantStore>,
    allowed_origins: Arc<HashSet<String>>,
    events: broadcast::Sender<IncidentStatusEvent>,
}

impl IncidentWebSocketState {
    pub fn new(
        tickets: Arc<dyn EventTicketGrantStore>,
        allowed_origins: impl IntoIterator<Item = String>,
        events: broadcast::Sender<IncidentStatusEvent>,
    ) -> Self {
        let allowed_origins = allowed_origins
            .into_iter()
            .map(|origin| origin.trim().to_owned())
            .filter(|origin| !origin.is_empty() && origin != "*")
            .collect();
        Self {
            tickets,
            allowed_origins: Arc::new(allowed_origins),
            events,
        }
    }
}

/// Router for the one-time ticket authenticated incident event stream.
/// It intentionally does not accept bearer credentials over the socket.
pub fn router(state: IncidentWebSocketState) -> Router {
    Router::new()
        .route(EVENT_PATH, get(upgrade_incident_stream))
        .with_state(Arc::new(state))
}

/// Adapter that publishes persisted status transitions to currently connected sockets.
#[derive(Clone)]
pub struct BroadcastIncidentEventPublisher {
    sender: broadcast::Sender<IncidentStatusEvent>,
}

impl BroadcastIncidentEventPublisher {
    pub fn new(sender: broadcast::Sender<IncidentStatusEvent>) -> Self {
        Self { sender }
    }
}

impl IncidentEventPublisher for BroadcastIncidentEventPublisher {
    fn publish(&self, event: &IncidentStatusEvent) -> Result<(), IncidentPublishError> {
        // No listener is a normal disconnected state. Events are live notifications, not a
        // durable replay mechanism; the incident remains available through the REST API.
        let _ = self.sender.send(event.clone());
        Ok(())
    }
}

async fn upgrade_incident_stream(
    State(state): State<Arc<IncidentWebSocketState>>,
    headers: HeaderMap,
    ws: WebSocketUpgrade,
) -> Response {
    let ticket = match validate_handshake(&headers, &state.allowed_origins) {
        Ok(ticket) => ticket,
        Err(status) => return status.into_response(),
    };

    let now_unix_ms = match SystemTime::now().duration_since(UNIX_EPOCH) {
        Ok(duration) => match u64::try_from(duration.as_millis()) {
            Ok(value) => value,
            Err(_) => return axum::http::StatusCode::INTERNAL_SERVER_ERROR.into_response(),
        },
        Err(_) => return axum::http::StatusCode::INTERNAL_SERVER_ERROR.into_response(),
    };

    let user_id = match state.tickets.consume(&ticket, now_unix_ms).await {
        Ok(Some(user_id)) => user_id,
        Ok(None) => return axum::http::StatusCode::UNAUTHORIZED.into_response(),
        Err(TicketStoreError) => {
            return axum::http::StatusCode::SERVICE_UNAVAILABLE.into_response();
        }
    };

    // Consuming the ticket binds this upgrade to the issuing user. It grants only this socket;
    // the user ID is deliberately not exposed to the client or put in event payloads.
    ws.protocols([EVENT_PROTOCOL])
        .max_message_size(MAX_SOCKET_MESSAGE_BYTES)
        .max_frame_size(MAX_SOCKET_MESSAGE_BYTES)
        .on_upgrade(move |socket| serve_events(socket, state.events.subscribe(), user_id))
}

fn validate_handshake(
    headers: &HeaderMap,
    allowed_origins: &HashSet<String>,
) -> Result<String, axum::http::StatusCode> {
    let mut origins = headers.get_all(header::ORIGIN).iter();
    let origin = origins
        .next()
        .and_then(|origin| origin.to_str().ok())
        .ok_or(axum::http::StatusCode::FORBIDDEN)?;
    if origins.next().is_some() || !allowed_origins.contains(origin) {
        return Err(axum::http::StatusCode::FORBIDDEN);
    }

    let protocols: Vec<&str> = headers
        .get_all(header::SEC_WEBSOCKET_PROTOCOL)
        .iter()
        .filter_map(|value| value.to_str().ok())
        .flat_map(|value| value.split(','))
        .map(str::trim)
        .collect();
    if !protocols.contains(&EVENT_PROTOCOL) {
        return Err(axum::http::StatusCode::BAD_REQUEST);
    }

    let mut ticket_protocols = protocols
        .into_iter()
        .filter(|protocol| protocol.starts_with(TICKET_PROTOCOL_PREFIX));
    let ticket_protocol = ticket_protocols
        .next()
        .ok_or(axum::http::StatusCode::UNAUTHORIZED)?;
    if ticket_protocols.next().is_some() {
        return Err(axum::http::StatusCode::UNAUTHORIZED);
    }
    let ticket = &ticket_protocol[TICKET_PROTOCOL_PREFIX.len()..];
    if ticket.is_empty() {
        return Err(axum::http::StatusCode::UNAUTHORIZED);
    }
    Ok(ticket.to_owned())
}

async fn serve_events(
    socket: WebSocket,
    mut receiver: broadcast::Receiver<IncidentStatusEvent>,
    _user_id: Uuid,
) {
    let (mut sink, mut stream) = socket.split();
    loop {
        tokio::select! {
            incoming = stream.next() => {
                match incoming {
                    Some(Ok(Message::Close(_))) | None | Some(Err(_)) => break,
                    // The contract is server-to-client notifications only. Ignore client data;
                    // the socket cannot trigger actions or claim recovery.
                    Some(Ok(Message::Text(_) | Message::Binary(_) | Message::Ping(_) | Message::Pong(_))) => {}
                }
            }
            event = receiver.recv() => {
                match event {
                    Ok(event) => {
                        let payload = match serde_json::to_string(&event) {
                            Ok(payload) => payload,
                            Err(_) => break,
                        };
                        if sink.send(Message::Text(payload.into())).await.is_err() {
                            break;
                        }
                    }
                    // The live stream has lost messages. Close so the client reconnects and
                    // reloads authoritative current state via REST instead of implying replay.
                    Err(broadcast::error::RecvError::Lagged(_)) => break,
                    Err(broadcast::error::RecvError::Closed) => break,
                }
            }
        }
    }
    let _ = sink.close().await;
}

#[cfg(test)]
mod tests {
    use std::collections::HashSet;

    use axum::http::{HeaderMap, HeaderValue, header};

    use super::{EVENT_PROTOCOL, validate_handshake};

    fn headers(origin: &str, protocols: &str) -> HeaderMap {
        let mut headers = HeaderMap::new();
        headers.insert(header::ORIGIN, HeaderValue::from_str(origin).unwrap());
        headers.insert(
            header::SEC_WEBSOCKET_PROTOCOL,
            HeaderValue::from_str(protocols).unwrap(),
        );
        headers
    }

    #[test]
    fn accepts_exact_origin_and_single_use_ticket_protocol() {
        let allowed = HashSet::from(["http://127.0.0.1:5173".to_owned()]);
        let headers = headers(
            "http://127.0.0.1:5173",
            &format!("{EVENT_PROTOCOL}, aiops-ticket.opaque-ticket"),
        );
        assert_eq!(
            validate_handshake(&headers, &allowed).unwrap(),
            "opaque-ticket"
        );
    }

    #[test]
    fn rejects_wildcards_wrong_origins_missing_protocol_and_ambiguous_tickets() {
        let allowed = HashSet::from(["http://127.0.0.1:5173".to_owned(), "*".to_owned()]);
        assert_eq!(
            validate_handshake(
                &headers(
                    "http://localhost:5173",
                    &format!("{EVENT_PROTOCOL}, aiops-ticket.x")
                ),
                &allowed,
            ),
            Err(axum::http::StatusCode::FORBIDDEN)
        );
        assert_eq!(
            validate_handshake(
                &headers("http://127.0.0.1:5173", "aiops-ticket.x"),
                &allowed,
            ),
            Err(axum::http::StatusCode::BAD_REQUEST)
        );
        assert_eq!(
            validate_handshake(
                &headers(
                    "http://127.0.0.1:5173",
                    &format!("{EVENT_PROTOCOL}, aiops-ticket.x, aiops-ticket.y"),
                ),
                &allowed,
            ),
            Err(axum::http::StatusCode::UNAUTHORIZED)
        );
    }
}
