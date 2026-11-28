use std::num::NonZeroU64;

use uuid::Uuid;

use super::{AgentTransportError, wire};
use crate::features::agents::{
    commands::{
        application::ports::{ExecutorError, ExecutorObservation, ExecutorOutcome, TargetHealth},
        domain::{RecoveryAction, SignedCommand},
    },
    identity::domain::{AgentId, CorrelationId, IncidentId, TargetId},
    telemetry::{ContainerState, ContainerStatus},
};

fn uuid(value: &str) -> Result<Uuid, AgentTransportError> {
    Uuid::parse_str(value)
        .ok()
        .filter(|id| !id.is_nil())
        .ok_or(AgentTransportError::InvalidMessage)
}

fn validate_command(command: &SignedCommand) -> Result<(), AgentTransportError> {
    if command.protocol_version != 1
        || command.command_id.is_nil()
        || command.agent_id.is_nil()
        || command.target_id.is_nil()
        || command.incident_id.is_nil()
        || command.correlation_id.is_nil()
        || command.issued_at_unix_ms >= command.expires_at_unix_ms
    {
        return Err(AgentTransportError::InvalidMessage);
    }
    command
        .canonical_signing_bytes()
        .map_err(|_| AgentTransportError::InvalidMessage)?;
    Ok(())
}

/// Structural conversion only. The receiver still verifies the signature,
/// current policy, command lifetime and durable deduplication before execution.
pub fn encode_signed_command(
    command: &SignedCommand,
) -> Result<wire::SignedCommand, AgentTransportError> {
    validate_command(command)?;
    Ok(wire::SignedCommand {
        protocol_version: u32::from(command.protocol_version),
        command_id: command.command_id.to_string(),
        agent_id: command.agent_id.as_uuid().to_string(),
        target_id: command.target_id.as_uuid().to_string(),
        action: command.action as i32,
        incident_id: command.incident_id.as_uuid().to_string(),
        correlation_id: command.correlation_id.as_uuid().to_string(),
        issued_at_unix_ms: i64::try_from(command.issued_at_unix_ms)
            .map_err(|_| AgentTransportError::InvalidMessage)?,
        expires_at_unix_ms: i64::try_from(command.expires_at_unix_ms)
            .map_err(|_| AgentTransportError::InvalidMessage)?,
        policy_version: command.policy_version,
        policy_sha256: command.policy_digest.to_vec(),
        key_id: command.key_id.clone(),
        signature: command.signature.to_vec(),
    })
}

/// Decoding does not authenticate the Ed25519 signature.
pub fn decode_signed_command(
    message: wire::SignedCommand,
) -> Result<SignedCommand, AgentTransportError> {
    let command = SignedCommand {
        protocol_version: u16::try_from(message.protocol_version)
            .map_err(|_| AgentTransportError::InvalidMessage)?,
        command_id: uuid(&message.command_id)?,
        agent_id: AgentId::from_uuid(uuid(&message.agent_id)?),
        target_id: TargetId::from_uuid(uuid(&message.target_id)?),
        action: RecoveryAction::try_from(message.action)
            .map_err(|_| AgentTransportError::InvalidMessage)?,
        incident_id: IncidentId::from_uuid(uuid(&message.incident_id)?),
        correlation_id: CorrelationId::from_uuid(uuid(&message.correlation_id)?),
        issued_at_unix_ms: u64::try_from(message.issued_at_unix_ms)
            .map_err(|_| AgentTransportError::InvalidMessage)?,
        expires_at_unix_ms: u64::try_from(message.expires_at_unix_ms)
            .map_err(|_| AgentTransportError::InvalidMessage)?,
        policy_version: message.policy_version,
        policy_digest: message
            .policy_sha256
            .try_into()
            .map_err(|_| AgentTransportError::InvalidMessage)?,
        key_id: message.key_id,
        signature: message
            .signature
            .try_into()
            .map_err(|_| AgentTransportError::InvalidMessage)?,
    };
    validate_command(&command)?;
    Ok(command)
}

/// Bind the result to the authenticated stream and exact signed command.
/// No free-form agent reason text is copied into errors or logs.
pub fn decode_command_result(
    message: wire::CommandResult,
    command: &SignedCommand,
    authenticated_agent: AgentId,
    now_unix_ms: u64,
    maximum_age_ms: NonZeroU64,
) -> Result<ExecutorObservation, ExecutorError> {
    let id = |value: &str| uuid(value).map_err(|_| ExecutorError::InvalidResponse);
    if authenticated_agent.is_nil()
        || authenticated_agent != command.agent_id
        || id(&message.agent_id)? != authenticated_agent.as_uuid()
        || id(&message.command_id)? != command.command_id
        || id(&message.target_id)? != command.target_id.as_uuid()
        || id(&message.incident_id)? != command.incident_id.as_uuid()
        || id(&message.correlation_id)? != command.correlation_id.as_uuid()
    {
        return Err(ExecutorError::InvalidResponse);
    }
    // Protocol v1 FAILED/UNKNOWN results cannot prove the action never ran.
    // They must be reconciled, never converted into a safe pre-dispatch retry.
    match message.state {
        6 | 7 => return Err(ExecutorError::OutcomeUnknown),
        4 | 5 => {}
        _ => return Err(ExecutorError::InvalidResponse),
    }
    let started =
        u64::try_from(message.started_at_unix_ms).map_err(|_| ExecutorError::InvalidResponse)?;
    let finished =
        u64::try_from(message.finished_at_unix_ms).map_err(|_| ExecutorError::InvalidResponse)?;
    let observed =
        u64::try_from(message.observed_at_unix_ms).map_err(|_| ExecutorError::InvalidResponse)?;
    // A measurement belongs to this operation interval, whose execution must
    // have started before command expiry. Finishing does not establish recovery.
    if started < command.issued_at_unix_ms
        || started >= command.expires_at_unix_ms
        || started > observed
        || observed > finished
        || finished > now_unix_ms
    {
        return Err(ExecutorError::InvalidResponse);
    }
    let outcome = match message.outcome.ok_or(ExecutorError::InvalidResponse)? {
        wire::command_result::Outcome::Inspection(inspection) => {
            let status = match inspection.runtime_state {
                1 => ContainerStatus::Created,
                2 => ContainerStatus::Restarting,
                3 => ContainerStatus::Running,
                4 => ContainerStatus::Removing,
                5 => ContainerStatus::Paused,
                6 => ContainerStatus::Exited,
                7 => ContainerStatus::Dead,
                _ => return Err(ExecutorError::InvalidResponse),
            };
            let state = ContainerState {
                running: inspection.running,
                status,
            };
            if !state.is_consistent() {
                return Err(ExecutorError::InvalidResponse);
            }
            ExecutorOutcome::Inspected(state)
        }
        wire::command_result::Outcome::HealthCheck(check) => {
            ExecutorOutcome::HealthChecked(match check.health {
                1 => TargetHealth::Healthy,
                2 => TargetHealth::Unhealthy,
                3 => TargetHealth::Unknown,
                _ => return Err(ExecutorError::InvalidResponse),
            })
        }
        wire::command_result::Outcome::RestartAcknowledgement(_) => {
            ExecutorOutcome::RestartAcknowledged
        }
    };
    if message.state == 4 && outcome != ExecutorOutcome::RestartAcknowledged {
        return Err(ExecutorError::InvalidResponse);
    }
    let observation = ExecutorObservation {
        command_id: command.command_id,
        target_id: command.target_id,
        observed_at_unix_ms: observed,
        outcome,
    };
    observation.validate_for(command, now_unix_ms, maximum_age_ms.get())?;
    Ok(observation)
}
