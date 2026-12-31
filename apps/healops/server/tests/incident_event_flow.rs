use std::{
    collections::HashSet,
    env,
    sync::{
        Arc,
        atomic::{AtomicUsize, Ordering},
    },
    time::Duration,
};

use aiops_platform::{
    features::{
        auth::domain::{AioPsRole, AuthenticatedUser},
        incidents::{
            application::{
                ports::{IncidentEventPublisher, SecureTicketTokenGenerator, TicketStoreError},
                services::{EventTicketService, IncidentMonitor},
            },
            domain::{
                EventTicket, IncidentStatus, IncidentStatusEvent, ObservationState,
                ServiceObservation,
            },
            infrastructure::{
                InMemoryEventTicketGrantStore, PostgresIncidentObservationStore,
                PostgresIncidentReader, PostgresNotificationReader,
            },
            presentation::{IncidentHttpState, router as incident_router, websocket},
        },
    },
    runtime::migrations,
};
use async_trait::async_trait;
use axum::{
    Router,
    extract::Request,
    http::{HeaderValue, StatusCode, header},
    middleware::{self, Next},
    response::Response,
};
use deadpool_postgres::{Config as PgConfig, Pool, Runtime, tokio_postgres::NoTls};
use futures_util::StreamExt;
use tokio::{net::TcpListener, sync::broadcast};
use tokio_tungstenite::tungstenite::client::IntoClientRequest;
use uuid::Uuid;

const TEST_ORIGIN: &str = "http://127.0.0.1:5173";
const EVENT_PROTOCOL: &str = "aiops.events.v1";

#[derive(Clone)]
struct TestTicketGenerator(Arc<AtomicUsize>);

impl SecureTicketTokenGenerator for TestTicketGenerator {
    fn generate(&self) -> Result<String, TicketStoreError> {
        let sequence = self.0.fetch_add(1, Ordering::Relaxed);
        Ok(format!("integration-ticket-{sequence}"))
    }
}

struct ActiveTestAccount;

#[async_trait]
impl websocket::SocketAccountStatus for ActiveTestAccount {
    async fn is_active(&self, _user_id: Uuid) -> Result<bool, ()> {
        Ok(true)
    }
}

#[derive(Clone)]
struct BroadcastPublisher(broadcast::Sender<IncidentStatusEvent>);

impl IncidentEventPublisher for BroadcastPublisher {
    fn publish(
        &self,
        event: &IncidentStatusEvent,
    ) -> Result<(), aiops_platform::features::incidents::application::ports::IncidentPublishError>
    {
        let _ = self.0.send(event.clone());
        Ok(())
    }
}

async fn attach_test_identity(mut request: Request, next: Next) -> Response {
    request.extensions_mut().insert(AuthenticatedUser {
        id: Uuid::from_u128(0xA10_5001),
        username: "integration-operator".into(),
        role: AioPsRole::Operador,
        module_permissions: None,
    });
    next.run(request).await
}

fn isolated_pool() -> Pool {
    let database_url = env::var("AIOPS_TEST_DATABASE_URL")
        .expect("AIOPS_TEST_DATABASE_URL must target disposable PostgreSQL on 127.0.0.1:55441");
    let mut config = PgConfig::new();
    config.url = Some(database_url);
    let postgres = config
        .get_pg_config()
        .expect("valid disposable PostgreSQL URL");
    assert!(postgres.get_hosts().iter().all(|host| matches!(
        host,
        deadpool_postgres::tokio_postgres::config::Host::Tcp(host) if host == "127.0.0.1"
    )));
    assert_eq!(postgres.get_ports(), &[55441]);
    assert_eq!(postgres.get_dbname(), Some("aiops_db"));
    assert_eq!(postgres.get_user(), Some("aiops_app"));
    config
        .create_pool(Some(Runtime::Tokio1), NoTls)
        .expect("pool for disposable PostgreSQL")
}

async fn next_status_event(
    socket: &mut tokio_tungstenite::WebSocketStream<
        tokio_tungstenite::MaybeTlsStream<tokio::net::TcpStream>,
    >,
) -> IncidentStatusEvent {
    let message = tokio::time::timeout(Duration::from_secs(3), socket.next())
        .await
        .expect("incident event delivery timeout")
        .expect("socket remains open")
        .expect("websocket frame")
        .into_text()
        .expect("server sends text event frames");
    serde_json::from_str(message.as_str()).expect("versioned incident event JSON")
}

async fn wait_for_receivers(sender: &broadcast::Sender<IncidentStatusEvent>, expected: usize) {
    tokio::time::timeout(Duration::from_secs(2), async {
        while sender.receiver_count() != expected {
            tokio::time::sleep(Duration::from_millis(10)).await;
        }
    })
    .await
    .expect("WebSocket subscription state");
}

async fn issue_ticket(client: &reqwest::Client, base_url: &str) -> EventTicket {
    let response = client
        .post(format!("{base_url}/api/v1/events/tickets"))
        .send()
        .await
        .expect("ticket REST request");
    assert_eq!(response.status(), StatusCode::CREATED);
    response
        .json()
        .await
        .expect("ticket REST response contract")
}

async fn connect_socket(
    address: std::net::SocketAddr,
    ticket: &EventTicket,
) -> tokio_tungstenite::WebSocketStream<tokio_tungstenite::MaybeTlsStream<tokio::net::TcpStream>> {
    let mut request = format!("ws://{address}{}", ticket.web_socket_path)
        .into_client_request()
        .expect("valid WebSocket request");
    request
        .headers_mut()
        .insert(header::ORIGIN, HeaderValue::from_static(TEST_ORIGIN));
    request.headers_mut().insert(
        header::SEC_WEBSOCKET_PROTOCOL,
        HeaderValue::from_str(&format!(
            "{}, aiops-ticket.{}",
            ticket.subprotocol, ticket.ticket
        ))
        .expect("valid test ticket subprotocol"),
    );
    let (socket, response) = tokio_tungstenite::connect_async(request)
        .await
        .expect("authenticated Rust WebSocket connection");
    assert_eq!(response.status(), StatusCode::SWITCHING_PROTOCOLS);
    assert_eq!(
        response.headers()[header::SEC_WEBSOCKET_PROTOCOL],
        EVENT_PROTOCOL
    );
    socket
}

fn observation(
    service_id: &str,
    state: ObservationState,
    observed_at: String,
) -> ServiceObservation {
    ServiceObservation {
        service_id: service_id.to_owned(),
        service_name: "Integration target".into(),
        kind: "SERVICE".into(),
        state,
        observed_at: Some(observed_at),
        requests_per_second: Some(if state == ObservationState::Down {
            0.0
        } else {
            3.0
        }),
        http_p95_milliseconds: Some(12.0),
        http5xx_rate: Some(0.0),
    }
}

fn timestamp(seconds_after_now: i64) -> String {
    (chrono::Utc::now() + chrono::TimeDelta::seconds(seconds_after_now))
        .to_rfc3339_opts(chrono::SecondsFormat::Micros, true)
}

#[tokio::test]
#[ignore = "requires disposable PostgreSQL with AIOps migrations V1–V5 on 127.0.0.1:55441"]
async fn postgres_incident_event_reaches_socket_and_reconnect_restores_authoritative_state() {
    let pool = isolated_pool();
    migrations::apply(&pool)
        .await
        .expect("apply AIOps migrations to the disposable test database");

    let service_id = format!("integration-{}", Uuid::new_v4().simple());
    let grants = InMemoryEventTicketGrantStore::default();
    let tickets = Arc::new(EventTicketService::new(
        grants.clone(),
        TestTicketGenerator(Arc::new(AtomicUsize::new(0))),
    ));
    let (events, _) = broadcast::channel(16);
    let incident_store = PostgresIncidentObservationStore::new(pool.clone());
    let monitor = IncidentMonitor::new(incident_store, BroadcastPublisher(events.clone()));
    let incidents = Arc::new(PostgresIncidentReader::new(pool.clone()));
    let http = incident_router(IncidentHttpState {
        incidents,
        notifications: Arc::new(PostgresNotificationReader::new(pool.clone())),
        tickets,
    })
    .layer(middleware::from_fn(attach_test_identity));
    let sockets = websocket::router(websocket::IncidentWebSocketState::new(
        Arc::new(grants),
        HashSet::from([TEST_ORIGIN.to_owned()]),
        events.clone(),
        Arc::new(ActiveTestAccount),
    ));
    let app: Router = http.merge(sockets);
    let listener = TcpListener::bind("127.0.0.1:0")
        .await
        .expect("bind ephemeral test listener");
    let address = listener.local_addr().expect("test listener address");
    let server = tokio::spawn(async move { axum::serve(listener, app).await });
    let base_url = format!("http://{address}");
    let client = reqwest::Client::new();

    let first_ticket = issue_ticket(&client, &base_url).await;
    assert_eq!(first_ticket.expires_in_seconds, 30);
    let mut first_socket = connect_socket(address, &first_ticket).await;
    wait_for_receivers(&events, 1).await;

    monitor
        .accept(&[observation(
            &service_id,
            ObservationState::Down,
            timestamp(0),
        )])
        .await;
    let detected = next_status_event(&mut first_socket).await;
    assert_eq!(detected.event_type, "incident.status.v1");
    assert_eq!(detected.schema_version, 1);
    assert_eq!(detected.payload.status, IncidentStatus::Detectado);

    first_socket.close(None).await.expect("close first socket");
    wait_for_receivers(&events, 0).await;
    monitor
        .accept(&[observation(&service_id, ObservationState::Up, timestamp(1))])
        .await;

    let second_ticket = issue_ticket(&client, &base_url).await;
    assert_ne!(first_ticket.ticket, second_ticket.ticket);
    let mut second_socket = connect_socket(address, &second_ticket).await;
    wait_for_receivers(&events, 1).await;

    let detail_response = client
        .get(format!(
            "{base_url}/api/v1/incidents/{}",
            detected.incident_id
        ))
        .send()
        .await
        .expect("reconnect REST detail request");
    assert_eq!(detail_response.status(), StatusCode::OK);
    let detail: serde_json::Value = detail_response.json().await.expect("incident detail JSON");
    assert_eq!(detail["status"], "RESUELTO");
    assert_eq!(detail["serviceId"], service_id);

    monitor
        .accept(&[observation(
            &service_id,
            ObservationState::Down,
            timestamp(2),
        )])
        .await;
    let reopened = next_status_event(&mut second_socket).await;
    assert_eq!(reopened.event_type, "incident.status.v1");
    assert_eq!(reopened.payload.status, IncidentStatus::Detectado);
    assert_ne!(reopened.incident_id, detected.incident_id);

    second_socket
        .close(None)
        .await
        .expect("close second socket");
    wait_for_receivers(&events, 0).await;
    let mut connection = pool.get().await.expect("cleanup connection");
    let transaction = connection
        .transaction()
        .await
        .expect("start cleanup transaction");
    transaction
        .execute(
            "DELETE FROM aiops.ops_incident_events WHERE incident_id IN (SELECT id FROM aiops.ops_incidents WHERE service_id=$1)",
            &[&service_id],
        )
        .await
        .expect("remove integration events");
    transaction
        .execute(
            "DELETE FROM aiops.ops_incidents WHERE service_id=$1",
            &[&service_id],
        )
        .await
        .expect("remove integration incidents");
    transaction
        .commit()
        .await
        .expect("commit integration cleanup");
    server.abort();
}
