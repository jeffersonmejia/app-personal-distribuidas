use std::{
    collections::{BTreeSet, HashMap},
    num::{NonZeroU64, NonZeroUsize},
    sync::{Arc, Mutex},
    time::Duration,
};

use async_trait::async_trait;
use tokio::sync::{mpsc, oneshot};
use tokio_stream::wrappers::ReceiverStream;
use tonic::{Request, Response, Status, Streaming};
use uuid::Uuid;

use super::{codec, mtls::PeerIdentityRegistry, wire};
use crate::features::agents::{
    commands::{
        application::ports::{ExecutorError, ExecutorObservation, RecoveryExecutor},
        domain::{RecoveryAction, SignedCommand},
    },
    identity::domain::AgentId,
};

pub type TransportClock = Arc<dyn Fn() -> u64 + Send + Sync>;
type Reply = Result<ExecutorObservation, ExecutorError>;
type Outbound = mpsc::Sender<Result<wire::ControllerMessage, Status>>;

fn checked_deadline(milliseconds: NonZeroU64) -> Option<tokio::time::Instant> {
    std::time::Instant::now()
        .checked_add(Duration::from_millis(milliseconds.get()))
        .map(tokio::time::Instant::from_std)
}

struct PendingCommand {
    command: SignedCommand,
    result: Option<oneshot::Sender<Reply>>,
    accepted: bool,
}

struct Session {
    id: Uuid,
    outbound: Outbound,
    capabilities: BTreeSet<RecoveryAction>,
    policy_digest: Option<[u8; 32]>,
    pending: HashMap<Uuid, PendingCommand>,
}

/// Process-local routing only; durable command deduplication remains on the
/// agent and dispatch reservations remain in PostgreSQL. No action is enabled.
pub struct SessionRegistry {
    sessions: Mutex<HashMap<AgentId, Session>>,
    maximum_agents: NonZeroUsize,
    maximum_pending: NonZeroUsize,
}

impl SessionRegistry {
    pub fn new(maximum_agents: NonZeroUsize, maximum_pending: NonZeroUsize) -> Self {
        Self {
            sessions: Mutex::new(HashMap::new()),
            maximum_agents,
            maximum_pending,
        }
    }

    fn remove_session(&self, agent: AgentId, id: Uuid) {
        if let Ok(mut sessions) = self.sessions.lock() {
            if sessions.get(&agent).is_some_and(|session| session.id == id) {
                // Dropping pending senders wakes waiters with uncertain outcomes.
                sessions.remove(&agent);
            }
        }
    }

    fn remove_pending(&self, agent: AgentId, session_id: Uuid, command: Uuid) {
        if let Ok(mut sessions) = self.sessions.lock() {
            if let Some(session) = sessions.get_mut(&agent).filter(|s| s.id == session_id) {
                session.pending.remove(&command);
            }
        }
    }
}

struct SessionLease {
    registry: Arc<SessionRegistry>,
    agent: AgentId,
    id: Uuid,
}

impl Drop for SessionLease {
    fn drop(&mut self) {
        self.registry.remove_session(self.agent, self.id);
    }
}

struct PendingLease {
    registry: Arc<SessionRegistry>,
    agent: AgentId,
    session_id: Uuid,
    command: Uuid,
}

impl Drop for PendingLease {
    fn drop(&mut self) {
        self.registry
            .remove_pending(self.agent, self.session_id, self.command);
    }
}

pub struct ConnectedAgentExecutor {
    registry: Arc<SessionRegistry>,
    clock: TransportClock,
    result_timeout_ms: NonZeroU64,
}

impl ConnectedAgentExecutor {
    pub fn new(
        registry: Arc<SessionRegistry>,
        clock: TransportClock,
        result_timeout_ms: NonZeroU64,
    ) -> Self {
        Self {
            registry,
            clock,
            result_timeout_ms,
        }
    }
}

#[async_trait]
impl RecoveryExecutor for ConnectedAgentExecutor {
    async fn execute(&self, command: &SignedCommand) -> Reply {
        let deadline =
            checked_deadline(self.result_timeout_ms).ok_or(ExecutorError::Unavailable)?;
        let encoded = codec::encode_signed_command(command).map_err(|_| ExecutorError::Rejected)?;
        let now = (self.clock)();
        if now < command.issued_at_unix_ms || now >= command.expires_at_unix_ms {
            return Err(ExecutorError::StaleCommand);
        }
        let (sender, receiver) = oneshot::channel();
        let session_id = {
            let mut sessions = self
                .registry
                .sessions
                .lock()
                .map_err(|_| ExecutorError::Unavailable)?;
            let session = sessions
                .get_mut(&command.agent_id)
                .ok_or(ExecutorError::Unavailable)?;
            if !session.capabilities.contains(&command.action) {
                return Err(ExecutorError::NotAllowed);
            }
            if session.policy_digest != Some(command.policy_digest) {
                return Err(ExecutorError::StaleCommand);
            }
            if session.pending.contains_key(&command.command_id) {
                return Err(ExecutorError::TargetBusy);
            }
            if session.pending.len() >= self.registry.maximum_pending.get() {
                return Err(ExecutorError::Unavailable);
            }
            // Acquiring the registry lock can wait. Recheck both clocks before
            // inserting or enqueueing a command, while non-delivery is certain.
            let now = (self.clock)();
            if now < command.issued_at_unix_ms || now >= command.expires_at_unix_ms {
                return Err(ExecutorError::StaleCommand);
            }
            if tokio::time::Instant::now() >= deadline {
                return Err(ExecutorError::Unavailable);
            }
            let sent_at = i64::try_from(now).map_err(|_| ExecutorError::Rejected)?;
            session.pending.insert(
                command.command_id,
                PendingCommand {
                    command: command.clone(),
                    result: Some(sender),
                    accepted: false,
                },
            );
            let message = wire::ControllerMessage {
                protocol_version: 1,
                message_id: Uuid::new_v4().to_string(),
                correlation_id: command.correlation_id.as_uuid().to_string(),
                sent_at_unix_ms: sent_at,
                body: Some(wire::controller_message::Body::SignedCommand(encoded)),
            };
            if session.outbound.try_send(Ok(message)).is_err() {
                session.pending.remove(&command.command_id);
                return Err(ExecutorError::Unavailable);
            }
            session.id
        };
        let _lease = PendingLease {
            registry: Arc::clone(&self.registry),
            agent: command.agent_id,
            session_id,
            command: command.command_id,
        };
        // Once queued to the authenticated stream, timeout/disconnect cannot
        // establish non-delivery. Never retry a possibly executed restart.
        match tokio::time::timeout_at(deadline, receiver).await {
            Ok(Ok(result)) => result,
            _ => Err(ExecutorError::OutcomeUnknown),
        }
    }
}

pub struct ControlPlaneService {
    registry: Arc<SessionRegistry>,
    identities: Arc<PeerIdentityRegistry>,
    clock: TransportClock,
    handshake_timeout_ms: NonZeroU64,
    maximum_observation_age_ms: NonZeroU64,
}

impl ControlPlaneService {
    pub fn new(
        registry: Arc<SessionRegistry>,
        identities: Arc<PeerIdentityRegistry>,
        clock: TransportClock,
        handshake_timeout_ms: NonZeroU64,
        maximum_observation_age_ms: NonZeroU64,
    ) -> Self {
        Self {
            registry,
            identities,
            clock,
            handshake_timeout_ms,
            maximum_observation_age_ms,
        }
    }
}

fn parse_id(value: &str) -> Result<Uuid, Status> {
    Uuid::parse_str(value)
        .ok()
        .filter(|id| !id.is_nil())
        .ok_or_else(|| Status::invalid_argument("invalid identifier"))
}

fn validate_envelope(
    message: &wire::AgentMessage,
    now: u64,
    maximum_age: u64,
) -> Result<(), Status> {
    parse_id(&message.message_id)?;
    parse_id(&message.correlation_id)?;
    let sent = u64::try_from(message.sent_at_unix_ms)
        .map_err(|_| Status::invalid_argument("invalid timestamp"))?;
    if message.protocol_version != 1 || sent > now || now - sent > maximum_age {
        return Err(Status::invalid_argument("invalid message envelope"));
    }
    Ok(())
}

fn controller_message(
    body: wire::controller_message::Body,
    correlation: &str,
    now: u64,
) -> Result<wire::ControllerMessage, Status> {
    Ok(wire::ControllerMessage {
        protocol_version: 1,
        message_id: Uuid::new_v4().to_string(),
        correlation_id: correlation.to_owned(),
        sent_at_unix_ms: i64::try_from(now)
            .map_err(|_| Status::internal("invalid controller clock"))?,
        body: Some(body),
    })
}

#[tonic::async_trait]
impl wire::control_plane_server::ControlPlane for ControlPlaneService {
    type ConnectStream = ReceiverStream<Result<wire::ControllerMessage, Status>>;

    async fn connect(
        &self,
        request: Request<Streaming<wire::AgentMessage>>,
    ) -> Result<Response<Self::ConnectStream>, Status> {
        let authenticated = self
            .identities
            .authenticate_request(&request)
            .map_err(|_| Status::unauthenticated("untrusted agent identity"))?;
        let agent = authenticated.agent_id();
        let mut incoming = request.into_inner();
        if self.handshake_timeout_ms.get() < 3_000 {
            return Err(Status::invalid_argument(
                "transport timeout must allow heartbeats",
            ));
        }
        let handshake_deadline = checked_deadline(self.handshake_timeout_ms)
            .ok_or_else(|| Status::invalid_argument("invalid transport timeout"))?;
        let heartbeat_seconds = u32::try_from((self.handshake_timeout_ms.get() / 2_000).max(1))
            .map_err(|_| Status::invalid_argument("invalid heartbeat interval"))?;
        if u64::from(heartbeat_seconds) * 1_000 >= self.handshake_timeout_ms.get() {
            return Err(Status::invalid_argument(
                "idle timeout must exceed heartbeat interval",
            ));
        }
        let first = tokio::time::timeout_at(handshake_deadline, incoming.message())
            .await
            .map_err(|_| Status::deadline_exceeded("registration timed out"))??
            .ok_or_else(|| Status::invalid_argument("registration required"))?;
        validate_envelope(
            &first,
            (self.clock)(),
            self.maximum_observation_age_ms.get(),
        )?;
        let register = match first.body {
            Some(wire::agent_message::Body::Register(register)) => register,
            _ => return Err(Status::invalid_argument("registration required")),
        };
        if parse_id(&register.agent_id)? != agent.as_uuid()
            || register.agent_version.is_empty()
            || register.agent_version.len() > 128
            || register.capabilities.is_empty()
            || register.capabilities.len() > 3
            || !(register.local_policy_digest.is_empty()
                || (register.local_policy_digest.len() == 64
                    && register
                        .local_policy_digest
                        .bytes()
                        .all(|b| b.is_ascii_digit() || (b'a'..=b'f').contains(&b))))
        {
            return Err(Status::invalid_argument("invalid registration"));
        }
        let policy_digest: Option<[u8; 32]> = if register.local_policy_digest.is_empty() {
            None
        } else {
            Some(
                hex::decode(&register.local_policy_digest)
                    .map_err(|_| Status::invalid_argument("invalid policy digest"))?
                    .try_into()
                    .map_err(|_| Status::invalid_argument("invalid policy digest"))?,
            )
        };
        let mut capabilities = BTreeSet::new();
        for capability in register.capabilities {
            let action = RecoveryAction::try_from(capability)
                .map_err(|_| Status::invalid_argument("unknown capability"))?;
            if !capabilities.insert(action) {
                return Err(Status::invalid_argument("duplicate capability"));
            }
        }
        let capacity = self.registry.maximum_pending.get();
        if capacity > tokio::sync::Semaphore::MAX_PERMITS {
            return Err(Status::resource_exhausted("invalid stream capacity"));
        }
        let (outbound, receiver) = mpsc::channel(capacity);
        let session_id = Uuid::new_v4();
        {
            let mut sessions = self
                .registry
                .sessions
                .lock()
                .map_err(|_| Status::unavailable("session registry unavailable"))?;
            if sessions.contains_key(&agent) {
                return Err(Status::already_exists("agent already connected"));
            }
            if sessions.len() >= self.registry.maximum_agents.get() {
                return Err(Status::resource_exhausted("agent capacity reached"));
            }
            // Queue registration first, before the session becomes routable.
            let registered = controller_message(
                wire::controller_message::Body::RegisterResponse(wire::RegisterResponse {
                    accepted: true,
                    reason_code: String::new(),
                    heartbeat_interval_seconds: heartbeat_seconds,
                }),
                &first.correlation_id,
                (self.clock)(),
            )?;
            outbound
                .try_send(Ok(registered))
                .map_err(|_| Status::unavailable("stream unavailable"))?;
            sessions.insert(
                agent,
                Session {
                    id: session_id,
                    outbound: outbound.clone(),
                    capabilities,
                    policy_digest,
                    pending: HashMap::new(),
                },
            );
        }
        let lease = SessionLease {
            registry: Arc::clone(&self.registry),
            agent,
            id: session_id,
        };
        let registry = Arc::clone(&self.registry);
        let clock = Arc::clone(&self.clock);
        let maximum_age = self.maximum_observation_age_ms;
        let idle_timeout_ms = self.handshake_timeout_ms;
        tokio::spawn(async move {
            let _lease = lease;
            loop {
                let Some(deadline) = checked_deadline(idle_timeout_ms) else {
                    break;
                };
                let message = match tokio::time::timeout_at(deadline, incoming.message()).await {
                    Ok(Ok(Some(message))) => message,
                    _ => break,
                };
                if validate_envelope(&message, clock(), maximum_age.get()).is_err() {
                    break;
                }
                if handle_message(
                    &registry,
                    agent,
                    session_id,
                    &outbound,
                    message,
                    &clock,
                    maximum_age,
                    heartbeat_seconds,
                )
                .is_err()
                {
                    break;
                }
            }
        });
        Ok(Response::new(ReceiverStream::new(receiver)))
    }
}

fn handle_message(
    registry: &SessionRegistry,
    agent: AgentId,
    session_id: Uuid,
    outbound: &Outbound,
    message: wire::AgentMessage,
    clock: &TransportClock,
    maximum_age: NonZeroU64,
    heartbeat_seconds: u32,
) -> Result<(), Status> {
    let now = clock();
    match message
        .body
        .ok_or_else(|| Status::invalid_argument("message body required"))?
    {
        wire::agent_message::Body::Heartbeat(heartbeat) => {
            if parse_id(&heartbeat.agent_id)? != agent.as_uuid() {
                return Err(Status::permission_denied("agent mismatch"));
            }
            let response = controller_message(
                wire::controller_message::Body::HeartbeatAcknowledgement(
                    wire::HeartbeatAcknowledgement {
                        heartbeat_interval_seconds: heartbeat_seconds,
                    },
                ),
                &message.correlation_id,
                now,
            )?;
            outbound
                .try_send(Ok(response))
                .map_err(|_| Status::resource_exhausted("stream backpressure"))?;
        }
        wire::agent_message::Body::CommandResult(result) => {
            let command_id = parse_id(&result.command_id)?;
            let (command, sender) = {
                let mut sessions = registry
                    .sessions
                    .lock()
                    .map_err(|_| Status::unavailable("session registry unavailable"))?;
                let session = sessions
                    .get_mut(&agent)
                    .filter(|s| s.id == session_id)
                    .ok_or_else(|| Status::unavailable("session ended"))?;
                let pending = session
                    .pending
                    .get_mut(&command_id)
                    .ok_or_else(|| Status::invalid_argument("unexpected command result"))?;
                let sender = pending
                    .result
                    .take()
                    .ok_or_else(|| Status::invalid_argument("duplicate command result"))?;
                // Retain the ID until the waiting execute future drops its
                // lease; another caller cannot redispatch during delivery.
                (pending.command.clone(), sender)
            };
            let result = if message.correlation_id == command.correlation_id.as_uuid().to_string() {
                codec::decode_command_result(result, &command, agent, now, maximum_age)
            } else {
                Err(ExecutorError::InvalidResponse)
            };
            let malformed = matches!(result, Err(ExecutorError::InvalidResponse));
            let _ = sender.send(result);
            if malformed {
                return Err(Status::invalid_argument("invalid command result"));
            }
        }
        wire::agent_message::Body::CommandAcknowledgement(ack) => {
            if parse_id(&ack.agent_id)? != agent.as_uuid() {
                return Err(Status::permission_denied("agent mismatch"));
            }
            let command_id = parse_id(&ack.command_id)?;
            let changed = u64::try_from(ack.changed_at_unix_ms)
                .map_err(|_| Status::invalid_argument("invalid acknowledgement time"))?;
            let mut sessions = registry
                .sessions
                .lock()
                .map_err(|_| Status::unavailable("session registry unavailable"))?;
            let session = sessions
                .get_mut(&agent)
                .filter(|s| s.id == session_id)
                .ok_or_else(|| Status::unavailable("session ended"))?;
            let pending = session
                .pending
                .get_mut(&command_id)
                .ok_or_else(|| Status::invalid_argument("unexpected acknowledgement"))?;
            if changed < pending.command.issued_at_unix_ms
                || changed > now
                || now.saturating_sub(changed) > maximum_age.get()
                || (ack.state == 3 && changed >= pending.command.expires_at_unix_ms)
                || message.correlation_id != pending.command.correlation_id.as_uuid().to_string()
                || !matches!(ack.state, 2 | 3)
            {
                return Err(Status::invalid_argument("invalid acknowledgement"));
            }
            if ack.state == 2 {
                let sender = pending
                    .result
                    .take()
                    .ok_or_else(|| Status::invalid_argument("duplicate acknowledgement"))?;
                // REJECTED after ACCEPTED cannot establish that the action
                // never ran; retain controller-side uncertainty.
                let reason = if pending.accepted {
                    ExecutorError::OutcomeUnknown
                } else {
                    ExecutorError::Rejected
                };
                let _ = sender.send(Err(reason));
            } else {
                pending.accepted = true;
            }
        }
        // Telemetry/policy sync need their own validated application ports.
        // Unsupported messages are rejected rather than fabricating observations.
        _ => return Err(Status::unimplemented("unsupported agent message")),
    }
    Ok(())
}
