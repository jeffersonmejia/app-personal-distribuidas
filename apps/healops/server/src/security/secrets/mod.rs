use std::{collections::HashMap, fmt, fs, path::PathBuf};

use deadpool_postgres::Pool;
use parking_lot::RwLock;
use ring::{
    aead::{AES_256_GCM, Aad, LessSafeKey, NONCE_LEN, Nonce, UnboundKey},
    rand::{SecureRandom, SystemRandom},
};
use serde::Serialize;
use sha2::{Digest, Sha256};
use uuid::Uuid;

use super::SecurityError;

#[derive(Clone, Copy, Debug, Eq, PartialEq, Hash)]
pub enum SecretSection {
    Ml,
    Google,
    Github,
    Paypal,
    Azure,
    Aws,
    General,
}

impl SecretSection {
    pub fn as_str(self) -> &'static str {
        match self {
            Self::Ml => "ml",
            Self::Google => "google",
            Self::Github => "github",
            Self::Paypal => "paypal",
            Self::Azure => "azure",
            Self::Aws => "aws",
            Self::General => "general",
        }
    }

    pub fn parse(raw: &str) -> Option<Self> {
        match raw.trim().to_ascii_lowercase().as_str() {
            "ml" => Some(Self::Ml),
            "google" => Some(Self::Google),
            "github" => Some(Self::Github),
            "paypal" => Some(Self::Paypal),
            "azure" => Some(Self::Azure),
            "aws" => Some(Self::Aws),
            "general" => Some(Self::General),
            _ => None,
        }
    }
}

#[derive(Clone, Copy, Debug)]
pub struct SecretKeySpec {
    pub key: &'static str,
    pub section: SecretSection,
    pub label: &'static str,
    pub sensitive: bool,
    pub required: bool,
    pub description: &'static str,
}

pub const SECRET_CATALOG: &[SecretKeySpec] = &[
    // ML section
    SecretKeySpec {
        key: "ML_GITHUB_REPO",
        section: SecretSection::Ml,
        label: "ML GitHub Repository",
        sensitive: false,
        required: false,
        description: "Repository in owner/repo format containing ML training artifacts.",
    },
    SecretKeySpec {
        key: "ML_GITHUB_BRANCH",
        section: SecretSection::Ml,
        label: "ML GitHub Branch",
        sensitive: false,
        required: false,
        description: "Branch used to pull ML artifacts (e.g. main).",
    },
    SecretKeySpec {
        key: "ML_GITHUB_TOKEN",
        section: SecretSection::Ml,
        label: "ML GitHub Token",
        sensitive: true,
        required: false,
        description: "Optional GitHub token for private ML repository access.",
    },
    SecretKeySpec {
        key: "ML_ONNX_MODEL_PATH",
        section: SecretSection::Ml,
        label: "ONNX Model Path",
        sensitive: false,
        required: false,
        description: "Local filesystem path to the active ONNX model artifact.",
    },
    // Google OAuth section
    SecretKeySpec {
        key: "GOOGLE_CLIENT_ID",
        section: SecretSection::Google,
        label: "Google Client ID",
        sensitive: false,
        required: true,
        description: "OAuth 2.0 Client ID from Google Cloud Console.",
    },
    SecretKeySpec {
        key: "GOOGLE_CLIENT_SECRET",
        section: SecretSection::Google,
        label: "Google Client Secret",
        sensitive: true,
        required: true,
        description: "OAuth 2.0 Client Secret from Google Cloud Console.",
    },
    SecretKeySpec {
        key: "GOOGLE_REDIRECT_URI",
        section: SecretSection::Google,
        label: "Google Redirect URI",
        sensitive: false,
        required: false,
        description: "Authorized callback URI registered in Google OAuth.",
    },
    // GitHub OAuth section
    SecretKeySpec {
        key: "GITHUB_CLIENT_ID",
        section: SecretSection::Github,
        label: "GitHub Client ID",
        sensitive: false,
        required: true,
        description: "OAuth App Client ID from GitHub Developer Settings.",
    },
    SecretKeySpec {
        key: "GITHUB_CLIENT_SECRET",
        section: SecretSection::Github,
        label: "GitHub Client Secret",
        sensitive: true,
        required: true,
        description: "OAuth App Client Secret from GitHub Developer Settings.",
    },
    SecretKeySpec {
        key: "GITHUB_REDIRECT_URI",
        section: SecretSection::Github,
        label: "GitHub Redirect URI",
        sensitive: false,
        required: false,
        description: "Authorized callback URI registered in GitHub OAuth App.",
    },
    // PayPal section
    SecretKeySpec {
        key: "PAYPAL_ENV",
        section: SecretSection::Paypal,
        label: "PayPal Environment",
        sensitive: false,
        required: false,
        description: "PayPal environment: sandbox or live.",
    },
    SecretKeySpec {
        key: "PAYPAL_CLIENT_ID",
        section: SecretSection::Paypal,
        label: "PayPal Client ID",
        sensitive: false,
        required: true,
        description: "PayPal REST API Client ID.",
    },
    SecretKeySpec {
        key: "PAYPAL_CLIENT_SECRET",
        section: SecretSection::Paypal,
        label: "PayPal Client Secret",
        sensitive: true,
        required: true,
        description: "PayPal REST API Client Secret.",
    },
    SecretKeySpec {
        key: "PAYPAL_PLAN_ID_PRO",
        section: SecretSection::Paypal,
        label: "PayPal Pro Plan ID",
        sensitive: false,
        required: true,
        description: "PayPal Billing Plan ID for the Pro subscription tier.",
    },
    SecretKeySpec {
        key: "PAYPAL_WEBHOOK_ID",
        section: SecretSection::Paypal,
        label: "PayPal Webhook ID",
        sensitive: false,
        required: true,
        description: "PayPal Webhook ID used to verify incoming webhook signatures.",
    },
    SecretKeySpec {
        key: "PAYPAL_RETURN_URL",
        section: SecretSection::Paypal,
        label: "PayPal Return URL",
        sensitive: false,
        required: false,
        description: "Frontend URL where PayPal redirects after subscription approval.",
    },
    SecretKeySpec {
        key: "PAYPAL_CANCEL_URL",
        section: SecretSection::Paypal,
        label: "PayPal Cancel URL",
        sensitive: false,
        required: false,
        description: "Frontend URL where PayPal redirects if checkout is cancelled.",
    },
    // Azure Cloud section
    SecretKeySpec {
        key: "CLOUD_PROVIDER",
        section: SecretSection::Azure,
        label: "Active Cloud Provider",
        sensitive: false,
        required: false,
        description: "Active cloud provider: azure or aws.",
    },
    SecretKeySpec {
        key: "AZURE_TENANT_ID",
        section: SecretSection::Azure,
        label: "Azure Tenant ID",
        sensitive: false,
        required: false,
        description: "Microsoft Entra ID Tenant UUID.",
    },
    SecretKeySpec {
        key: "AZURE_CLIENT_ID",
        section: SecretSection::Azure,
        label: "Azure Client ID",
        sensitive: false,
        required: false,
        description: "Azure Service Principal Application (client) ID.",
    },
    SecretKeySpec {
        key: "AZURE_CLIENT_SECRET",
        section: SecretSection::Azure,
        label: "Azure Client Secret",
        sensitive: true,
        required: false,
        description: "Azure Service Principal client secret.",
    },
    SecretKeySpec {
        key: "AZURE_SUBSCRIPTION_ID",
        section: SecretSection::Azure,
        label: "Azure Subscription ID",
        sensitive: false,
        required: false,
        description: "Target Azure Subscription UUID.",
    },
    // AWS Cloud section
    SecretKeySpec {
        key: "AWS_ACCESS_KEY_ID",
        section: SecretSection::Aws,
        label: "AWS Access Key ID",
        sensitive: true,
        required: false,
        description: "AWS IAM or Academy Learner Lab Access Key ID.",
    },
    SecretKeySpec {
        key: "AWS_SECRET_ACCESS_KEY",
        section: SecretSection::Aws,
        label: "AWS Secret Access Key",
        sensitive: true,
        required: false,
        description: "AWS IAM or Academy Learner Lab Secret Access Key.",
    },
    SecretKeySpec {
        key: "AWS_SESSION_TOKEN",
        section: SecretSection::Aws,
        label: "AWS Session Token",
        sensitive: true,
        required: false,
        description: "Optional temporary STS session token (required for AWS Academy).",
    },
    SecretKeySpec {
        key: "AWS_REGION",
        section: SecretSection::Aws,
        label: "AWS Region",
        sensitive: false,
        required: false,
        description: "AWS region (e.g. us-east-1).",
    },
];

pub fn catalog_spec(key: &str) -> Option<&'static SecretKeySpec> {
    SECRET_CATALOG.iter().find(|spec| spec.key == key)
}

#[derive(Clone)]
pub struct PlatformSecretCipher {
    key: LessSafeKey,
    rng: SystemRandom,
}

impl fmt::Debug for PlatformSecretCipher {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        f.debug_struct("PlatformSecretCipher")
            .finish_non_exhaustive()
    }
}

impl PlatformSecretCipher {
    pub fn from_env() -> Result<Self, SecurityError> {
        let path = std::env::var_os("AIOPS_SECRETS_KEY_FILE")
            .filter(|v| !v.is_empty())
            .map(PathBuf::from)
            .or_else(|| {
                std::env::var_os("AIOPS_JWT_SIGNING_KEY_FILE")
                    .filter(|v| !v.is_empty())
                    .map(PathBuf::from)
            })
            .unwrap_or_else(|| PathBuf::from(".secrets/aiops-jwt-signing-key"));
        Self::from_key_file(path)
    }

    pub fn from_key_file(path: impl Into<PathBuf>) -> Result<Self, SecurityError> {
        let path = path.into();
        let metadata = fs::symlink_metadata(&path).map_err(|_| {
            SecurityError::SecretStore("encryption key file unavailable".to_owned())
        })?;
        if !metadata.file_type().is_file() {
            return Err(SecurityError::SecretStore(
                "encryption key path is not a regular file".to_owned(),
            ));
        }
        let mut raw = fs::read(&path)
            .map_err(|_| SecurityError::SecretStore("unable to read encryption key".to_owned()))?;
        while raw.last().is_some_and(u8::is_ascii_whitespace) {
            raw.pop();
        }
        while raw.first().is_some_and(u8::is_ascii_whitespace) {
            raw.remove(0);
        }
        Self::from_key_bytes(&raw)
    }

    pub fn from_key_bytes(key_material: &[u8]) -> Result<Self, SecurityError> {
        if key_material.len() < 32 {
            return Err(SecurityError::SecretStore(
                "encryption key material must be at least 32 bytes".to_owned(),
            ));
        }
        let derived = Sha256::new_with_prefix(b"healops-platform-secrets-aes256gcm-v1:")
            .chain_update(key_material)
            .finalize();
        let unbound = UnboundKey::new(&AES_256_GCM, &derived)
            .map_err(|_| SecurityError::SecretStore("invalid AES-256-GCM key".to_owned()))?;
        Ok(Self {
            key: LessSafeKey::new(unbound),
            rng: SystemRandom::new(),
        })
    }

    pub fn encrypt(
        &self,
        secret_key: &str,
        key_version: i32,
        plaintext: &str,
    ) -> Result<(Vec<u8>, Vec<u8>), SecurityError> {
        let mut nonce_bytes = [0_u8; NONCE_LEN];
        self.rng
            .fill(&mut nonce_bytes)
            .map_err(|_| SecurityError::SecretStore("failed to generate nonce".to_owned()))?;
        let aad = format!("platform:{secret_key}:{key_version}");
        let mut in_out = plaintext.as_bytes().to_vec();
        self.key
            .seal_in_place_append_tag(
                Nonce::assume_unique_for_key(nonce_bytes),
                Aad::from(aad.as_bytes()),
                &mut in_out,
            )
            .map_err(|_| SecurityError::SecretStore("secret encryption failed".to_owned()))?;
        Ok((in_out, nonce_bytes.to_vec()))
    }

    pub fn decrypt(
        &self,
        secret_key: &str,
        key_version: i32,
        nonce: &[u8],
        ciphertext: &[u8],
    ) -> Result<String, SecurityError> {
        let nonce_bytes: [u8; NONCE_LEN] = nonce
            .try_into()
            .map_err(|_| SecurityError::SecretStore("invalid nonce length".to_owned()))?;
        let aad = format!("platform:{secret_key}:{key_version}");
        let mut in_out = ciphertext.to_vec();
        let plaintext = self
            .key
            .open_in_place(
                Nonce::assume_unique_for_key(nonce_bytes),
                Aad::from(aad.as_bytes()),
                &mut in_out,
            )
            .map_err(|_| SecurityError::SecretStore("secret decryption failed".to_owned()))?;
        String::from_utf8(plaintext.to_vec()).map_err(|_| {
            SecurityError::SecretStore("decrypted secret is not valid UTF-8".to_owned())
        })
    }
}

pub fn mask_secret_preview(plaintext: &str) -> String {
    let trimmed = plaintext.trim();
    let count = trimmed.chars().count();
    if count >= 8 {
        let mut tail: Vec<char> = trimmed.chars().rev().take(4).collect();
        tail.reverse();
        let suffix: String = tail.into_iter().collect();
        format!("••••{suffix}")
    } else {
        "••••••••".to_owned()
    }
}

#[derive(Clone, Debug)]
struct CachedSecret {
    value: String,
    masked_preview: String,
    #[allow(dead_code)]
    category: String,
}

#[derive(Clone, Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct SecretMetadataView {
    pub key: String,
    pub section: String,
    pub label: String,
    pub sensitive: bool,
    pub required: bool,
    pub configured: bool,
    pub source: &'static str,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub masked_preview: Option<String>,
}

pub struct SecretStore {
    pool: Option<Pool>,
    cipher: PlatformSecretCipher,
    db_cache: RwLock<HashMap<String, CachedSecret>>,
    env_override: Option<HashMap<String, String>>,
}

impl fmt::Debug for SecretStore {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        f.debug_struct("SecretStore")
            .field("has_pool", &self.pool.is_some())
            .field("cached_count", &self.db_cache.read().len())
            .finish()
    }
}

impl SecretStore {
    pub fn new(pool: Pool, cipher: PlatformSecretCipher) -> Self {
        Self {
            pool: Some(pool),
            cipher,
            db_cache: RwLock::new(HashMap::new()),
            env_override: None,
        }
    }

    pub fn in_memory(cipher: PlatformSecretCipher, env_override: HashMap<String, String>) -> Self {
        Self {
            pool: None,
            cipher,
            db_cache: RwLock::new(HashMap::new()),
            env_override: Some(env_override),
        }
    }

    fn read_env(&self, key: &str) -> Option<String> {
        if let Some(ref overrides) = self.env_override {
            return overrides
                .get(key)
                .map(|v| v.trim().to_owned())
                .filter(|v| !v.is_empty());
        }
        std::env::var(key)
            .ok()
            .map(|v| v.trim().to_owned())
            .filter(|v| !v.is_empty())
    }

    /// Reads secret with strict priority:
    /// 1. Environment variable / `.env`
    /// 2. Encrypted database value cached in memory (`aiops.platform_secrets`)
    pub fn get(&self, key: &str) -> Option<String> {
        if let Some(env_val) = self.read_env(key) {
            return Some(env_val);
        }
        self.db_cache
            .read()
            .get(key)
            .map(|entry| entry.value.clone())
            .filter(|v| !v.is_empty())
    }

    pub fn is_configured(&self, key: &str) -> bool {
        self.get(key).is_some()
    }

    pub fn source_of(&self, key: &str) -> &'static str {
        if self.read_env(key).is_some() {
            "env"
        } else if self.db_cache.read().contains_key(key) {
            "database"
        } else {
            "unset"
        }
    }

    /// Reloads all encrypted secrets from `aiops.platform_secrets` into memory without restart.
    pub async fn reload_from_db(&self) -> Result<usize, SecurityError> {
        let Some(ref pool) = self.pool else {
            return Ok(self.db_cache.read().len());
        };
        let client = pool
            .get()
            .await
            .map_err(|err| SecurityError::Database(err.to_string()))?;
        let rows = client
            .query(
                "SELECT secret_key, category, ciphertext, nonce, masked_preview, key_version
                 FROM aiops.platform_secrets",
                &[],
            )
            .await
            .map_err(|err| SecurityError::Database(err.to_string()))?;

        let mut loaded = HashMap::with_capacity(rows.len());
        for row in rows {
            let key: String = row.get("secret_key");
            let category: String = row.get("category");
            let ciphertext: Vec<u8> = row.get("ciphertext");
            let nonce: Vec<u8> = row.get("nonce");
            let masked_preview: String = row.get("masked_preview");
            let key_version: i32 = row.get("key_version");

            match self.cipher.decrypt(&key, key_version, &nonce, &ciphertext) {
                Ok(plaintext) => {
                    loaded.insert(
                        key,
                        CachedSecret {
                            value: plaintext,
                            masked_preview,
                            category,
                        },
                    );
                }
                Err(err) => {
                    tracing::warn!(secret_key = %key, error = %err, "Failed to decrypt platform secret");
                }
            }
        }
        let count = loaded.len();
        *self.db_cache.write() = loaded;
        Ok(count)
    }

    /// Encrypts and persists secrets into `aiops.platform_secrets`, then hot-reloads in memory.
    pub async fn upsert_secrets(
        &self,
        entries: HashMap<String, String>,
        updated_by: Option<Uuid>,
    ) -> Result<Vec<SecretMetadataView>, SecurityError> {
        if entries.is_empty() {
            return Err(SecurityError::InvalidInput(
                "at least one secret must be provided".to_owned(),
            ));
        }

        let mut validated = Vec::with_capacity(entries.len());
        for (raw_key, raw_value) in entries {
            let key = raw_key.trim().to_ascii_uppercase();
            let value = raw_value.trim().to_owned();
            if !is_valid_secret_key(&key) {
                return Err(SecurityError::InvalidInput(format!(
                    "invalid secret key format: {key}"
                )));
            }
            if value.is_empty() {
                return Err(SecurityError::InvalidInput(format!(
                    "secret value for '{key}' cannot be empty"
                )));
            }
            let category = catalog_spec(&key)
                .map(|spec| spec.section.as_str())
                .unwrap_or("general")
                .to_owned();
            let (ciphertext, nonce) = self.cipher.encrypt(&key, 1, &value)?;
            let masked = mask_secret_preview(&value);
            validated.push((key, category, value, ciphertext, nonce, masked));
        }

        if let Some(ref pool) = self.pool {
            let mut client = pool
                .get()
                .await
                .map_err(|err| SecurityError::Database(err.to_string()))?;
            let tx = client
                .transaction()
                .await
                .map_err(|err| SecurityError::Database(err.to_string()))?;

            for (key, category, _, ciphertext, nonce, masked) in &validated {
                tx.execute(
                    "INSERT INTO aiops.platform_secrets (
                        secret_key, category, ciphertext, nonce, masked_preview, key_version, updated_by, updated_at
                     ) VALUES (
                        $1, $2, $3, $4, $5, 1, $6, statement_timestamp()
                     )
                     ON CONFLICT (secret_key) DO UPDATE SET
                        category = EXCLUDED.category,
                        ciphertext = EXCLUDED.ciphertext,
                        nonce = EXCLUDED.nonce,
                        masked_preview = EXCLUDED.masked_preview,
                        key_version = EXCLUDED.key_version,
                        updated_by = EXCLUDED.updated_by,
                        updated_at = statement_timestamp()",
                    &[key, category, ciphertext, nonce, masked, &updated_by],
                )
                .await
                .map_err(|err| SecurityError::Database(err.to_string()))?;
            }

            tx.commit()
                .await
                .map_err(|err| SecurityError::Database(err.to_string()))?;
        }

        // Update in-memory cache immediately so no restart is required
        {
            let mut cache = self.db_cache.write();
            for (key, category, value, _, _, masked) in validated {
                cache.insert(
                    key,
                    CachedSecret {
                        value,
                        masked_preview: masked,
                        category,
                    },
                );
            }
        }

        Ok(self.list_metadata(None))
    }

    /// Returns masked metadata for catalog keys. Never exposes plaintext values.
    pub fn list_metadata(&self, section_filter: Option<&str>) -> Vec<SecretMetadataView> {
        let cache = self.db_cache.read();
        SECRET_CATALOG
            .iter()
            .filter(|spec| match section_filter {
                None => true,
                Some("cloud") => matches!(spec.section, SecretSection::Azure | SecretSection::Aws),
                Some(sec) => spec.section.as_str().eq_ignore_ascii_case(sec),
            })
            .map(|spec| {
                if let Some(env_val) = self.read_env(spec.key) {
                    SecretMetadataView {
                        key: spec.key.to_owned(),
                        section: spec.section.as_str().to_owned(),
                        label: spec.label.to_owned(),
                        sensitive: spec.sensitive,
                        required: spec.required,
                        configured: true,
                        source: "env",
                        masked_preview: Some(mask_secret_preview(&env_val)),
                    }
                } else if let Some(cached) = cache.get(spec.key) {
                    SecretMetadataView {
                        key: spec.key.to_owned(),
                        section: spec.section.as_str().to_owned(),
                        label: spec.label.to_owned(),
                        sensitive: spec.sensitive,
                        required: spec.required,
                        configured: true,
                        source: "database",
                        masked_preview: Some(cached.masked_preview.clone()),
                    }
                } else {
                    SecretMetadataView {
                        key: spec.key.to_owned(),
                        section: spec.section.as_str().to_owned(),
                        label: spec.label.to_owned(),
                        sensitive: spec.sensitive,
                        required: spec.required,
                        configured: false,
                        source: "unset",
                        masked_preview: None,
                    }
                }
            })
            .collect()
    }
}

fn is_valid_secret_key(key: &str) -> bool {
    let bytes = key.as_bytes();
    (2..=128).contains(&bytes.len())
        && (bytes[0].is_ascii_uppercase() || bytes[0].is_ascii_digit())
        && bytes
            .iter()
            .all(|b| b.is_ascii_uppercase() || b.is_ascii_digit() || *b == b'_')
}

#[cfg(test)]
mod tests {
    use std::collections::HashMap;

    use super::{PlatformSecretCipher, SecretStore, mask_secret_preview};

    #[test]
    fn aes_256_gcm_roundtrip_and_aad_binding() {
        let cipher = PlatformSecretCipher::from_key_bytes(&[9_u8; 32]).expect("valid key");
        let (ct, nonce) = cipher
            .encrypt("PAYPAL_CLIENT_SECRET", 1, "top-secret-paypal-key-9876")
            .expect("encrypt");
        assert_eq!(nonce.len(), 12);
        assert_ne!(ct, b"top-secret-paypal-key-9876");

        let plain = cipher
            .decrypt("PAYPAL_CLIENT_SECRET", 1, &nonce, &ct)
            .expect("decrypt");
        assert_eq!(plain, "top-secret-paypal-key-9876");

        // Wrong secret_key or version must fail authentication
        assert!(cipher.decrypt("OTHER_KEY", 1, &nonce, &ct).is_err());
        assert!(
            cipher
                .decrypt("PAYPAL_CLIENT_SECRET", 2, &nonce, &ct)
                .is_err()
        );
    }

    #[test]
    fn mask_preview_never_exposes_short_values_and_only_last_four_for_long() {
        assert_eq!(mask_secret_preview("short"), "••••••••");
        assert_eq!(mask_secret_preview("1234567"), "••••••••");
        assert_eq!(mask_secret_preview("12345678"), "••••5678");
        assert_eq!(mask_secret_preview("sk_live_abcdefgh1234"), "••••1234");
    }

    #[tokio::test]
    async fn secret_store_env_takes_priority_and_metadata_never_leaks_plaintext() {
        let cipher = PlatformSecretCipher::from_key_bytes(&[5_u8; 32]).expect("valid key");
        let mut env = HashMap::new();
        env.insert(
            "GOOGLE_CLIENT_SECRET".to_owned(),
            "env-google-secret-9999".to_owned(),
        );
        let store = SecretStore::in_memory(cipher, env);

        let mut updates = HashMap::new();
        updates.insert(
            "GOOGLE_CLIENT_SECRET".to_owned(),
            "db-google-secret-1111".to_owned(),
        );
        updates.insert(
            "PAYPAL_CLIENT_SECRET".to_owned(),
            "db-paypal-secret-4321".to_owned(),
        );
        store.upsert_secrets(updates, None).await.expect("upsert");

        // Env wins over DB
        assert_eq!(
            store.get("GOOGLE_CLIENT_SECRET").as_deref(),
            Some("env-google-secret-9999")
        );
        assert_eq!(store.source_of("GOOGLE_CLIENT_SECRET"), "env");

        // DB value available in memory without restart
        assert_eq!(
            store.get("PAYPAL_CLIENT_SECRET").as_deref(),
            Some("db-paypal-secret-4321")
        );
        assert_eq!(store.source_of("PAYPAL_CLIENT_SECRET"), "database");

        // Metadata never returns plaintext
        let meta = store.list_metadata(None);
        let paypal_meta = meta
            .iter()
            .find(|m| m.key == "PAYPAL_CLIENT_SECRET")
            .expect("paypal metadata");
        assert_eq!(paypal_meta.masked_preview.as_deref(), Some("••••4321"));
        assert!(
            !paypal_meta
                .masked_preview
                .as_deref()
                .unwrap_or("")
                .contains("db-paypal-secret")
        );
    }
}
