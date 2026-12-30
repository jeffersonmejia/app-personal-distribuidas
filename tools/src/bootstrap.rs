use base64::Engine;
use getrandom::SysRng;
use rsa::PrivateKey;
use rsa::pkcs8::{EncodePrivateKey, EncodePublicKey, LineEnding};
use std::fs::{self, OpenOptions};
use std::io::{self, Write};
use std::path::Path;

const SECRET_NAMES: [&str; 8] = [
    "aiops-bootstrap-password",
    "aiops-jwt-signing-key",
    "aiops-app-password",
    "microservices-bootstrap-password",
    "microservices-auth-bootstrap-key",
    "auth-db-password",
    "products-db-password",
    "orders-db-password",
];

pub fn random_secret() -> Result<String, Box<dyn std::error::Error>> {
    let mut bytes = [0_u8; 48];
    getrandom::fill(&mut bytes).map_err(|e| format!("OS random generator failed: {e}"))?;
    Ok(base64::engine::general_purpose::URL_SAFE_NO_PAD.encode(bytes))
}

fn new_secret() -> String {
    random_secret().expect("OS random generator available")
}

fn create_new(path: &Path, contents: &[u8]) -> io::Result<()> {
    if let Some(parent) = path.parent() {
        fs::create_dir_all(parent)?;
    }
    let mut file = OpenOptions::new().write(true).create_new(true).open(path)?;
    file.write_all(contents)?;
    file.sync_all()
}

pub fn generate_keypair(
    root: &Path,
    private: &Path,
    public: &Path,
) -> Result<(), Box<dyn std::error::Error>> {
    let resolve = |path: &Path| {
        if path.is_absolute() {
            path.to_path_buf()
        } else {
            root.join(path)
        }
    };
    let private = resolve(private);
    let public = resolve(public);
    if private.exists() || public.exists() {
        return Err("refusing to overwrite existing JWT key files".into());
    }
    let key = PrivateKey::new(&mut SysRng, 3072)?;
    let private_pem = key.to_pkcs8_pem(LineEnding::LF)?;
    let public_pem = key.to_public_key().to_public_key_pem(LineEnding::LF)?;
    create_new(&private, private_pem.as_bytes())?;
    if let Err(error) = create_new(&public, public_pem.as_bytes()) {
        let _ = fs::remove_file(private);
        return Err(error.into());
    }
    println!("Generated microservices RSA JWT key pair.");
    Ok(())
}

pub fn initialize(root: &Path) -> Result<(), Box<dyn std::error::Error>> {
    let secrets = root.join(".secrets");
    let env_path = root.join(".env");
    if env_path.exists() || (secrets.exists() && fs::read_dir(&secrets)?.next().is_some()) {
        return Err("local secrets already exist; preserving existing files".into());
    }
    fs::create_dir_all(&secrets)?;
    let mut values = std::collections::HashMap::new();
    for name in SECRET_NAMES {
        let value = new_secret();
        create_new(&secrets.join(name), value.as_bytes())?;
        values.insert(name, value);
    }
    generate_keypair(
        root,
        Path::new(".secrets/microservices-auth-private-key.pem"),
        Path::new(".secrets/microservices-auth-public-key.pem"),
    )?;
    let aiops_password = &values["aiops-app-password"];
    let auth_password = &values["auth-db-password"];
    let env = format!(
        concat!(
            "AIOPS_SERVER_ADDRESS=127.0.0.1\nAIOPS_SERVER_PORT=8080\n",
            "AIOPS_DB_URL=jdbc:postgresql://127.0.0.1:55432/aiops_db?connectTimeout=3&socketTimeout=5\n",
            "AIOPS_POSTGRES_PORT=55432\nLAB_POSTGRES_PORT=55433\nAIOPS_DB_USERNAME=aiops_app\n",
            "AIOPS_DB_PASSWORD={aiops_password}\nAIOPS_DATABASE_URL=postgres://aiops_app:{aiops_password}@127.0.0.1:55432/aiops_db?connect_timeout=3\n",
            "AIOPS_DB_POOL_MAX=10\nAIOPS_DB_POOL_MIN_IDLE=2\nAIOPS_DB_CONNECTION_TIMEOUT_MS=3000\n",
            "AIOPS_DB_VALIDATION_TIMEOUT_MS=2000\nAIOPS_DB_STATEMENT_TIMEOUT_MS=5000\nAIOPS_DB_LOCK_TIMEOUT_MS=2000\n",
            "AIOPS_DB_IDLE_TRANSACTION_TIMEOUT_MS=60000\nAIOPS_CORS_ALLOWED_ORIGINS=http://127.0.0.1:5173,http://localhost:5173\n",
            "AIOPS_HTTP_CONNECTION_TIMEOUT=3s\nAIOPS_SHUTDOWN_TIMEOUT=20s\n",
            "LAB_AUTH_QUARKUS_SERVER_ADDRESS=127.0.0.1\nLAB_AUTH_QUARKUS_SERVER_PORT=18084\n",
            "LAB_AUTH_DB_URL=jdbc:postgresql://127.0.0.1:55433/auth_db?connectTimeout=3&socketTimeout=5\n",
            "LAB_AUTH_DB_USERNAME=auth_service\nLAB_AUTH_DB_PASSWORD={auth_password}\n",
            "LAB_AUTH_DB_POOL_MAX=10\nLAB_AUTH_DB_POOL_MIN_IDLE=1\nLAB_AUTH_DB_CONNECTION_TIMEOUT_MS=3000\n",
            "LAB_AUTH_DB_VALIDATION_TIMEOUT_MS=2000\nLAB_AUTH_BOOTSTRAP_SECRET_FILE=.secrets/microservices-auth-bootstrap-key\n",
            "LAB_AUTH_JWT_PRIVATE_KEY_FILE=.secrets/microservices-auth-private-key.pem\n",
            "LAB_AUTH_JWT_PUBLIC_KEY_FILE=.secrets/microservices-auth-public-key.pem\n"
        ),
        aiops_password = aiops_password,
        auth_password = auth_password
    );
    create_new(&env_path, env.as_bytes())?;
    println!("Created ignored local credentials. Secret values were not printed.");
    Ok(())
}

pub fn initialize_microservices(root: &Path) -> Result<(), Box<dyn std::error::Error>> {
    let directory = root.join(".secrets");
    let directory = directory.canonicalize()?;
    if !directory.starts_with(root) {
        return Err("secret directory must remain inside the repository".into());
    }
    let private = directory.join("microservices-auth-private-key.pem");
    let public = directory.join("microservices-auth-public-key.pem");
    match (private.exists(), public.exists()) {
        (true, false) | (false, true) => {
            return Err("existing JWT signing pair is incomplete; refusing to alter it".into());
        }
        (false, false) => generate_keypair(root, &private, &public)?,
        (true, true) => {}
    }
    let bootstrap = directory.join("microservices-auth-bootstrap-key");
    if !bootstrap.exists() {
        create_new(&bootstrap, new_secret().as_bytes())?;
    }
    println!("Existing files and .env were preserved; missing Microservices secrets are ready.");
    Ok(())
}
