use std::{
    collections::HashMap,
    time::{Duration, Instant},
};

use parking_lot::Mutex;
use ring::rand::{SecureRandom, SystemRandom};
use sha2::{Digest, Sha256};

use super::{SecurityError, base64_url_encode};

pub const DEFAULT_PKCE_TTL: Duration = Duration::from_secs(5 * 60);

#[derive(Clone, Debug, Eq, PartialEq)]
pub struct PkceChallenge {
    pub state: String,
    pub nonce: String,
    pub code_verifier: String,
    pub code_challenge: String,
}

#[derive(Clone, Debug)]
pub struct PkceFlowRecord {
    pub provider: String,
    pub code_verifier: String,
    pub nonce: String,
    pub redirect_uri: String,
    pub created_at: Instant,
    pub expires_at: Instant,
}

pub fn compute_s256_challenge(code_verifier: &str) -> String {
    let digest = Sha256::digest(code_verifier.as_bytes());
    base64_url_encode(&digest)
}

pub fn generate_pkce_challenge() -> Result<PkceChallenge, SecurityError> {
    let rng = SystemRandom::new();
    let code_verifier = random_base64url(&rng, 32)?;
    let state = random_base64url(&rng, 32)?;
    let nonce = random_base64url(&rng, 32)?;
    let code_challenge = compute_s256_challenge(&code_verifier);
    Ok(PkceChallenge {
        state,
        nonce,
        code_verifier,
        code_challenge,
    })
}

fn random_base64url(rng: &SystemRandom, byte_len: usize) -> Result<String, SecurityError> {
    let mut buf = vec![0_u8; byte_len];
    rng.fill(&mut buf)
        .map_err(|_| SecurityError::Session("cryptographic RNG failure".to_owned()))?;
    Ok(base64_url_encode(&buf))
}

#[derive(Debug)]
pub struct PkceStore {
    ttl: Duration,
    entries: Mutex<HashMap<String, PkceFlowRecord>>,
}

impl Default for PkceStore {
    fn default() -> Self {
        Self::new(DEFAULT_PKCE_TTL)
    }
}

impl PkceStore {
    pub fn new(ttl: Duration) -> Self {
        Self {
            ttl,
            entries: Mutex::new(HashMap::new()),
        }
    }

    pub fn issue(
        &self,
        provider: &str,
        redirect_uri: &str,
    ) -> Result<PkceChallenge, SecurityError> {
        let challenge = generate_pkce_challenge()?;
        let now = Instant::now();
        let record = PkceFlowRecord {
            provider: provider.trim().to_ascii_lowercase(),
            code_verifier: challenge.code_verifier.clone(),
            nonce: challenge.nonce.clone(),
            redirect_uri: redirect_uri.to_owned(),
            created_at: now,
            expires_at: now + self.ttl,
        };
        let mut guard = self.entries.lock();
        guard.retain(|_, value| value.expires_at > now);
        guard.insert(challenge.state.clone(), record);
        Ok(challenge)
    }

    pub fn consume(
        &self,
        expected_provider: &str,
        state: &str,
    ) -> Result<PkceFlowRecord, SecurityError> {
        if state.trim().is_empty() {
            return Err(SecurityError::InvalidState);
        }
        let now = Instant::now();
        let mut guard = self.entries.lock();
        guard.retain(|_, value| value.expires_at > now);
        let Some(record) = guard.remove(state) else {
            return Err(SecurityError::InvalidState);
        };
        if record.expires_at <= now
            || record.provider != expected_provider.trim().to_ascii_lowercase()
        {
            return Err(SecurityError::InvalidState);
        }
        Ok(record)
    }

    pub fn len(&self) -> usize {
        self.entries.lock().len()
    }

    pub fn is_empty(&self) -> bool {
        self.entries.lock().is_empty()
    }
}

#[cfg(test)]
mod tests {
    use std::time::Duration;

    use super::{PkceStore, compute_s256_challenge, generate_pkce_challenge};
    use crate::security::SecurityError;

    #[test]
    fn rfc7636_s256_vector_matches_expected_base64url_without_padding() {
        // RFC 7636 Appendix B test vector
        let verifier = "dBjftJeZ4CVP-mB92K27uhbUJU1p1r_wW1gFWFOEjXk";
        let expected = "E9Melhoa2OwvFrEMTJguCHaoeK1t8URWbuGJSstw-cM";
        let challenge = compute_s256_challenge(verifier);
        assert_eq!(challenge, expected);
        assert!(!challenge.contains('='));
        assert!(!challenge.contains('+'));
        assert!(!challenge.contains('/'));
    }

    #[test]
    fn pkce_challenge_uses_high_entropy_and_single_use_state() {
        let store = PkceStore::default();
        let c1 = store
            .issue(
                "google",
                "http://localhost:8080/api/v1/auth/oauth/google/callback",
            )
            .expect("issue first challenge");
        let c2 = store
            .issue(
                "google",
                "http://localhost:8080/api/v1/auth/oauth/google/callback",
            )
            .expect("issue second challenge");

        assert_ne!(c1.state, c2.state);
        assert_ne!(c1.nonce, c2.nonce);
        assert_ne!(c1.code_verifier, c2.code_verifier);
        assert_eq!(c1.code_challenge, compute_s256_challenge(&c1.code_verifier));

        // First consumption succeeds
        let consumed = store
            .consume("google", &c1.state)
            .expect("first consume succeeds");
        assert_eq!(consumed.code_verifier, c1.code_verifier);
        assert_eq!(consumed.nonce, c1.nonce);

        // Second consumption of the exact same state fails (replay protection)
        let replay = store.consume("google", &c1.state);
        assert!(matches!(replay, Err(SecurityError::InvalidState)));

        // Wrong provider consumes and rejects
        let wrong_provider = store.consume("github", &c2.state);
        assert!(matches!(wrong_provider, Err(SecurityError::InvalidState)));
        assert!(store.is_empty());
    }

    #[test]
    fn expired_pkce_state_is_rejected() {
        let store = PkceStore::new(Duration::from_millis(1));
        let challenge = store
            .issue("github", "http://localhost:8080/callback")
            .expect("issue challenge");
        std::thread::sleep(Duration::from_millis(15));
        let res = store.consume("github", &challenge.state);
        assert!(matches!(res, Err(SecurityError::InvalidState)));
    }

    #[test]
    fn generate_pkce_challenge_produces_valid_lengths() {
        let c = generate_pkce_challenge().expect("generate");
        assert_eq!(c.code_verifier.len(), 43);
        assert_eq!(c.state.len(), 43);
        assert_eq!(c.nonce.len(), 43);
        assert_eq!(c.code_challenge.len(), 43);
    }
}
