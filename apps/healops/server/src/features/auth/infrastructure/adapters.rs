use std::{fs, path::PathBuf};

use bcrypt::{hash, verify};
use jsonwebtoken::{Algorithm, EncodingKey, Header, encode};
use serde::Serialize;
use sha2::{Digest, Sha256};
use uuid::Uuid;

use crate::features::auth::{
    application::ports::{
        AccessTokenIssuer, BootstrapSecretVerifier, PasswordHasher, RefreshTokenValueGenerator,
    },
    domain::{
        AioPsRole, AuthError, AuthenticatedUser, IssuedAccessToken, MAX_BCRYPT_PASSWORD_BYTES,
    },
};

pub const BCRYPT_COST: u32 = 12;

#[derive(Clone, Default)]
pub struct BcryptPasswordHasher;

impl PasswordHasher for BcryptPasswordHasher {
    fn hash(&self, raw_password: &str) -> Result<String, AuthError> {
        if raw_password.is_empty() || raw_password.len() > MAX_BCRYPT_PASSWORD_BYTES {
            return Err(AuthError::InvalidPassword);
        }
        hash(raw_password, BCRYPT_COST).map_err(|_| AuthError::Token)
    }
}

pub fn verify_password(raw_password: &str, password_hash: &str) -> Result<bool, AuthError> {
    verify(raw_password, password_hash).map_err(|_| AuthError::InvalidCredentials)
}

#[derive(Clone)]
pub struct FileBootstrapSecretVerifier {
    expected_secret: String,
}

impl FileBootstrapSecretVerifier {
    pub fn from_env() -> Result<Self, AuthError> {
        let path = std::env::var_os("AIOPS_BOOTSTRAP_SECRET_FILE")
            .map(PathBuf::from)
            .ok_or(AuthError::BootstrapUnavailable)?;
        let secret = fs::read_to_string(path).map_err(|_| AuthError::BootstrapUnavailable)?;
        let secret = secret.trim_end().to_owned();
        if secret.is_empty() {
            return Err(AuthError::BootstrapUnavailable);
        }
        Ok(Self {
            expected_secret: secret,
        })
    }
}

impl BootstrapSecretVerifier for FileBootstrapSecretVerifier {
    fn matches(&self, presented_secret: &str) -> bool {
        constant_time_eq(self.expected_secret.as_bytes(), presented_secret.as_bytes())
    }
}

fn constant_time_eq(left: &[u8], right: &[u8]) -> bool {
    let mut difference = left.len() ^ right.len();
    let longest = left.len().max(right.len());
    for index in 0..longest {
        difference |= usize::from(
            left.get(index).copied().unwrap_or(0) ^ right.get(index).copied().unwrap_or(0),
        );
    }
    difference == 0
}

#[derive(Serialize)]
struct Claims<'a> {
    iss: &'a str,
    sub: &'a str,
    iat: u64,
    exp: u64,
    uid: Uuid,
    name: &'a str,
    role: &'a str,
    roles: [&'a str; 1],
}

#[derive(Clone)]
pub struct Hs256AccessTokenIssuer {
    key: EncodingKey,
    issuer: String,
}

impl Hs256AccessTokenIssuer {
    pub fn from_local_key_file(
        path: impl Into<PathBuf>,
        issuer: impl Into<String>,
    ) -> Result<Self, AuthError> {
        let key_path = path.into();
        let metadata = fs::symlink_metadata(&key_path).map_err(|_| AuthError::Token)?;
        if !metadata.file_type().is_file() {
            return Err(AuthError::Token);
        }
        let key = fs::read(&key_path).map_err(|_| AuthError::Token)?;
        let key = trim_ascii_whitespace(&key);
        if key.len() < 32 {
            return Err(AuthError::Token);
        }
        let issuer = issuer.into();
        if issuer.is_empty() {
            return Err(AuthError::Token);
        }
        Ok(Self {
            key: EncodingKey::from_secret(key).map_err(|_| AuthError::Token)?,
            issuer,
        })
    }

    pub fn from_env() -> Result<Self, AuthError> {
        let path = std::env::var_os("AIOPS_JWT_SIGNING_KEY_FILE")
            .map(PathBuf::from)
            .unwrap_or_else(|| PathBuf::from(".secrets/aiops-jwt-signing-key"));
        let issuer = std::env::var("AIOPS_JWT_ISSUER").unwrap_or_else(|_| "aiops".to_owned());
        Self::from_local_key_file(path, issuer)
    }
}

fn trim_ascii_whitespace(mut bytes: &[u8]) -> &[u8] {
    while bytes.last().is_some_and(u8::is_ascii_whitespace) {
        bytes = &bytes[..bytes.len() - 1];
    }
    bytes
}

impl AccessTokenIssuer for Hs256AccessTokenIssuer {
    fn issue(
        &self,
        user: &AuthenticatedUser,
        issued_at_unix_ms: u64,
        lifetime_seconds: u64,
    ) -> Result<IssuedAccessToken, AuthError> {
        let issued_at = issued_at_unix_ms / 1000;
        let expires_at = issued_at
            .checked_add(lifetime_seconds)
            .ok_or(AuthError::Token)?;
        let role = match user.role {
            AioPsRole::Admin => "ADMIN",
            AioPsRole::Desarrollador => "DESARROLLADOR",
            AioPsRole::Operador => "OPERADOR",
        };
        let subject = user.username.to_ascii_lowercase();
        let claims = Claims {
            iss: &self.issuer,
            sub: &subject,
            iat: issued_at,
            exp: expires_at,
            uid: user.id,
            name: &user.username,
            role,
            roles: [role],
        };
        let value = encode(&Header::new(Algorithm::HS256), &claims, &self.key)
            .map_err(|_| AuthError::Token)?;
        Ok(IssuedAccessToken {
            value,
            issued_at_unix_ms,
            expires_at_unix_ms: expires_at * 1000,
        })
    }
}

#[derive(Clone, Default)]
pub struct SecureRefreshTokenValueGenerator;

impl RefreshTokenValueGenerator for SecureRefreshTokenValueGenerator {
    fn generate(&self) -> Result<String, AuthError> {
        let mut bytes = [0u8; 32];
        bytes[..16].copy_from_slice(Uuid::new_v4().as_bytes());
        bytes[16..].copy_from_slice(Uuid::new_v4().as_bytes());
        Ok(base64_url_no_pad(&bytes))
    }

    fn hash(&self, raw_token: &str) -> Result<String, AuthError> {
        Ok(hex::encode(Sha256::digest(raw_token.as_bytes())))
    }
}

fn base64_url_no_pad(bytes: &[u8]) -> String {
    const TABLE: &[u8; 64] = b"ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-_";
    let mut result = String::with_capacity((bytes.len() * 4).div_ceil(3));
    for chunk in bytes.chunks(3) {
        let value = (u32::from(chunk[0]) << 16)
            | (u32::from(*chunk.get(1).unwrap_or(&0)) << 8)
            | u32::from(*chunk.get(2).unwrap_or(&0));
        result.push(TABLE[((value >> 18) & 63) as usize] as char);
        result.push(TABLE[((value >> 12) & 63) as usize] as char);
        if chunk.len() > 1 {
            result.push(TABLE[((value >> 6) & 63) as usize] as char);
        }
        if chunk.len() > 2 {
            result.push(TABLE[(value & 63) as usize] as char);
        }
    }
    result
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde::Deserialize;

    #[derive(Deserialize)]
    struct DecodedClaims {
        iss: String,
        sub: String,
        uid: Uuid,
        role: String,
        roles: Vec<String>,
    }

    #[test]
    fn bcrypt_hashes_and_verifies_password() {
        let encoded = BcryptPasswordHasher.hash("correct horse").unwrap();
        assert!(encoded.starts_with("$2b$12$"));
        assert!(verify_password("correct horse", &encoded).unwrap());
        assert!(!verify_password("wrong", &encoded).unwrap());
    }

    #[test]
    fn jwt_preserves_expected_hs256_claims() {
        let dir = tempfile::tempdir().unwrap();
        let key_path = dir.path().join("signing-key");
        fs::write(&key_path, [b'a'; 32]).unwrap();
        let issuer = Hs256AccessTokenIssuer::from_local_key_file(key_path, "aiops").unwrap();
        let user = AuthenticatedUser {
            id: Uuid::new_v4(),
            username: "admin".into(),
            role: AioPsRole::Admin,
            module_permissions: None,
        };
        let token = issuer.issue(&user, 1_700_000_000_000, 900).unwrap();
        let mut validation = jsonwebtoken::Validation::new(Algorithm::HS256);
        validation.validate_exp = false;
        let decoded = jsonwebtoken::decode::<DecodedClaims>(
            &token.value,
            &jsonwebtoken::DecodingKey::from_secret(&[b'a'; 32]).unwrap(),
            &validation,
        )
        .unwrap();
        assert_eq!(decoded.claims.iss, "aiops");
        assert_eq!(decoded.claims.sub, "admin");
        assert_eq!(decoded.claims.uid, user.id);
        assert_eq!(decoded.claims.role, "ADMIN");
        assert_eq!(decoded.claims.roles, ["ADMIN"]);
        assert_eq!(token.expires_at_unix_ms, 1_700_000_900_000);
    }

    #[test]
    fn signing_key_must_be_local_regular_and_at_least_32_bytes() {
        let dir = tempfile::tempdir().unwrap();
        let key_path = dir.path().join("small");
        fs::write(&key_path, b"too short").unwrap();
        assert!(Hs256AccessTokenIssuer::from_local_key_file(key_path, "aiops").is_err());
    }
}
