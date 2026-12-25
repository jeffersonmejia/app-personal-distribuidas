use std::{fmt, fs, path::PathBuf};

use ring::{
    aead::{AES_256_GCM, Aad, LessSafeKey, NONCE_LEN, Nonce, UnboundKey},
    rand::{SecureRandom, SystemRandom},
};
use sha2::{Digest, Sha256};
use thiserror::Error;
use uuid::Uuid;

#[derive(Clone, Copy, Debug, Error, Eq, PartialEq)]
pub enum SecretCryptoError {
    #[error("secrets encryption key file is unavailable or invalid")]
    InvalidKeyFile,
    #[error("failed to generate cryptographic nonce")]
    RandomFailed,
    #[error("secret encryption failed")]
    EncryptFailed,
    #[error("secret decryption failed")]
    DecryptFailed,
}

#[derive(Clone)]
pub struct SecretCipher {
    key: LessSafeKey,
    rng: SystemRandom,
}

impl fmt::Debug for SecretCipher {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        f.debug_struct("SecretCipher").finish_non_exhaustive()
    }
}

impl SecretCipher {
    pub fn from_env() -> Result<Self, SecretCryptoError> {
        let path = std::env::var_os("AIOPS_SECRETS_KEY_FILE")
            .filter(|value| !value.is_empty())
            .map(PathBuf::from)
            .or_else(|| {
                std::env::var_os("AIOPS_JWT_SIGNING_KEY_FILE")
                    .filter(|value| !value.is_empty())
                    .map(PathBuf::from)
            })
            .unwrap_or_else(|| PathBuf::from(".secrets/aiops-jwt-signing-key"));
        Self::from_key_file(path)
    }

    pub fn from_key_file(path: impl Into<PathBuf>) -> Result<Self, SecretCryptoError> {
        let path = path.into();
        let metadata =
            fs::symlink_metadata(&path).map_err(|_| SecretCryptoError::InvalidKeyFile)?;
        if !metadata.file_type().is_file() {
            return Err(SecretCryptoError::InvalidKeyFile);
        }
        let mut raw = fs::read(path).map_err(|_| SecretCryptoError::InvalidKeyFile)?;
        while raw.last().is_some_and(u8::is_ascii_whitespace) {
            raw.pop();
        }
        while raw.first().is_some_and(u8::is_ascii_whitespace) {
            raw.remove(0);
        }
        Self::from_key_bytes(&raw)
    }

    pub fn from_key_bytes(key_material: &[u8]) -> Result<Self, SecretCryptoError> {
        if key_material.len() < 32 {
            return Err(SecretCryptoError::InvalidKeyFile);
        }
        let derived = Sha256::new_with_prefix(b"healops-secrets-aes256gcm-v1:")
            .chain_update(key_material)
            .finalize();
        let unbound = UnboundKey::new(&AES_256_GCM, &derived)
            .map_err(|_| SecretCryptoError::InvalidKeyFile)?;
        Ok(Self {
            key: LessSafeKey::new(unbound),
            rng: SystemRandom::new(),
        })
    }

    pub fn encrypt(
        &self,
        application_id: Uuid,
        secret_key: &str,
        key_version: i32,
        plaintext: &str,
    ) -> Result<(Vec<u8>, Vec<u8>), SecretCryptoError> {
        let mut nonce_bytes = [0_u8; NONCE_LEN];
        self.rng
            .fill(&mut nonce_bytes)
            .map_err(|_| SecretCryptoError::RandomFailed)?;
        let aad_str = format!("{application_id}:{secret_key}:{key_version}");
        let mut in_out = plaintext.as_bytes().to_vec();
        self.key
            .seal_in_place_append_tag(
                Nonce::assume_unique_for_key(nonce_bytes),
                Aad::from(aad_str.as_bytes()),
                &mut in_out,
            )
            .map_err(|_| SecretCryptoError::EncryptFailed)?;
        Ok((in_out, nonce_bytes.to_vec()))
    }

    pub fn decrypt(
        &self,
        application_id: Uuid,
        secret_key: &str,
        key_version: i32,
        nonce: &[u8],
        ciphertext: &[u8],
    ) -> Result<String, SecretCryptoError> {
        let nonce_bytes: [u8; NONCE_LEN] = nonce
            .try_into()
            .map_err(|_| SecretCryptoError::DecryptFailed)?;
        let aad_str = format!("{application_id}:{secret_key}:{key_version}");
        let mut in_out = ciphertext.to_vec();
        let plaintext = self
            .key
            .open_in_place(
                Nonce::assume_unique_for_key(nonce_bytes),
                Aad::from(aad_str.as_bytes()),
                &mut in_out,
            )
            .map_err(|_| SecretCryptoError::DecryptFailed)?;
        String::from_utf8(plaintext.to_vec()).map_err(|_| SecretCryptoError::DecryptFailed)
    }
}

pub fn mask_secret_preview(plaintext: &str) -> String {
    let count = plaintext.chars().count();
    if count >= 8 {
        let mut tail: Vec<char> = plaintext.chars().rev().take(4).collect();
        tail.reverse();
        let suffix: String = tail.into_iter().collect();
        format!("••••{suffix}")
    } else {
        "••••••••".to_owned()
    }
}

#[cfg(test)]
mod tests {
    use std::io::Write;
    use tempfile::NamedTempFile;
    use uuid::Uuid;

    use super::{SecretCipher, SecretCryptoError, mask_secret_preview};

    #[test]
    fn roundtrip_aes_256_gcm_and_aad_binding() {
        let cipher = SecretCipher::from_key_bytes(&[7_u8; 32]).expect("valid 32-byte key");
        let app_id = Uuid::new_v4();
        let (ciphertext, nonce) = cipher
            .encrypt(app_id, "API_TOKEN", 1, "super-secret-value-1234")
            .expect("encrypt succeeds");
        assert_eq!(nonce.len(), 12);
        assert_ne!(ciphertext, b"super-secret-value-1234");

        let decrypted = cipher
            .decrypt(app_id, "API_TOKEN", 1, &nonce, &ciphertext)
            .expect("decrypt succeeds");
        assert_eq!(decrypted, "super-secret-value-1234");

        assert_eq!(
            cipher.decrypt(app_id, "API_TOKEN", 2, &nonce, &ciphertext),
            Err(SecretCryptoError::DecryptFailed)
        );
        assert_eq!(
            cipher.decrypt(app_id, "OTHER_TOKEN", 1, &nonce, &ciphertext),
            Err(SecretCryptoError::DecryptFailed)
        );
        assert_eq!(
            cipher.decrypt(Uuid::new_v4(), "API_TOKEN", 1, &nonce, &ciphertext),
            Err(SecretCryptoError::DecryptFailed)
        );
    }

    #[test]
    fn key_file_loader_validates_regular_file_and_minimum_length() {
        let mut short_file = NamedTempFile::new().expect("temp file");
        writeln!(short_file, "too-short").unwrap();
        assert_eq!(
            SecretCipher::from_key_file(short_file.path()).unwrap_err(),
            SecretCryptoError::InvalidKeyFile
        );

        let mut valid_file = NamedTempFile::new().expect("temp file");
        writeln!(valid_file, "  0123456789abcdef0123456789abcdef  ").unwrap();
        assert!(SecretCipher::from_key_file(valid_file.path()).is_ok());
    }

    #[test]
    fn mask_preview_hides_short_and_reveals_last_four_for_long_secrets() {
        assert_eq!(mask_secret_preview("abc"), "••••••••");
        assert_eq!(mask_secret_preview("1234567"), "••••••••");
        assert_eq!(mask_secret_preview("12345678"), "••••5678");
        assert_eq!(mask_secret_preview("my-secret-token-wxyz"), "••••wxyz");
    }
}
