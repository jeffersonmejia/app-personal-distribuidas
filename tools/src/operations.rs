use crate::util;
use crate::{DeployArgs, FaultScenario, PortAction, PortsArgs, Service};
use std::fs;
use std::io;
use std::path::{Path, PathBuf};
use std::process::{Command, Stdio};
use std::thread;
use std::time::{Duration, Instant};

const MICROSECRET: [&str; 6] = [
    "auth-db-password",
    "products-db-password",
    "orders-db-password",
    "microservices-auth-bootstrap-key",
    "microservices-auth-private-key.pem",
    "microservices-auth-public-key.pem",
];

fn compose(root: &Path, args: &[&str]) -> io::Result<()> {
    util::run(
        "docker",
        std::iter::once("compose").chain(args.iter().copied()),
        root,
    )
}

fn run_maven(root: &Path, args: &[&str]) -> io::Result<()> {
    let wrapper = root.join("apps/mvnw.cmd");
    if cfg!(windows) {
        let command_line = format!("apps\\mvnw.cmd {}", args.join(" "));
        util::run("cmd.exe", ["/D", "/S", "/C", &command_line], root)
    } else {
        util::run(
            "sh",
            std::iter::once(wrapper.to_str().unwrap_or("./apps/mvnw")).chain(args.iter().copied()),
            root,
        )
    }
}

fn apply_env(root: &Path, overwrite: bool) -> io::Result<()> {
    util::load_env(&root.join(".env"), overwrite)
}

#[allow(unsafe_code)]
fn set(key: &str, value: impl AsRef<std::ffi::OsStr>) {
    // Environment setup is synchronous and completes before any child is spawned.
    unsafe {
        std::env::set_var(key, value);
    }
}

fn compose_ready(root: &Path) -> io::Result<()> {
    util::require_files(
        root,
        &[
            "microservices-bootstrap-password",
            "auth-db-password",
            "products-db-password",
            "orders-db-password",
        ],
    )?;
    compose(
        root,
        &[
            "--env-file",
            ".env",
            "--file",
            "compose.yaml",
            "config",
            "--quiet",
        ],
    )?;
    compose(
        root,
        &[
            "--env-file",
            ".env",
            "--file",
            "compose.yaml",
            "up",
            "-d",
            "--wait",
            "microservices-postgres",
        ],
    )
}

pub fn start_microservice(
    root: &Path,
    service: Service,
    requested_port: u16,
) -> Result<(), Box<dyn std::error::Error>> {
    apply_env(root, matches!(service, Service::Auth))?;
    let secrets = root.join(".secrets");
    let port = if requested_port == 0 {
        std::env::var("LAB_POSTGRES_PORT")
            .ok()
            .and_then(|s| s.parse().ok())
            .unwrap_or(55433)
    } else {
        requested_port
    };
    if !(1024..=65535).contains(&port) {
        return Err("Postgres port must be between 1024 and 65535".into());
    }
    set("LAB_POSTGRES_PORT", port.to_string());
    match service {
        Service::Auth => {
            util::require_files(
                root,
                &[
                    "auth-db-password",
                    "microservices-auth-bootstrap-key",
                    "microservices-auth-private-key.pem",
                    "microservices-auth-public-key.pem",
                ],
            )?;
            set(
                "LAB_AUTH_DB_PASSWORD_FILE",
                secrets.join("auth-db-password"),
            );
            set(
                "LAB_AUTH_BOOTSTRAP_SECRET_FILE",
                secrets.join("microservices-auth-bootstrap-key"),
            );
            set(
                "LAB_AUTH_JWT_PRIVATE_KEY_FILE",
                secrets.join("microservices-auth-private-key.pem"),
            );
            set(
                "LAB_AUTH_JWT_PUBLIC_KEY_FILE",
                secrets.join("microservices-auth-public-key.pem"),
            );
            set(
                "LAB_AUTH_JWT_PUBLIC_KEY_LOCATION",
                format!(
                    "file:{}",
                    secrets.join("microservices-auth-public-key.pem").display()
                ),
            );
            set("LAB_AUTH_QUARKUS_SERVER_ADDRESS", "127.0.0.1");
            set("LAB_AUTH_QUARKUS_SERVER_PORT", "18084");
        }
        Service::Products => {
            util::require_files(
                root,
                &["products-db-password", "microservices-auth-public-key.pem"],
            )?;
            set(
                "LAB_PRODUCTS_DB_URL",
                format!(
                    "jdbc:postgresql://127.0.0.1:{port}/products_db?connectTimeout=3&socketTimeout=5"
                ),
            );
            set("LAB_PRODUCTS_DB_USERNAME", "products_service");
            set(
                "LAB_PRODUCTS_DB_PASSWORD",
                fs::read_to_string(secrets.join("products-db-password"))?
                    .trim()
                    .to_owned(),
            );
            set(
                "LAB_PRODUCTS_JWT_PUBLIC_KEY_FILE",
                secrets.join("microservices-auth-public-key.pem"),
            );
        }
        Service::Orders => {
            util::require_files(
                root,
                &["orders-db-password", "microservices-auth-public-key.pem"],
            )?;
            set(
                "LAB_ORDERS_DB_URL",
                format!(
                    "jdbc:postgresql://127.0.0.1:{port}/orders_db?connectTimeout=3&socketTimeout=5"
                ),
            );
            set("LAB_ORDERS_DB_USERNAME", "orders_service");
            set(
                "LAB_ORDERS_DB_PASSWORD",
                fs::read_to_string(secrets.join("orders-db-password"))?
                    .trim()
                    .to_owned(),
            );
            set(
                "LAB_ORDERS_JWT_PUBLIC_KEY_FILE",
                secrets.join("microservices-auth-public-key.pem"),
            );
        }
    }
    compose_ready(root)?;
    match service {
        Service::Auth => run_maven(
            root,
            &[
                "-f",
                "apps/workloads/microservices/auth/pom.xml",
                "quarkus:dev",
            ],
        )?,
        Service::Products => run_maven(
            root,
            &[
                "-f",
                "apps/pom.xml",
                "-pl",
                "workloads/microservices/products",
                "spring-boot:run",
            ],
        )?,
        Service::Orders => run_maven(
            root,
            &[
                "-f",
                "apps/pom.xml",
                "-pl",
                "workloads/microservices/orders",
                "spring-boot:run",
            ],
        )?,
    }
    Ok(())
}

fn project_name(root: &Path) -> String {
    std::env::var("COMPOSE_PROJECT_NAME")
        .ok()
        .filter(|s| !s.trim().is_empty())
        .unwrap_or_else(|| {
            root.file_name()
                .and_then(|s| s.to_str())
                .unwrap_or("app")
                .to_ascii_lowercase()
                .chars()
                .map(|c| {
                    if c.is_ascii_alphanumeric() || c == '_' || c == '-' {
                        c
                    } else {
                        '-'
                    }
                })
                .collect::<String>()
                .trim_matches('-')
                .to_owned()
        })
}

fn port_env(name: &str, default: u16) -> Result<u16, Box<dyn std::error::Error>> {
    let port = std::env::var(name)
        .ok()
        .filter(|s| !s.trim().is_empty())
        .map(|s| s.parse::<u16>())
        .transpose()?
        .unwrap_or(default);
    if port == 0 {
        return Err(format!("{name} must be a valid TCP port").into());
    }
    Ok(port)
}

fn launch_service(
    root: &Path,
    service: Service,
    ready_url: &str,
    port: u16,
    timeout: u64,
) -> Result<(), Box<dyn std::error::Error>> {
    if util::is_ready(ready_url) {
        println!("{ready_url} already ready");
        return Ok(());
    }
    if std::net::TcpListener::bind(("127.0.0.1", port)).is_err() {
        return Err(format!("port {port} is occupied but {ready_url} is not ready").into());
    }
    let program;
    let args: Vec<String>;
    let working;
    match service {
        Service::Auth => {
            program = "cmd.exe".to_owned();
            args = vec![
                "/D".into(),
                "/S".into(),
                "/C".into(),
                format!(
                    "\"{}\" -f apps/workloads/microservices/auth/pom.xml quarkus:dev",
                    root.join("apps/mvnw.cmd").display()
                ),
            ];
            working = root.to_path_buf();
        }
        Service::Products | Service::Orders => {
            let module = if matches!(service, Service::Products) {
                "products"
            } else {
                "orders"
            };
            program = "cmd.exe".to_owned();
            args = vec![
                "/D".into(),
                "/S".into(),
                "/C".into(),
                format!(
                    "\"{}\" -f apps/pom.xml -pl workloads/microservices/{module} spring-boot:run",
                    root.join("apps/mvnw.cmd").display()
                ),
            ];
            working = root.to_path_buf();
        }
    }
    let mut launcher = Command::new(program);
    let child = launcher
        .args(args)
        .current_dir(working)
        .stdin(Stdio::null())
        .stdout(Stdio::null())
        .stderr(Stdio::null());
    let secret_dir = root.join(".secrets");
    match service {
        Service::Auth => {
            child.env(
                "LAB_AUTH_DB_PASSWORD_FILE",
                secret_dir.join("auth-db-password"),
            );
            child.env(
                "LAB_AUTH_BOOTSTRAP_SECRET_FILE",
                secret_dir.join("microservices-auth-bootstrap-key"),
            );
            child.env(
                "LAB_AUTH_JWT_PRIVATE_KEY_FILE",
                secret_dir.join("microservices-auth-private-key.pem"),
            );
            child.env(
                "LAB_AUTH_JWT_PUBLIC_KEY_FILE",
                secret_dir.join("microservices-auth-public-key.pem"),
            );
            child.env(
                "LAB_AUTH_JWT_PUBLIC_KEY_LOCATION",
                format!(
                    "file:{}",
                    secret_dir
                        .join("microservices-auth-public-key.pem")
                        .display()
                ),
            );
            child
                .env("LAB_AUTH_QUARKUS_SERVER_ADDRESS", "127.0.0.1")
                .env("LAB_AUTH_QUARKUS_SERVER_PORT", "18084");
        }
        Service::Products | Service::Orders => {
            let is_products = matches!(service, Service::Products);
            let (prefix, db, username, password_file) = if is_products {
                (
                    "LAB_PRODUCTS",
                    "products_db",
                    "products_service",
                    "products-db-password",
                )
            } else {
                (
                    "LAB_ORDERS",
                    "orders_db",
                    "orders_service",
                    "orders-db-password",
                )
            };
            let port = port_env("LAB_POSTGRES_PORT", 55433)?;
            child.env(
                format!("{prefix}_DB_URL"),
                format!("jdbc:postgresql://127.0.0.1:{port}/{db}?connectTimeout=3&socketTimeout=5"),
            );
            child.env(format!("{prefix}_DB_USERNAME"), username);
            child.env(
                format!("{prefix}_DB_PASSWORD"),
                fs::read_to_string(secret_dir.join(password_file))?
                    .trim()
                    .to_owned(),
            );
            child.env(
                format!("{prefix}_JWT_PUBLIC_KEY_FILE"),
                secret_dir.join("microservices-auth-public-key.pem"),
            );
        }
    }
    #[cfg(windows)]
    {
        use std::os::windows::process::CommandExt;
        child.creation_flags(0x08000000);
    }
    let mut child = child.spawn()?;
    let deadline = Instant::now() + Duration::from_secs(timeout);
    loop {
        thread::sleep(Duration::from_secs(2));
        if let Some(status) = child.try_wait()? {
            return Err(format!("service launcher exited before readiness: {status}").into());
        }
        if util::is_ready(ready_url) {
            println!("ready {ready_url}");
            return Ok(());
        }
        if Instant::now() >= deadline {
            return Err(format!("service did not become ready within {timeout}s; process remains running for inspection").into());
        }
    }
}

pub fn start_platform(root: &Path, timeout: u64) -> Result<(), Box<dyn std::error::Error>> {
    if !(10..=600).contains(&timeout) {
        return Err("readiness timeout must be between 10 and 600 seconds".into());
    }
    apply_env(root, false)?;
    util::require_files(
        root,
        &[
            "aiops-bootstrap-password",
            "aiops-app-password",
            "aiops-jwt-signing-key",
            "microservices-bootstrap-password",
            "auth-db-password",
            "microservices-auth-bootstrap-key",
            "microservices-auth-private-key.pem",
            "microservices-auth-public-key.pem",
            "products-db-password",
            "orders-db-password",
        ],
    )?;
    util::checked_output(
        util::command("docker", ["info", "--format", "{{.ServerVersion}}"], root)?,
        "Docker Engine",
    )?;
    compose(
        root,
        &[
            "--env-file",
            ".env",
            "--file",
            "compose.yaml",
            "config",
            "--quiet",
        ],
    )?;
    compose(
        root,
        &[
            "--env-file",
            ".env",
            "--file",
            "compose.yaml",
            "up",
            "-d",
            "--wait",
            "aiops-postgres",
            "microservices-postgres",
            "nats",
            "healops-files",
        ],
    )?;
    crate::observability::ensure_prometheus_container(root);
    crate::observability::ensure_loki_container(root);
    let auth = "http://127.0.0.1:18084/actuator/health/readiness";
    let products_port = port_env("LAB_PRODUCTS_SERVER_PORT", 18082)?;
    let orders_port = port_env("LAB_ORDERS_SERVER_PORT", 18083)?;
    let aiops_port = port_env("AIOPS_SERVER_PORT", 8080)?;
    let services = [
        (Service::Auth, auth.to_owned(), 18084),
        (
            Service::Products,
            format!("http://127.0.0.1:{products_port}/actuator/health/readiness"),
            products_port,
        ),
        (
            Service::Orders,
            format!("http://127.0.0.1:{orders_port}/actuator/health/readiness"),
            orders_port,
        ),
    ];
    for (service, url, port) in services {
        launch_service(root, service, &url, port, timeout)?;
    }
    if !util::is_ready(&format!("http://127.0.0.1:{aiops_port}/actuator/health")) {
        if std::net::TcpListener::bind(("127.0.0.1", aiops_port)).is_err() {
            return Err(format!("port {aiops_port} is occupied but HealOps is not ready").into());
        }
        let args = vec![
            "run".into(),
            "--manifest-path".into(),
            "apps/healops/server/Cargo.toml".into(),
            "--bin".into(),
            "aiops-server".into(),
        ];
        util::spawn_detached("cargo", &args, root)?;
        let deadline = Instant::now() + Duration::from_secs(timeout);
        while Instant::now() < deadline {
            thread::sleep(Duration::from_secs(2));
            if util::is_ready(&format!("http://127.0.0.1:{aiops_port}/actuator/health")) {
                break;
            }
        }
        if !util::is_ready(&format!("http://127.0.0.1:{aiops_port}/actuator/health")) {
            return Err(
                "HealOps did not become ready; its startup window remains open for inspection"
                    .into(),
            );
        }
    }
    println!("platform ready: Microservices and HealOps");
    Ok(())
}

pub fn start_full_app(root: &Path, timeout: u64) -> Result<(), Box<dyn std::error::Error>> {
    start_platform(root, timeout)?;
    let client_url = "http://127.0.0.1:5173/";
    if !util::is_ready(client_url) {
        let pnpm_bin = if cfg!(windows) { "pnpm.cmd" } else { "pnpm" };
        let args = vec!["--dir".into(), "apps/healops/client".into(), "dev".into()];
        util::spawn_detached(pnpm_bin, &args, root)?;
        let deadline = Instant::now() + Duration::from_secs(45);
        while Instant::now() < deadline {
            thread::sleep(Duration::from_secs(1));
            if util::is_ready(client_url) {
                break;
            }
        }
    }
    println!("app lista: http://127.0.0.1:5173/ (backend http://127.0.0.1:8080)");
    Ok(())
}

pub fn stop_platform(root: &Path) -> Result<(), Box<dyn std::error::Error>> {
    if let Ok(output) = util::command("docker", ["stop", "healops-prometheus"], root)
        && output.status.success()
    {
        println!("Prometheus (healops-prometheus): detenido.");
    }
    if let Ok(output) = util::command("docker", ["stop", "healops-loki"], root)
        && output.status.success()
    {
        println!("Loki (healops-loki): detenido.");
    }
    // Use `compose stop` (never `down` / `down -v`) so containers, networks, and persistent
    // named volumes (PostgreSQL, NATS JetStream, and healops-files avatars) are always preserved.
    compose(
        root,
        &["--env-file", ".env", "--file", "compose.yaml", "stop"],
    )?;
    println!("contenedores Docker detenidos (volúmenes y datos preservados).");
    Ok(())
}

pub fn start_healops(root: &Path) -> Result<(), Box<dyn std::error::Error>> {
    apply_env(root, false)?;
    if std::env::var_os("COMPOSE_PROJECT_NAME").is_none() {
        set("COMPOSE_PROJECT_NAME", project_name(root));
    }
    util::require_files(root, &["aiops-bootstrap-password", "aiops-jwt-signing-key"])?;
    set(
        "AIOPS_BOOTSTRAP_SECRET_FILE",
        root.join(".secrets/aiops-bootstrap-password"),
    );
    set(
        "AIOPS_JWT_SIGNING_KEY_FILE",
        root.join(".secrets/aiops-jwt-signing-key"),
    );
    if std::env::var_os("AIOPS_TRAINING_STATE_DIR").is_none() {
        set(
            "AIOPS_TRAINING_STATE_DIR",
            root.join(".local/training-artifacts"),
        );
    }
    let port = port_env("AIOPS_POSTGRES_PORT", 55432)?;
    let url = std::env::var("AIOPS_DATABASE_URL")
        .unwrap_or_else(|_| "postgres://aiops_app@127.0.0.1:55432/aiops_db".into());
    let updated = replace_local_port(&url, port);
    set("AIOPS_DATABASE_URL", updated);
    let compose_services = vec!["aiops-postgres", "nats", "healops-files"];
    let mut compose_args = vec![
        "--env-file",
        ".env",
        "--file",
        "compose.yaml",
        "config",
        "--quiet",
    ];
    compose(root, &compose_args)?;
    compose_args = vec![
        "--env-file",
        ".env",
        "--file",
        "compose.yaml",
        "up",
        "-d",
        "--wait",
    ];
    compose_args.extend(compose_services);
    compose(root, &compose_args)?;
    crate::observability::ensure_prometheus_container(root);
    crate::observability::ensure_loki_container(root);
    util::run(
        "cargo",
        [
            "run",
            "--manifest-path",
            "apps/healops/server/Cargo.toml",
            "--bin",
            "aiops-server",
        ],
        root,
    )?;
    Ok(())
}

fn replace_local_port(url: &str, port: u16) -> String {
    let Some(start) = url.find("127.0.0.1:") else {
        return url.to_owned();
    };
    let digits = start + "127.0.0.1:".len();
    let end = url[digits..]
        .find(|c: char| !c.is_ascii_digit())
        .map(|i| digits + i)
        .unwrap_or(url.len());
    format!("{}{}{}", &url[..digits], port, &url[end..])
}

pub fn build_microservices(root: &Path, distro: &str) -> Result<(), Box<dyn std::error::Error>> {
    let security = util::command(
        "wsl.exe",
        [
            "-d",
            distro,
            "--",
            "bash",
            "-lc",
            "docker info --format '{{json .SecurityOptions}}'",
        ],
        root,
    )?;
    let security = util::checked_output(security, "WSL Docker Engine")?;
    if !security.contains("rootless") {
        return Err(
            format!("rootless Docker is unavailable in WSL distribution '{distro}'").into(),
        );
    }
    for (module, image, quarkus) in [
        (
            "auth",
            "app-personal-distribuidas/microservices-auth:local",
            true,
        ),
        (
            "products",
            "app-personal-distribuidas/microservices-products:local",
            false,
        ),
        (
            "orders",
            "app-personal-distribuidas/microservices-orders:local",
            false,
        ),
    ] {
        let service = root.join("apps/workloads/microservices").join(module);
        if quarkus {
            if !service.join("target/quarkus-app/quarkus-run.jar").is_file() {
                return Err("Auth package missing; build it with the Maven wrapper first".into());
            }
        } else if !fs::read_dir(service.join("target"))?
            .filter_map(Result::ok)
            .any(|e| {
                e.path().extension().is_some_and(|x| x == "jar")
                    && !e.file_name().to_string_lossy().ends_with(".jar.original")
            })
        {
            return Err(format!(
                "packaged JAR missing for {module}; build the Maven reactor first"
            )
            .into());
        }
        let windows_service = service.to_string_lossy().replace('\\', "/");
        let linux_path = util::checked_output(
            util::command(
                "wsl.exe",
                ["-d", distro, "--", "wslpath", "-a", &windows_service],
                root,
            )?,
            "wslpath",
        )?;
        util::run(
            "wsl.exe",
            [
                "-d",
                distro,
                "--",
                "docker",
                "build",
                "--file",
                &format!("{linux_path}/Dockerfile"),
                "--tag",
                image,
                &linux_path,
            ],
            root,
        )?;
    }
    println!("built Auth, Products, and Orders images");
    Ok(())
}

pub fn deploy_microservices(
    root: &Path,
    args: DeployArgs,
) -> Result<(), Box<dyn std::error::Error>> {
    if !(1024..=65535).contains(&args.postgres_port) {
        return Err("Postgres port must be between 1024 and 65535".into());
    }
    if args.container_suffix.len() > 25
        || !args.container_suffix.is_empty()
            && (!args.container_suffix.starts_with('-')
                || !args.container_suffix[1..]
                    .chars()
                    .all(|c| c.is_ascii_lowercase() || c.is_ascii_digit() || c == '-')
                || args.container_suffix.len() == 1)
    {
        return Err("container suffix must match -[a-z0-9-]{1,24}".into());
    }
    let secrets = root.join(".secrets");
    util::require_files(root, &MICROSECRET)?;
    let temp = root.join("apps/workloads/ml/runs/temp");
    fs::create_dir_all(&temp)?;
    let state = args
        .port_forward_state
        .unwrap_or_else(|| temp.join(format!("rootlesskit-loopback-{}.json", std::process::id())));
    if state.exists() {
        return Err("port mapping state already exists; refusing to reuse prior ownership".into());
    }
    let security = util::checked_output(
        util::command(
            "wsl.exe",
            [
                "-d",
                &args.wsl_distribution,
                "--",
                "docker",
                "info",
                "--format",
                "{{json .SecurityOptions}}",
            ],
            root,
        )?,
        "rootless Docker",
    )?;
    if !security.contains("rootless") {
        return Err("rootless Docker is unavailable".into());
    }
    if args.enable_evaluation_faults && !secrets.join("products-evaluation-key").exists() {
        fs::write(
            secrets.join("products-evaluation-key"),
            crate::bootstrap::random_secret()?,
        )?;
    }
    let windows_root = root.to_string_lossy().replace('\\', "/");
    let linux_root = util::checked_output(
        util::command(
            "wsl.exe",
            [
                "-d",
                &args.wsl_distribution,
                "--",
                "wslpath",
                "-a",
                &windows_root,
            ],
            root,
        )?,
        "WSL repository path",
    )?;
    let linux_secrets = format!("{}/.secrets", linux_root.trim());
    let suffix = &args.container_suffix;
    let containers = [
        (
            "microservices-auth",
            "app-personal-distribuidas/microservices-auth:local",
            18081,
        ),
        (
            "microservices-products",
            "app-personal-distribuidas/microservices-products:local",
            18082,
        ),
        (
            "microservices-orders",
            "app-personal-distribuidas/microservices-orders:local",
            18083,
        ),
    ];
    for (base, _, _) in containers {
        let name = format!("{base}{suffix}");
        let exists = util::command(
            "wsl.exe",
            [
                "-d",
                &args.wsl_distribution,
                "--",
                "docker",
                "container",
                "inspect",
                &name,
            ],
            root,
        )?;
        if exists.status.success() {
            return Err(format!("refusing to replace existing container {name}").into());
        }
    }
    let port_args = PortsArgs {
        action: PortAction::Ensure,
        wsl_distribution: args.wsl_distribution.clone(),
        state_path: state.clone(),
        container_suffix: suffix.clone(),
    };
    crate::rootless::manage_ports(root, port_args)?;
    let mut created = Vec::new();
    let result = (|| -> Result<(), Box<dyn std::error::Error>> {
        for (base, image, port) in containers {
            let internal_port = crate::rootless::internal_port(port);
            let name = format!("{base}{suffix}");
            let (secret, db, username) = match base {
                "microservices-auth" => ("auth-db-password", "auth_db", "auth_service"),
                "microservices-products" => {
                    ("products-db-password", "products_db", "products_service")
                }
                _ => ("orders-db-password", "orders_db", "orders_service"),
            };
            let secret_mount = format!(
                "type=bind,source={linux_secrets}/{secret},target=/run/secrets/spring.datasource.password,readonly"
            );
            let public_mount = format!(
                "type=bind,source={linux_secrets}/microservices-auth-public-key.pem,target=/run/secrets/microservices-auth-public-key.pem,readonly"
            );
            let db_url = format!(
                "jdbc:postgresql://127.0.0.1:{}/{db}?connectTimeout=3&socketTimeout=5",
                args.postgres_port
            );
            let mut docker_args = vec![
                "-d".to_owned(),
                "--name".into(),
                name.clone(),
                "--network".into(),
                "host".into(),
                "--restart".into(),
                "unless-stopped".into(),
                "--read-only".into(),
                "--tmpfs".into(),
                "/tmp:rw,noexec,nosuid,size=64m".into(),
                "--cpus=0.5".into(),
                "--memory=512m".into(),
                "--pids-limit=128".into(),
                "--security-opt".into(),
                "no-new-privileges:true".into(),
                "--log-opt".into(),
                "max-size=10m".into(),
                "--log-opt".into(),
                "max-file=3".into(),
                "--mount".into(),
                secret_mount,
                "--mount".into(),
                public_mount,
                "-e".into(),
                format!(
                    "LAB_{}_DB_URL={db_url}",
                    if base.ends_with("auth") {
                        "AUTH"
                    } else if base.ends_with("products") {
                        "PRODUCTS"
                    } else {
                        "ORDERS"
                    }
                ),
                "-e".into(),
                format!(
                    "LAB_{}_DB_USERNAME={username}",
                    if base.ends_with("auth") {
                        "AUTH"
                    } else if base.ends_with("products") {
                        "PRODUCTS"
                    } else {
                        "ORDERS"
                    }
                ),
                "-e".into(),
                "LAB_AUTH_QUARKUS_SERVER_ADDRESS=127.0.0.1".into(),
                "-e".into(),
                format!("LAB_AUTH_QUARKUS_SERVER_PORT={internal_port}"),
                "-e".into(),
                format!(
                    "LAB_ORDERS_PRODUCTS_BASE_URL=http://127.0.0.1:{}",
                    crate::rootless::internal_port(18082)
                ),
                "-e".into(),
                format!("LAB_PRODUCTS_SERVER_PORT={internal_port}"),
                "-e".into(),
                format!("LAB_ORDERS_SERVER_PORT={internal_port}"),
                "-e".into(),
                "LAB_PRODUCTS_JWT_PUBLIC_KEY_FILE=/run/secrets/microservices-auth-public-key.pem"
                    .into(),
                "--health-cmd".into(),
                format!("curl -fsS http://127.0.0.1:{internal_port}/actuator/health/readiness"),
            ];
            if base.ends_with("auth") {
                docker_args.extend(["--mount".into(),format!("type=bind,source={linux_secrets}/microservices-auth-bootstrap-key,target=/run/secrets/microservices-auth-bootstrap-key,readonly"),"--mount".into(),format!("type=bind,source={linux_secrets}/microservices-auth-private-key.pem,target=/run/secrets/microservices-auth-private-key.pem,readonly"),"-e".into(),"LAB_AUTH_BOOTSTRAP_SECRET_FILE=/run/secrets/microservices-auth-bootstrap-key".into(),"-e".into(),"LAB_AUTH_JWT_PRIVATE_KEY_FILE=/run/secrets/microservices-auth-private-key.pem".into(),"-e".into(),"LAB_AUTH_JWT_PUBLIC_KEY_FILE=/run/secrets/microservices-auth-public-key.pem".into(),"-e".into(),"LAB_AUTH_JWT_PUBLIC_KEY_LOCATION=file:/run/secrets/microservices-auth-public-key.pem".into(),"-e".into(),"LAB_AUTH_CORS_ALLOWED_ORIGINS=http://localhost:5173,http://127.0.0.1:5173".into()]);
                docker_args.extend([
                    "-e".into(),
                    "LAB_AUTH_DB_PASSWORD_FILE=/run/secrets/spring.datasource.password".into(),
                ]);
            }
            if base.ends_with("products") && args.enable_evaluation_faults {
                docker_args.extend(["--mount".into(),format!("type=bind,source={linux_secrets}/products-evaluation-key,target=/run/secrets/products-evaluation-key,readonly"),"-e".into(),"SPRING_PROFILES_ACTIVE=evaluation".into(),"-e".into(),"LAB_PRODUCTS_FAULT_INJECTION_ENABLED=true".into()]);
            }
            if base.ends_with("orders") {
                docker_args.extend([
                    "-e".into(),
                    "LAB_ORDERS_JWT_PUBLIC_KEY_FILE=/run/secrets/microservices-auth-public-key.pem"
                        .into(),
                ]);
            }
            docker_args.push(image.into());
            if base.ends_with("products") || base.ends_with("orders") {
                docker_args.push("--server.address=127.0.0.1".into());
            }
            let out = util::command(
                "wsl.exe",
                std::iter::once("-d".into())
                    .chain(std::iter::once(args.wsl_distribution.clone()))
                    .chain(["--exec".into(), "docker".into(), "run".into()])
                    .chain(docker_args),
                root,
            )?;
            let id = util::checked_output(out, "docker run")?;
            created.push((name, id));
        }
        for (base, _, port) in containers {
            let url = if base.ends_with("auth") {
                format!("http://127.0.0.1:{port}/actuator/health/readiness")
            } else {
                format!("http://127.0.0.1:{port}/actuator/health/readiness")
            };
            let deadline = Instant::now() + Duration::from_secs(120);
            let container_name = format!("{base}{suffix}");
            let ready = || {
                util::command(
                    "wsl.exe",
                    [
                        "-d",
                        &args.wsl_distribution,
                        "--exec",
                        "docker",
                        "inspect",
                        "--format",
                        "{{.State.Health.Status}}",
                        &container_name,
                    ],
                    root,
                )
                .is_ok_and(|result| {
                    result.status.success()
                        && String::from_utf8_lossy(&result.stdout).trim() == "healthy"
                })
            };
            while Instant::now() < deadline {
                if ready() {
                    break;
                }
                thread::sleep(Duration::from_secs(2));
            }
            if !ready() {
                return Err(format!("container {base} did not become ready at {url}").into());
            }
        }
        Ok(())
    })();
    if let Err(error) = result {
        for (name, id) in created.iter().rev() {
            let current = util::command(
                "wsl.exe",
                [
                    "-d",
                    &args.wsl_distribution,
                    "--",
                    "docker",
                    "container",
                    "inspect",
                    "--format",
                    "{{.Id}}",
                    name,
                ],
                root,
            )
            .ok()
            .and_then(|o| String::from_utf8(o.stdout).ok());
            if current.as_deref().is_some_and(|s| s.trim() == id) {
                let _ = util::command(
                    "wsl.exe",
                    [
                        "-d",
                        &args.wsl_distribution,
                        "--",
                        "docker",
                        "container",
                        "rm",
                        "--force",
                        id,
                    ],
                    root,
                );
            }
        }
        let _ = crate::rootless::manage_ports(
            root,
            PortsArgs {
                action: PortAction::Remove,
                wsl_distribution: args.wsl_distribution,
                state_path: state,
                container_suffix: suffix.clone(),
            },
        );
        return Err(error);
    }
    println!(
        "Microservices containers deployed and ready: {}",
        created
            .iter()
            .map(|(name, _)| name.as_str())
            .collect::<Vec<_>>()
            .join(", ")
    );
    println!("loopback ownership state: {}", state.display());
    Ok(())
}

pub fn validate_contracts(root: &Path) -> Result<(), Box<dyn std::error::Error>> {
    let mut contracts = Vec::new();
    for base in [
        root.join("apps/healops/contracts"),
        root.join("apps/workloads/microservices/auth/contracts"),
        root.join("apps/workloads/microservices/products/contracts"),
        root.join("apps/workloads/microservices/orders/contracts"),
    ] {
        collect_yaml(&base, &mut contracts)?;
    }
    if contracts.is_empty() {
        return Err("no OpenAPI YAML contracts found".into());
    }
    let mut failed = Vec::new();
    for path in contracts {
        println!(
            "validating {}",
            path.strip_prefix(root).unwrap_or(&path).display()
        );
        let mut args = vec![
            "--package=@redocly/cli@2.78.0".to_owned(),
            "dlx".to_owned(),
            "redocly".to_owned(),
            "lint".to_owned(),
            path.display().to_string(),
        ];
        let result = if cfg!(windows) {
            let command_line = format!("pnpm {} lint \"{}\"", args[..3].join(" "), path.display());
            util::run("cmd.exe", ["/D", "/C", &command_line], root)
        } else {
            util::run("pnpm", args.drain(..), root)
        };
        if result.is_err() {
            failed.push(path.display().to_string());
        }
    }
    if !failed.is_empty() {
        return Err(format!("OpenAPI validation failed for: {}", failed.join(", ")).into());
    }
    println!("OpenAPI contracts valid");
    Ok(())
}

fn collect_yaml(dir: &Path, files: &mut Vec<PathBuf>) -> io::Result<()> {
    if !dir.is_dir() {
        return Ok(());
    }
    for entry in fs::read_dir(dir)? {
        let path = entry?.path();
        if path.is_dir() {
            collect_yaml(&path, files)?;
        } else if path.extension().is_some_and(|x| x == "yaml") {
            files.push(path);
        }
    }
    Ok(())
}

pub(crate) fn http_request(
    method: &str,
    url: &str,
    headers: &[(String, String)],
    body: Option<&str>,
) -> Result<(u16, String), Box<dyn std::error::Error>> {
    use std::io::{BufRead, Read, Write};
    let raw = url
        .strip_prefix("http://")
        .ok_or("only local HTTP endpoints are supported")?;
    let (authority, path) = raw
        .split_once('/')
        .map(|(a, p)| (a, format!("/{p}")))
        .unwrap_or((raw, "/".into()));
    let (host, port) = authority.rsplit_once(':').ok_or("endpoint has no port")?;
    let mut stream = std::net::TcpStream::connect((host, port.parse::<u16>()?))?;
    stream.set_read_timeout(Some(Duration::from_secs(20)))?;
    let content = body.unwrap_or("");
    write!(
        stream,
        "{method} {path} HTTP/1.1\r\nHost: {authority}\r\nConnection: close\r\n"
    )?;
    for (k, v) in headers {
        write!(stream, "{k}: {v}\r\n")?
    }
    write!(stream, "Content-Length: {}\r\n\r\n{content}", content.len())?;
    let mut reader = std::io::BufReader::new(stream);
    let mut status_line = String::new();
    reader.read_line(&mut status_line)?;
    let status = status_line
        .split_whitespace()
        .nth(1)
        .ok_or("malformed HTTP response")?
        .parse::<u16>()?;
    let mut chunked = false;
    let mut length = None;
    loop {
        let mut line = String::new();
        reader.read_line(&mut line)?;
        if line == "\r\n" || line.is_empty() {
            break;
        }
        let lower = line.to_ascii_lowercase();
        if lower.starts_with("transfer-encoding:") && lower.contains("chunked") {
            chunked = true
        }
        if lower.starts_with("content-length:") {
            length = lower
                .split(':')
                .nth(1)
                .and_then(|v| v.trim().parse::<usize>().ok())
        }
    }
    if chunked {
        let mut decoded = Vec::new();
        loop {
            let mut size = String::new();
            reader.read_line(&mut size)?;
            let size = usize::from_str_radix(size.trim().split(';').next().unwrap_or("0"), 16)?;
            if size == 0 {
                break;
            }
            let at = decoded.len();
            decoded.resize(at + size, 0);
            reader.read_exact(&mut decoded[at..])?;
            let mut crlf = [0u8; 2];
            reader.read_exact(&mut crlf)?;
        }
        return Ok((status, String::from_utf8_lossy(&decoded).into_owned()));
    }
    let mut bytes = Vec::new();
    if let Some(len) = length {
        bytes.resize(len, 0);
        reader.read_exact(&mut bytes)?;
    } else {
        reader.read_to_end(&mut bytes)?;
    }
    Ok((status, String::from_utf8_lossy(&bytes).into_owned()))
}
fn now_ms() -> u128 {
    std::time::SystemTime::now()
        .duration_since(std::time::UNIX_EPOCH)
        .unwrap_or_default()
        .as_millis()
}

pub fn fault_checks(
    root: &Path,
    distro: &str,
    scenario: FaultScenario,
) -> Result<(), Box<dyn std::error::Error>> {
    util::require_files(
        root,
        &[
            "microservices-bootstrap-password",
            "products-evaluation-key",
        ],
    )?;
    let password = fs::read_to_string(root.join(".secrets/microservices-bootstrap-password"))?;
    let key = fs::read_to_string(root.join(".secrets/products-evaluation-key"))?;
    let corr = uuid::Uuid::new_v4().to_string();
    let login =
        serde_json::json!({"username":"stage002-verification-admin","password":password.trim()})
            .to_string();
    let (code, data) = http_request(
        "POST",
        "http://127.0.0.1:18084/api/v1/auth/login",
        &[
            ("Content-Type".into(), "application/json".into()),
            ("X-Correlation-Id".into(), corr.clone()),
        ],
        Some(&login),
    )?;
    if code != 200 {
        return Err(format!("Auth login failed with HTTP {code}").into());
    }
    let token: serde_json::Value = serde_json::from_str(&data)?;
    let bearer = token["accessToken"]
        .as_str()
        .ok_or("Auth response did not include accessToken")?
        .to_owned();
    let auth = vec![
        ("Authorization".into(), format!("Bearer {bearer}")),
        ("X-Correlation-Id".into(), corr),
    ];
    let fault = vec![
        ("X-Lab-Evaluation-Key".into(), key.trim().to_owned()),
        ("Content-Type".into(), "application/json".into()),
    ];
    let (_, products) = http_request("GET", "http://127.0.0.1:18082/api/v1/products", &auth, None)?;
    let catalog: serde_json::Value = serde_json::from_str(&products)?;
    let product_id = catalog["items"]
        .as_array()
        .and_then(|x| x.first())
        .and_then(|x| x["id"].as_str())
        .ok_or("product catalog is empty or malformed")?
        .to_owned();
    let scenarios: Vec<(&str, FaultScenario)> = match scenario {
        FaultScenario::All => vec![
            ("container-stop", FaultScenario::ContainerStop),
            ("latency", FaultScenario::Latency),
            ("http-5xx", FaultScenario::Http5xx),
            ("dependency", FaultScenario::Dependency),
            ("cpu-pressure", FaultScenario::CpuPressure),
        ],
        FaultScenario::ContainerStop => vec![("container-stop", scenario)],
        FaultScenario::Latency => vec![("latency", scenario)],
        FaultScenario::Http5xx => vec![("http-5xx", scenario)],
        FaultScenario::Dependency => vec![("dependency", scenario)],
        FaultScenario::CpuPressure => vec![("cpu-pressure", scenario)],
    };
    let mut report = Vec::new();
    for (name, kind) in scenarios {
        let t0 = now_ms();
        let mut details = serde_json::json!({});
        match kind {
            FaultScenario::ContainerStop => {
                let inspect = util::checked_output(
                    util::command(
                        "wsl.exe",
                        [
                            "-d",
                            distro,
                            "--",
                            "docker",
                            "inspect",
                            "--format",
                            "{{.Config.Image}} {{.HostConfig.NetworkMode}}",
                            "microservices-auth-verification",
                        ],
                        root,
                    )?,
                    "isolated Auth container",
                )?;
                if inspect != "app-personal-distribuidas/microservices-auth:local host" {
                    return Err("refusing to stop an unexpected Auth verification container".into());
                }
                util::run(
                    "wsl.exe",
                    [
                        "-d",
                        distro,
                        "--",
                        "docker",
                        "stop",
                        "--time",
                        "2",
                        "microservices-auth-verification",
                    ],
                    root,
                )?;
                let unavailable = http_request(
                    "GET",
                    "http://127.0.0.1:18084/actuator/health/readiness",
                    &[],
                    None,
                )
                .map_or(true, |(s, _)| s >= 400);
                util::run(
                    "wsl.exe",
                    [
                        "-d",
                        distro,
                        "--",
                        "docker",
                        "start",
                        "microservices-auth-verification",
                    ],
                    root,
                )?;
                let until = std::time::Instant::now() + Duration::from_secs(90);
                let mut ready = false;
                while std::time::Instant::now() < until {
                    if util::is_ready("http://127.0.0.1:18084/actuator/health/readiness") {
                        ready = true;
                        break;
                    }
                    thread::sleep(Duration::from_secs(1));
                }
                if !unavailable || !ready {
                    return Err("Auth outage/recovery assertions failed".into());
                }
                details = serde_json::json!({"outageObserved":true,"readinessRecovered":true});
            }
            FaultScenario::Latency
            | FaultScenario::Http5xx
            | FaultScenario::Dependency
            | FaultScenario::CpuPressure => {
                let (mode, duration) = match kind {
                    FaultScenario::Latency => ("LATENCY", 5000),
                    FaultScenario::CpuPressure => ("CPU_PRESSURE", 500),
                    _ => ("HTTP_5XX", 5000),
                };
                let fault_body =
                    serde_json::json!({"mode":mode,"durationMillis":duration}).to_string();
                http_request(
                    "POST",
                    "http://127.0.0.1:18082/internal/evaluation/v1/faults",
                    &fault,
                    Some(&fault_body),
                )?;
                details = match kind {
                    FaultScenario::Dependency => {
                        let (before, orders) = http_request(
                            "GET",
                            "http://127.0.0.1:18083/api/v1/orders",
                            &auth,
                            None,
                        )?;
                        if before != 200 {
                            return Err("could not read initial order count".into());
                        }
                        let orders: serde_json::Value = serde_json::from_str(&orders)?;
                        let count = orders["totalElements"]
                            .as_u64()
                            .ok_or("orders response did not include totalElements")?;
                        let body =
                            serde_json::json!({"items":[{"productId":product_id,"quantity":1}]})
                                .to_string();
                        let mut headers = auth.clone();
                        headers.push(("Idempotency-Key".into(), uuid::Uuid::new_v4().to_string()));
                        headers.push(("Content-Type".into(), "application/json".into()));
                        let (s, _) = http_request(
                            "POST",
                            "http://127.0.0.1:18083/api/v1/orders",
                            &headers,
                            Some(&body),
                        )?;
                        let _ = http_request(
                            "DELETE",
                            "http://127.0.0.1:18082/internal/evaluation/v1/faults",
                            &fault,
                            None,
                        );
                        let (_, after) = http_request(
                            "GET",
                            "http://127.0.0.1:18083/api/v1/orders",
                            &auth,
                            None,
                        )?;
                        let after: serde_json::Value = serde_json::from_str(&after)?;
                        if s != 503 || after["totalElements"].as_u64() != Some(count) {
                            return Err(
                                "dependency fault did not return 503 without persisting an order"
                                    .into(),
                            );
                        }
                        serde_json::json!({"ordersResponse":s,"noOrderPersisted":true})
                    }
                    _ => {
                        let endpoint = "http://127.0.0.1:18082/api/v1/products";
                        let start = std::time::Instant::now();
                        let (s, _) = http_request("GET", endpoint, &auth, None)?;
                        let elapsed = start.elapsed().as_millis();
                        let _ = http_request(
                            "DELETE",
                            "http://127.0.0.1:18082/internal/evaluation/v1/faults",
                            &fault,
                            None,
                        );
                        match kind {
                            FaultScenario::Latency if elapsed < 1800 => {
                                return Err(
                                    format!("latency injection only took {elapsed}ms").into()
                                );
                            }
                            FaultScenario::Http5xx if s != 503 => {
                                return Err(format!("expected HTTP 503, received {s}").into());
                            }
                            FaultScenario::CpuPressure if !(450..=5000).contains(&elapsed) => {
                                return Err(format!(
                                    "CPU pressure request outside expected window: {elapsed}ms"
                                )
                                .into());
                            }
                            _ => (),
                        }
                        if kind == FaultScenario::Http5xx
                            && http_request("GET", endpoint, &auth, None)?.0 != 200
                        {
                            return Err("catalog did not recover after HTTP 5xx injection".into());
                        }
                        serde_json::json!({"status":s,"requestElapsedMs":elapsed})
                    }
                };
            }
            FaultScenario::All => unreachable!(),
        }
        report.push(serde_json::json!({"scenario":name,"status":"PASS","startedEpochMs":t0,"elapsedMs":now_ms().saturating_sub(t0),"details":details}));
        println!("{name} PASS elapsed={}ms", now_ms().saturating_sub(t0));
    }
    let dir = root.join("quality/evidence/microservices");
    fs::create_dir_all(&dir)?;
    let path = dir.join(format!("fault-checks-{}.json", now_ms()));
    fs::write(&path, serde_json::to_vec_pretty(&report)?)?;
    println!("evidence: {}", path.display());
    Ok(())
}
