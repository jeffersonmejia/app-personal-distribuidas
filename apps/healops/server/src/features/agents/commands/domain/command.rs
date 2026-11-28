use std::collections::BTreeMap;

use ed25519_dalek::{Signature, Verifier, VerifyingKey};
use thiserror::Error;
use uuid::Uuid;

use crate::features::{
    agents::commands::domain::{LocalPolicy, RecoveryAction},
    agents::identity::domain::{AgentId, CorrelationId, IncidentId, TargetId},
};

const SIGNING_DOMAIN: &[u8] = b"AIOPS_COMMAND\0";
const COMMAND_PROTOCOL_VERSION: u16 = 1;
const MAX_KEY_ID_BYTES: usize = 64;

#[derive(Clone, Debug, Eq, PartialEq)]
pub struct SignedCommand {
    pub protocol_version: u16,
    pub command_id: Uuid,
    pub agent_id: AgentId,
    pub target_id: TargetId,
    pub action: RecoveryAction,
    pub incident_id: IncidentId,
    pub correlation_id: CorrelationId,
    pub issued_at_unix_ms: u64,
    pub expires_at_unix_ms: u64,
    pub policy_version: u64,
    pub policy_digest: [u8; 32],
    pub key_id: String,
    pub signature: [u8; 64],
}

impl SignedCommand {
    /// Encodes fields in the protocol's fixed order, independent of Protobuf or JSON bytes.
    pub fn canonical_signing_bytes(&self) -> Result<Vec<u8>, CommandValidationError> {
        validate_key_id(&self.key_id)?;
        let key_id = self.key_id.as_bytes();
        let key_id_len =
            u16::try_from(key_id.len()).map_err(|_| CommandValidationError::InvalidKeyId)?;
        let mut bytes = Vec::with_capacity(160);
        bytes.extend_from_slice(SIGNING_DOMAIN);
        bytes.extend_from_slice(&self.protocol_version.to_be_bytes());
        bytes.extend_from_slice(self.command_id.as_bytes());
        bytes.extend_from_slice(self.agent_id.as_bytes());
        bytes.extend_from_slice(self.target_id.as_bytes());
        bytes.push(self.action as u8);
        bytes.extend_from_slice(self.incident_id.as_bytes());
        bytes.extend_from_slice(self.correlation_id.as_bytes());
        bytes.extend_from_slice(&self.issued_at_unix_ms.to_be_bytes());
        bytes.extend_from_slice(&self.expires_at_unix_ms.to_be_bytes());
        bytes.extend_from_slice(&self.policy_version.to_be_bytes());
        bytes.extend_from_slice(&self.policy_digest);
        bytes.extend_from_slice(&key_id_len.to_be_bytes());
        bytes.extend_from_slice(key_id);
        Ok(bytes)
    }
}

#[derive(Debug, Error, Eq, PartialEq)]
pub enum CommandValidationError {
    #[error("command was addressed to a different agent")]
    WrongAgent,
    #[error("command contains a nil identifier")]
    NilIdentifier,
    #[error("command key identifier is malformed")]
    InvalidKeyId,
    #[error("command signing key is not trusted")]
    UntrustedKey,
    #[error("command signature is invalid")]
    InvalidSignature,
    #[error("command version is unsupported")]
    UnsupportedVersion,
    #[error("command was issued too far in the future")]
    IssuedTooFarInFuture,
    #[error("command has expired")]
    Expired,
    #[error("command time range is invalid")]
    InvalidTimeRange,
    #[error("command lifetime exceeds the configured limit")]
    LifetimeTooLong,
    #[error("command policy version or digest does not match the local policy")]
    PolicyMismatch,
    #[error("target is not allowed by the local policy")]
    TargetNotAllowed,
    #[error("action is not allowed by the local policy")]
    ActionNotAllowed,
}

pub struct CommandVerifier {
    agent_id: AgentId,
    trusted_keys: BTreeMap<String, VerifyingKey>,
    max_lifetime_ms: u64,
    max_clock_skew_ms: u64,
}

impl CommandVerifier {
    pub fn new(
        agent_id: AgentId,
        trusted_keys: BTreeMap<String, VerifyingKey>,
        max_lifetime_ms: u64,
        max_clock_skew_ms: u64,
    ) -> Self {
        Self {
            agent_id,
            trusted_keys,
            max_lifetime_ms,
            max_clock_skew_ms,
        }
    }

    pub fn verify(
        &self,
        command: &SignedCommand,
        local_policy: &LocalPolicy,
        now_unix_ms: u64,
    ) -> Result<(), CommandValidationError> {
        if command.agent_id != self.agent_id {
            return Err(CommandValidationError::WrongAgent);
        }
        if command.protocol_version != COMMAND_PROTOCOL_VERSION {
            return Err(CommandValidationError::UnsupportedVersion);
        }
        if command.command_id.is_nil()
            || command.agent_id.is_nil()
            || command.target_id.is_nil()
            || command.incident_id.is_nil()
            || command.correlation_id.is_nil()
        {
            return Err(CommandValidationError::NilIdentifier);
        }
        if command.issued_at_unix_ms >= command.expires_at_unix_ms {
            return Err(CommandValidationError::InvalidTimeRange);
        }
        if command.expires_at_unix_ms - command.issued_at_unix_ms > self.max_lifetime_ms {
            return Err(CommandValidationError::LifetimeTooLong);
        }
        if command.issued_at_unix_ms > now_unix_ms.saturating_add(self.max_clock_skew_ms) {
            return Err(CommandValidationError::IssuedTooFarInFuture);
        }
        if command.expires_at_unix_ms < now_unix_ms.saturating_sub(self.max_clock_skew_ms) {
            return Err(CommandValidationError::Expired);
        }
        if command.policy_version != local_policy.version()
            || command.policy_digest != *local_policy.digest()
        {
            return Err(CommandValidationError::PolicyMismatch);
        }
        if !local_policy.allows_target(command.target_id) {
            return Err(CommandValidationError::TargetNotAllowed);
        }
        if !local_policy.allows(command.target_id, command.action) {
            return Err(CommandValidationError::ActionNotAllowed);
        }
        let canonical_bytes = command.canonical_signing_bytes()?;
        let key = self
            .trusted_keys
            .get(&command.key_id)
            .ok_or(CommandValidationError::UntrustedKey)?;
        let signature = Signature::from_bytes(&command.signature);
        key.verify(&canonical_bytes, &signature)
            .map_err(|_| CommandValidationError::InvalidSignature)
    }
}

fn validate_key_id(key_id: &str) -> Result<(), CommandValidationError> {
    if key_id.is_empty()
        || key_id.len() > MAX_KEY_ID_BYTES
        || !key_id
            .bytes()
            .all(|byte| byte.is_ascii_alphanumeric() || matches!(byte, b'-' | b'_'))
    {
        return Err(CommandValidationError::InvalidKeyId);
    }
    Ok(())
}

#[cfg(test)]
mod tests {
    use std::collections::{BTreeMap, BTreeSet};

    use ed25519_dalek::{Signer, SigningKey};
    use uuid::Uuid;

    use super::{COMMAND_PROTOCOL_VERSION, CommandValidationError, CommandVerifier, SignedCommand};
    use crate::features::{
        agents::commands::domain::{LocalPolicy, RecoveryAction},
        agents::identity::domain::{AgentId, CorrelationId, IncidentId, TargetId},
    };

    fn fixture() -> (SignedCommand, SigningKey, LocalPolicy, AgentId) {
        let key = SigningKey::from_bytes(&[7; 32]);
        let agent_id =
            AgentId::from_uuid(Uuid::parse_str("ffeeddcc-bbaa-9988-7766-554433221100").unwrap());
        let target_id = TargetId::from_uuid(Uuid::from_u128(1));
        let policy = LocalPolicy::from_allowlist(
            7,
            [0xaa; 32],
            BTreeMap::from([(
                target_id,
                BTreeSet::from([RecoveryAction::RestartApprovedContainer]),
            )]),
        );
        let mut command = SignedCommand {
            protocol_version: COMMAND_PROTOCOL_VERSION,
            command_id: Uuid::parse_str("00112233-4455-6677-8899-aabbccddeeff").unwrap(),
            agent_id,
            target_id,
            action: RecoveryAction::RestartApprovedContainer,
            incident_id: IncidentId::from_uuid(Uuid::from_u128(u128::from_be_bytes([0x11; 16]))),
            correlation_id: CorrelationId::from_uuid(Uuid::from_u128(u128::from_be_bytes(
                [0x22; 16],
            ))),
            issued_at_unix_ms: 1_000,
            expires_at_unix_ms: 1_200,
            policy_version: 7,
            policy_digest: [0xaa; 32],
            key_id: "key-1".to_owned(),
            signature: [0; 64],
        };
        command.signature = key
            .sign(&command.canonical_signing_bytes().unwrap())
            .to_bytes();
        (command, key, policy, agent_id)
    }

    #[test]
    fn canonical_encoding_matches_the_versioned_golden_vector() {
        let (command, _, _, _) = fixture();
        let expected = concat!(
            "41494f50535f434f4d4d414e4400",
            "0001",
            "00112233445566778899aabbccddeeff",
            "ffeeddccbbaa99887766554433221100",
            "00000000000000000000000000000001",
            "03",
            "11111111111111111111111111111111",
            "22222222222222222222222222222222",
            "00000000000003e8",
            "00000000000004b0",
            "0000000000000007",
            "aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa",
            "0005",
            "6b65792d31"
        );
        assert_eq!(
            hex::encode(command.canonical_signing_bytes().unwrap()),
            expected
        );
    }

    #[test]
    fn validates_signature_audience_time_policy_and_action() {
        let (command, signing_key, policy, agent_id) = fixture();
        let verifier = CommandVerifier::new(
            agent_id,
            BTreeMap::from([("key-1".to_owned(), signing_key.verifying_key())]),
            1_000,
            30,
        );
        assert_eq!(verifier.verify(&command, &policy, 1_100), Ok(()));

        let mut altered = command.clone();
        altered.expires_at_unix_ms = 1_250;
        assert_eq!(
            verifier.verify(&altered, &policy, 1_100),
            Err(CommandValidationError::InvalidSignature),
        );
        assert_eq!(
            verifier.verify(&command, &policy, 1_231),
            Err(CommandValidationError::Expired),
        );
        assert_eq!(
            verifier.verify(&command, &policy, 900),
            Err(CommandValidationError::IssuedTooFarInFuture),
        );
    }

    #[test]
    fn rejects_recipient_policy_and_untrusted_key_mismatch() {
        let (command, signing_key, policy, agent_id) = fixture();
        let verifier = CommandVerifier::new(
            AgentId::from_uuid(Uuid::from_u128(999)),
            BTreeMap::from([("key-1".to_owned(), signing_key.verifying_key())]),
            1_000,
            30,
        );
        assert_eq!(
            verifier.verify(&command, &policy, 1_100),
            Err(CommandValidationError::WrongAgent),
        );

        let verifier = CommandVerifier::new(agent_id, BTreeMap::new(), 1_000, 30);
        assert_eq!(
            verifier.verify(&command, &policy, 1_100),
            Err(CommandValidationError::UntrustedKey),
        );

        let stale_policy = LocalPolicy::deny_all(8, [0; 32]);
        let verifier = CommandVerifier::new(
            agent_id,
            BTreeMap::from([("key-1".to_owned(), signing_key.verifying_key())]),
            1_000,
            30,
        );
        assert_eq!(
            verifier.verify(&command, &stale_policy, 1_100),
            Err(CommandValidationError::PolicyMismatch),
        );
    }

    #[test]
    fn rejects_action_not_explicitly_allowed_for_the_target() {
        let (mut command, signing_key, _, agent_id) = fixture();
        command.action = RecoveryAction::Inspect;
        command.signature = signing_key
            .sign(&command.canonical_signing_bytes().unwrap())
            .to_bytes();
        let policy = LocalPolicy::from_allowlist(
            7,
            [0xaa; 32],
            BTreeMap::from([(
                command.target_id,
                BTreeSet::from([RecoveryAction::RestartApprovedContainer]),
            )]),
        );
        let verifier = CommandVerifier::new(
            agent_id,
            BTreeMap::from([("key-1".to_owned(), signing_key.verifying_key())]),
            1_000,
            30,
        );
        assert_eq!(
            verifier.verify(&command, &policy, 1_100),
            Err(CommandValidationError::ActionNotAllowed),
        );
    }
}
