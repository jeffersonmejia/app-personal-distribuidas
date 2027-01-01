use std::{
    collections::HashSet,
    sync::Arc,
    time::{Duration, SystemTime, UNIX_EPOCH},
};

use async_trait::async_trait;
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
use serde::{Deserialize, Serialize};
use tokio::sync::broadcast;
use uuid::Uuid;

use crate::features::incidents::{
    application::ports::{
        EventTicketGrantStore, IncidentEventPublisher, IncidentPublishError, TicketStoreError,
    },
    domain::IncidentStatusEvent,
};

#[derive(Clone, Debug, Deserialize, Eq, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct TrainingProgressEvent {
    #[serde(rename = "type")]
    pub event_type: String,
    pub run_id: String,
    pub phase_index: u8,
    pub total_phases: u8,
    pub progress: Option<u8>,
    pub state: String,
    pub title: String,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub detail: Option<String>,
}

impl TrainingProgressEvent {
    pub fn new(
        run_id: impl Into<String>,
        phase_index: u8,
        total_phases: u8,
        progress: Option<u8>,
        state: impl Into<String>,
        title: impl Into<String>,
        detail: Option<String>,
    ) -> Self {
        Self {
            event_type: "training_progress".to_owned(),
            run_id: run_id.into(),
            phase_index,
            total_phases,
            progress: progress.map(|p| p.min(100)),
            state: state.into(),
            title: title.into(),
            detail,
        }
    }
}

const EVENT_PATH: &str = "/api/v1/events/incidents";
const EVENT_PROTOCOL: &str = "aiops.events.v1";
const TICKET_PROTOCOL_PREFIX: &str = "aiops-ticket.";
const MAX_SOCKET_MESSAGE_BYTES: usize = 64 * 1024;
const ACCOUNT_CHECK_INTERVAL: Duration = Duration::from_secs(15);

#[async_trait]
pub trait SocketAccountStatus: Send + Sync {
    async fn is_active(&self, user_id: Uuid) -> Result<bool, ()>;
}

#[async_trait]
impl SocketAccountStatus
    for crate::features::auth::infrastructure::postgres::PostgresAuthRepository
{
    async fn is_active(&self, user_id: Uuid) -> Result<bool, ()> {
        use crate::features::auth::application::ports::AioPsUserAdministration;
        self.is_user_active(user_id).await.map_err(|_| ())
    }
}

#[derive(Clone)]
pub struct IncidentWebSocketState {
    tickets: Arc<dyn EventTicketGrantStore>,
    allowed_origins: Arc<HashSet<String>>,
    events: broadcast::Sender<IncidentStatusEvent>,
    training_events: Option<broadcast::Sender<TrainingProgressEvent>>,
    accounts: Arc<dyn SocketAccountStatus>,
}

impl IncidentWebSocketState {
    pub fn new(
        tickets: Arc<dyn EventTicketGrantStore>,
        allowed_origins: impl IntoIterator<Item = String>,
        events: broadcast::Sender<IncidentStatusEvent>,
        accounts: Arc<dyn SocketAccountStatus>,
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
            training_events: None,
            accounts,
        }
    }

    pub fn with_training_events(
        mut self,
        training_events: broadcast::Sender<TrainingProgressEvent>,
    ) -> Self {
        self.training_events = Some(training_events);
        self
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
    match state.accounts.is_active(user_id).await {
        Ok(true) => {}
        Ok(false) => return axum::http::StatusCode::UNAUTHORIZED.into_response(),
        Err(()) => return axum::http::StatusCode::SERVICE_UNAVAILABLE.into_response(),
    }

    // Consuming the ticket binds this upgrade to the issuing user. It grants only this socket;
    // the user ID is deliberately not exposed to the client or put in event payloads.
    // Subscribe before completing the handshake so events emitted while the
    // upgrade is in flight are retained by the bounded broadcast channel.
    let receiver = state.events.subscribe();
    let training_receiver = state
        .training_events
        .as_ref()
        .map(broadcast::Sender::subscribe);
    ws.protocols([EVENT_PROTOCOL])
        .max_message_size(MAX_SOCKET_MESSAGE_BYTES)
        .max_frame_size(MAX_SOCKET_MESSAGE_BYTES)
        .on_upgrade(move |socket| {
            serve_events(
                socket,
                receiver,
                training_receiver,
                user_id,
                state.accounts.clone(),
            )
        })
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
    mut training_receiver: Option<broadcast::Receiver<TrainingProgressEvent>>,
    user_id: Uuid,
    accounts: Arc<dyn SocketAccountStatus>,
) {
    let (mut sink, mut stream) = socket.split();
    let mut account_check = tokio::time::interval(ACCOUNT_CHECK_INTERVAL);
    account_check.set_missed_tick_behavior(tokio::time::MissedTickBehavior::Skip);
    loop {
        tokio::select! {
            _ = account_check.tick() => {
                if !matches!(accounts.is_active(user_id).await, Ok(true)) { break; }
            }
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
                        if !matches!(accounts.is_active(user_id).await, Ok(true)) { break; }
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
            training_event = async {
                match training_receiver.as_mut() {
                    Some(rx) => rx.recv().await,
                    None => std::future::pending().await,
                }
            } => {
                match training_event {
                    Ok(event) => {
                        if !matches!(accounts.is_active(user_id).await, Ok(true)) { break; }
                        let payload = match serde_json::to_string(&event) {
                            Ok(payload) => payload,
                            Err(_) => break,
                        };
                        if sink.send(Message::Text(payload.into())).await.is_err() {
                            break;
                        }
                    }
                    Err(broadcast::error::RecvError::Lagged(_)) => continue,
                    Err(broadcast::error::RecvError::Closed) => {
                        training_receiver = None;
                    }
                }
            }
        }
    }
    let _ = sink.close().await;
}

#[cfg(test)]
mod tests {
    use std::{
        collections::HashSet,
        sync::Arc,
        time::{Duration, SystemTime, UNIX_EPOCH},
    };

    use async_trait::async_trait;
    use axum::http::{HeaderMap, HeaderValue, header};
    use futures_util::StreamExt;
    use tokio::{net::TcpListener, sync::broadcast};
    use tokio_tungstenite::tungstenite::client::IntoClientRequest;
    use uuid::Uuid;

    use super::{
        BroadcastIncidentEventPublisher, EVENT_PROTOCOL, IncidentWebSocketState, router,
        validate_handshake,
    };
    use crate::features::incidents::{
        application::{
            ports::{EventTicketGrantStore, IncidentObservationStore, IncidentStoreError},
            services::IncidentMonitor,
        },
        domain::{
            IncidentObservation, IncidentStatus, IncidentStatusEvent, ObservationState,
            ServiceObservation,
        },
        infrastructure::InMemoryEventTicketGrantStore,
    };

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

    #[derive(Clone)]
    struct FixedEventStore(IncidentStatusEvent);

    #[async_trait]
    impl IncidentObservationStore for FixedEventStore {
        async fn observe(
            &self,
            _observation: &IncidentObservation,
        ) -> Result<Option<IncidentStatusEvent>, IncidentStoreError> {
            Ok(Some(self.0.clone()))
        }

        async fn resolve(
            &self,
            _service_id: &str,
            _observed_at: &str,
        ) -> Result<Option<IncidentStatusEvent>, IncidentStoreError> {
            Ok(None)
        }
    }

    fn observed_service() -> ServiceObservation {
        ServiceObservation {
            service_id: "orders".into(),
            service_name: "Orders".into(),
            kind: "SERVICE".into(),
            state: ObservationState::Down,
            observed_at: Some("2026-11-24T17:00:00Z".into()),
            requests_per_second: Some(0.0),
            http_p95_milliseconds: None,
            http5xx_rate: None,
        }
    }

    fn event(id: u128, status: IncidentStatus) -> IncidentStatusEvent {
        IncidentStatusEvent::new(
            Uuid::from_u128(id),
            Uuid::from_u128(id + 100),
            status,
            "2026-11-24T17:00:00Z",
        )
    }

    async fn grant_ticket(grants: &InMemoryEventTicketGrantStore, ticket: &str, user: Uuid) {
        let now = SystemTime::now()
            .duration_since(UNIX_EPOCH)
            .expect("system clock")
            .as_millis() as u64;
        grants
            .grant(ticket, user, now + 30_000)
            .await
            .expect("ticket grant");
    }

    struct ActiveAccount;

    #[async_trait]
    impl super::SocketAccountStatus for ActiveAccount {
        async fn is_active(&self, _user_id: Uuid) -> Result<bool, ()> {
            Ok(true)
        }
    }

    async fn wait_for_receivers(sender: &broadcast::Sender<IncidentStatusEvent>, expected: usize) {
        tokio::time::timeout(Duration::from_secs(2), async {
            while sender.receiver_count() != expected {
                tokio::time::sleep(Duration::from_millis(10)).await;
            }
        })
        .await
        .expect("WebSocket receiver count");
    }

    #[tokio::test]
    async fn incident_monitor_event_reaches_socket_and_a_fresh_ticket_reconnects() {
        let grants = InMemoryEventTicketGrantStore::default();
        let user_id = Uuid::from_u128(99);
        grant_ticket(&grants, "first-ticket", user_id).await;

        let (events, _) = broadcast::channel(8);
        let publisher = BroadcastIncidentEventPublisher::new(events.clone());
        let state = IncidentWebSocketState::new(
            Arc::new(grants.clone()),
            ["http://127.0.0.1:5173".to_owned()],
            events.clone(),
            Arc::new(ActiveAccount),
        );
        let listener = TcpListener::bind("127.0.0.1:0")
            .await
            .expect("ephemeral listener");
        let address = listener.local_addr().expect("listener address");
        let server = tokio::spawn(async move {
            axum::serve(listener, router(state))
                .await
                .expect("WebSocket test server");
        });

        let mut request = format!("ws://{address}/api/v1/events/incidents")
            .into_client_request()
            .expect("valid WebSocket request");
        request.headers_mut().insert(
            header::ORIGIN,
            HeaderValue::from_static("http://127.0.0.1:5173"),
        );
        request.headers_mut().insert(
            header::SEC_WEBSOCKET_PROTOCOL,
            HeaderValue::from_static("aiops.events.v1, aiops-ticket.first-ticket"),
        );
        let (mut first_socket, response) = tokio_tungstenite::connect_async(request)
            .await
            .expect("first authenticated WebSocket connection");
        assert_eq!(
            response.status(),
            axum::http::StatusCode::SWITCHING_PROTOCOLS
        );
        assert_eq!(
            response.headers()[header::SEC_WEBSOCKET_PROTOCOL],
            EVENT_PROTOCOL
        );
        wait_for_receivers(&events, 1).await;

        let first_event = event(1, IncidentStatus::Detectado);
        IncidentMonitor::new(FixedEventStore(first_event.clone()), publisher.clone())
            .accept(&[observed_service()])
            .await;
        let first_message = tokio::time::timeout(Duration::from_secs(2), first_socket.next())
            .await
            .expect("first event delivery timeout")
            .expect("first socket remains open")
            .expect("first event frame")
            .into_text()
            .expect("text event frame");
        let received: IncidentStatusEvent =
            serde_json::from_str(first_message.as_str()).expect("contract event JSON");
        assert_eq!(received, first_event);

        first_socket.close(None).await.expect("close first socket");
        wait_for_receivers(&events, 0).await;
        grant_ticket(&grants, "second-ticket", user_id).await;

        let mut request = format!("ws://{address}/api/v1/events/incidents")
            .into_client_request()
            .expect("valid reconnect request");
        request.headers_mut().insert(
            header::ORIGIN,
            HeaderValue::from_static("http://127.0.0.1:5173"),
        );
        request.headers_mut().insert(
            header::SEC_WEBSOCKET_PROTOCOL,
            HeaderValue::from_static("aiops.events.v1, aiops-ticket.second-ticket"),
        );
        let (mut second_socket, response) = tokio_tungstenite::connect_async(request)
            .await
            .expect("fresh-ticket WebSocket reconnect");
        assert_eq!(
            response.status(),
            axum::http::StatusCode::SWITCHING_PROTOCOLS
        );
        wait_for_receivers(&events, 1).await;

        let second_event = event(2, IncidentStatus::EnDiagnostico);
        IncidentMonitor::new(FixedEventStore(second_event.clone()), publisher)
            .accept(&[observed_service()])
            .await;
        let second_message = tokio::time::timeout(Duration::from_secs(2), second_socket.next())
            .await
            .expect("reconnected event delivery timeout")
            .expect("second socket remains open")
            .expect("second event frame")
            .into_text()
            .expect("text event frame");
        let received: IncidentStatusEvent =
            serde_json::from_str(second_message.as_str()).expect("contract event JSON");
        assert_eq!(received, second_event);

        server.abort();
    }
}
