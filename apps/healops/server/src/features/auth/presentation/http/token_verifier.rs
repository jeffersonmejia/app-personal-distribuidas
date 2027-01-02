use std::path::PathBuf;

use jsonwebtoken::{Algorithm, DecodingKey, Validation, decode};
use serde::Deserialize;
use uuid::Uuid;

use crate::features::auth::domain::{AioPsRole, AuthError, AuthenticatedUser};

pub trait AccessTokenVerifier: Send + Sync {
    fn verify(&self, token: &str) -> Result<AuthenticatedUser, AuthError>;
}

#[derive(Clone)]
pub struct Hs256TokenVerifier {
    key: DecodingKey,
    issuer: String,
}

impl Hs256TokenVerifier {
    pub fn from_env() -> Result<Self, AuthError> {
        let path = std::env::var_os("AIOPS_JWT_SIGNING_KEY_FILE")
            .map(PathBuf::from)
            .unwrap_or_else(|| PathBuf::from(".secrets/aiops-jwt-signing-key"));
        let issuer = std::env::var("AIOPS_JWT_ISSUER").unwrap_or_else(|_| "aiops".to_owned());
        Self::from_local_key_file(path, issuer)
    }

    pub fn from_local_key_file(
        path: impl Into<PathBuf>,
        issuer: impl Into<String>,
    ) -> Result<Self, AuthError> {
        let path = path.into();
        let metadata = std::fs::symlink_metadata(&path).map_err(|_| AuthError::Token)?;
        if !metadata.file_type().is_file() {
            return Err(AuthError::Token);
        }
        let mut key = std::fs::read(path).map_err(|_| AuthError::Token)?;
        while key.last().is_some_and(u8::is_ascii_whitespace) {
            key.pop();
        }
        while key.first().is_some_and(u8::is_ascii_whitespace) {
            key.remove(0);
        }
        if key.len() < 32 {
            return Err(AuthError::BootstrapUnavailable);
        }
        Ok(Self {
            key: DecodingKey::from_secret(&key).map_err(|_| AuthError::Token)?,
            issuer: issuer.into(),
        })
    }
}

#[derive(Deserialize)]
struct AccessClaims {
    iss: String,
    sub: String,
    uid: Uuid,
    name: String,
    role: String,
    roles: Vec<String>,
}

impl AccessTokenVerifier for Hs256TokenVerifier {
    fn verify(&self, token: &str) -> Result<AuthenticatedUser, AuthError> {
        if token.is_empty() || token.len() > 8_192 {
            return Err(AuthError::InvalidCredentials);
        }
        let mut validation = Validation::new(Algorithm::HS256);
        validation.set_issuer(&[self.issuer.as_str()]);
        validation.validate_exp = true;
        let claims = decode::<AccessClaims>(token, &self.key, &validation)
            .map_err(|_| AuthError::InvalidCredentials)?
            .claims;
        if claims.iss != self.issuer
            || claims.uid.is_nil()
            || claims.sub != claims.name.to_ascii_lowercase()
        {
            return Err(AuthError::InvalidCredentials);
        }
        let role = match claims.role.as_str() {
            "ADMIN" => AioPsRole::Admin,
            "DESARROLLADOR" => AioPsRole::Desarrollador,
            "OPERADOR" => AioPsRole::Operador,
            _ => return Err(AuthError::InvalidCredentials),
        };
        if claims.roles.len() != 1 || claims.roles[0] != claims.role {
            return Err(AuthError::InvalidCredentials);
        }
        Ok(AuthenticatedUser {
            id: claims.uid,
            username: claims.name,
            role,
            module_permissions: None,
        })
    }
}
