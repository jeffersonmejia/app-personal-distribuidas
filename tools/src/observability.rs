use crate::{bootstrap, util};
use std::fs;
use std::path::Path;
use std::process::{Command, Stdio};
use std::thread;
use std::time::{Duration, Instant};

const PROMETHEUS_CONTAINER: &str = "healops-prometheus";
const PROMETHEUS_IMAGE: &str = "prom/prometheus:latest";
const PROMETHEUS_VOLUME: &str = "healops_prometheus_data";
const PROMETHEUS_READY_URL: &str = "http://127.0.0.1:9090/-/ready";

const LOKI_CONTAINER: &str = "healops-loki";
const LOKI_IMAGE: &str = "grafana/loki:3.4.2";
const LOKI_VOLUME: &str = "healops_loki_data";
const LOKI_READY_URL: &str = "http://127.0.0.1:3100/ready";

fn wait_for_ready(url: &str, timeout: Duration) -> bool {
    let deadline = Instant::now() + timeout;
    while Instant::now() < deadline {
        if util::is_ready(url) {
            return true;
        }
        thread::sleep(Duration::from_millis(500));
    }
    util::is_ready(url)
}

fn wait_for_prometheus_ready(timeout: Duration) -> bool {
    wait_for_ready(PROMETHEUS_READY_URL, timeout)
}

fn wait_for_loki_ready(timeout: Duration) -> bool {
    wait_for_ready(LOKI_READY_URL, timeout)
}

/// Resiliently ensures Prometheus is running on 127.0.0.1:9090.
///
/// 1. If http://127.0.0.1:9090/-/ready already responds, reports it as active.
/// 2. If the `healops-prometheus` container exists but is stopped, starts it via `docker start`.
/// 3. If it does not exist, creates and starts it using `infrastructure/observability/prometheus/compose-prometheus.yml`
///    and a persistent named volume (`healops_prometheus_data`).
///
/// Logs clearly whether Prometheus is up or requires operator attention; never aborts caller startup.
pub fn ensure_prometheus_container(root: &Path) {
    if util::is_ready(PROMETHEUS_READY_URL) {
        println!("Prometheus ({PROMETHEUS_CONTAINER}): activo en http://127.0.0.1:9090");
        return;
    }

    let inspect = util::command(
        "docker",
        [
            "container",
            "inspect",
            "--format",
            "{{.State.Running}}",
            PROMETHEUS_CONTAINER,
        ],
        root,
    );

    match inspect {
        Ok(output) if output.status.success() => {
            let running = String::from_utf8_lossy(&output.stdout).trim() == "true";
            if !running {
                println!(
                    "Prometheus ({PROMETHEUS_CONTAINER}): contenedor detenido; iniciando con `docker start`..."
                );
                match util::command("docker", ["start", PROMETHEUS_CONTAINER], root) {
                    Ok(start_out) if start_out.status.success() => {}
                    Ok(start_out) => {
                        let stderr = String::from_utf8_lossy(&start_out.stderr);
                        eprintln!(
                            "[WARN] Prometheus ({PROMETHEUS_CONTAINER}) requiere atención: `docker start` falló: {}",
                            stderr.trim()
                        );
                        return;
                    }
                    Err(err) => {
                        eprintln!(
                            "[WARN] Prometheus ({PROMETHEUS_CONTAINER}) requiere atención: no se pudo ejecutar `docker start`: {err}"
                        );
                        return;
                    }
                }
            }
            if wait_for_prometheus_ready(Duration::from_secs(15)) {
                println!(
                    "Prometheus ({PROMETHEUS_CONTAINER}): arriba y listo en http://127.0.0.1:9090"
                );
            } else {
                eprintln!(
                    "[WARN] Prometheus ({PROMETHEUS_CONTAINER}) requiere atención: contenedor en ejecución pero http://127.0.0.1:9090/-/ready no respondió a tiempo (revisa `docker logs {PROMETHEUS_CONTAINER}`)."
                );
            }
        }
        Ok(_) => {
            let config_path =
                root.join("infrastructure/observability/prometheus/compose-prometheus.yml");
            if !config_path.is_file() {
                eprintln!(
                    "[WARN] Prometheus ({PROMETHEUS_CONTAINER}) requiere atención: falta el archivo de configuración {}",
                    config_path.display()
                );
                return;
            }
            println!(
                "Prometheus ({PROMETHEUS_CONTAINER}): contenedor no encontrado; creando desde infrastructure/observability/..."
            );
            let config_mount = format!(
                "{}:/etc/prometheus/prometheus.yml:ro",
                config_path.display()
            );
            let data_mount = format!("{PROMETHEUS_VOLUME}:/prometheus");
            let args = [
                "run",
                "-d",
                "--name",
                PROMETHEUS_CONTAINER,
                "--restart",
                "unless-stopped",
                "-p",
                "127.0.0.1:9090:9090",
                "--add-host",
                "host.docker.internal:host-gateway",
                "--cpus",
                "0.5",
                "--memory",
                "512m",
                "--pids-limit",
                "128",
                "-v",
                &config_mount,
                "-v",
                &data_mount,
                PROMETHEUS_IMAGE,
                "--config.file=/etc/prometheus/prometheus.yml",
                "--storage.tsdb.path=/prometheus",
                "--storage.tsdb.retention.time=30d",
                "--web.listen-address=0.0.0.0:9090",
            ];
            match util::command("docker", args, root) {
                Ok(run_out) if run_out.status.success() => {
                    if wait_for_prometheus_ready(Duration::from_secs(20)) {
                        println!(
                            "Prometheus ({PROMETHEUS_CONTAINER}): creado y listo en http://127.0.0.1:9090"
                        );
                    } else {
                        eprintln!(
                            "[WARN] Prometheus ({PROMETHEUS_CONTAINER}) requiere atención: contenedor creado pero http://127.0.0.1:9090/-/ready no respondió a tiempo (revisa `docker logs {PROMETHEUS_CONTAINER}`)."
                        );
                    }
                }
                Ok(run_out) => {
                    let stderr = String::from_utf8_lossy(&run_out.stderr);
                    eprintln!(
                        "[WARN] Prometheus ({PROMETHEUS_CONTAINER}) requiere atención: `docker run` falló: {}",
                        stderr.trim()
                    );
                }
                Err(err) => {
                    eprintln!(
                        "[WARN] Prometheus ({PROMETHEUS_CONTAINER}) requiere atención: no se pudo ejecutar `docker run`: {err}"
                    );
                }
            }
        }
        Err(err) => {
            eprintln!(
                "[WARN] Prometheus ({PROMETHEUS_CONTAINER}) requiere atención: no se pudo consultar Docker: {err}"
            );
        }
    }
}

/// Resiliently ensures Grafana Loki is running on 127.0.0.1:3100.
///
/// 1. If http://127.0.0.1:3100/ready already responds, reports it as active.
/// 2. If the `healops-loki` container exists but is stopped, starts it via `docker start`.
/// 3. If it does not exist, creates and starts it with a persistent named volume (`healops_loki_data`).
///
/// Logs clearly whether Loki is up or requires operator attention; never aborts caller startup
/// and never deletes volumes.
pub fn ensure_loki_container(root: &Path) {
    if util::is_ready(LOKI_READY_URL) {
        println!("Loki ({LOKI_CONTAINER}): activo en http://127.0.0.1:3100");
        return;
    }

    let inspect = util::command(
        "docker",
        [
            "container",
            "inspect",
            "--format",
            "{{.State.Running}}",
            LOKI_CONTAINER,
        ],
        root,
    );

    match inspect {
        Ok(output) if output.status.success() => {
            let running = String::from_utf8_lossy(&output.stdout).trim() == "true";
            if !running {
                println!(
                    "Loki ({LOKI_CONTAINER}): contenedor detenido; iniciando con `docker start`..."
                );
                match util::command("docker", ["start", LOKI_CONTAINER], root) {
                    Ok(start_out) if start_out.status.success() => {}
                    Ok(start_out) => {
                        let stderr = String::from_utf8_lossy(&start_out.stderr);
                        eprintln!(
                            "[WARN] Loki ({LOKI_CONTAINER}) requiere atención: `docker start` falló: {}",
                            stderr.trim()
                        );
                        return;
                    }
                    Err(err) => {
                        eprintln!(
                            "[WARN] Loki ({LOKI_CONTAINER}) requiere atención: no se pudo ejecutar `docker start`: {err}"
                        );
                        return;
                    }
                }
            }
            if wait_for_loki_ready(Duration::from_secs(25)) {
                println!("Loki ({LOKI_CONTAINER}): arriba y listo en http://127.0.0.1:3100");
            } else {
                eprintln!(
                    "[WARN] Loki ({LOKI_CONTAINER}) requiere atención: contenedor en ejecución pero http://127.0.0.1:3100/ready no respondió a tiempo (revisa `docker logs {LOKI_CONTAINER}`)."
                );
            }
        }
        Ok(_) => {
            println!("Loki ({LOKI_CONTAINER}): contenedor no encontrado; creando {LOKI_IMAGE}...");
            let data_mount = format!("{LOKI_VOLUME}:/loki");
            let args = [
                "run",
                "-d",
                "--name",
                LOKI_CONTAINER,
                "--restart",
                "unless-stopped",
                "-p",
                "127.0.0.1:3100:3100",
                "--cpus",
                "0.5",
                "--memory",
                "512m",
                "--pids-limit",
                "128",
                "-v",
                &data_mount,
                LOKI_IMAGE,
                "-config.file=/etc/loki/local-config.yaml",
            ];
            match util::command("docker", args, root) {
                Ok(run_out) if run_out.status.success() => {
                    if wait_for_loki_ready(Duration::from_secs(25)) {
                        println!(
                            "Loki ({LOKI_CONTAINER}): creado y listo en http://127.0.0.1:3100"
                        );
                    } else {
                        eprintln!(
                            "[WARN] Loki ({LOKI_CONTAINER}) requiere atención: contenedor creado pero http://127.0.0.1:3100/ready no respondió a tiempo (revisa `docker logs {LOKI_CONTAINER}`)."
                        );
                    }
                }
                Ok(run_out) => {
                    let stderr = String::from_utf8_lossy(&run_out.stderr);
                    eprintln!(
                        "[WARN] Loki ({LOKI_CONTAINER}) requiere atención: `docker run` falló: {}",
                        stderr.trim()
                    );
                }
                Err(err) => {
                    eprintln!(
                        "[WARN] Loki ({LOKI_CONTAINER}) requiere atención: no se pudo ejecutar `docker run`: {err}"
                    );
                }
            }
        }
        Err(err) => {
            eprintln!(
                "[WARN] Loki ({LOKI_CONTAINER}) requiere atención: no se pudo consultar Docker: {err}"
            );
        }
    }
}

pub fn start_prometheus(
    root: &Path,
    exe: &Path,
    aiops_port: u16,
) -> Result<(), Box<dyn std::error::Error>> {
    if !exe.is_file() {
        return Err(format!("Prometheus executable not found: {}", exe.display()).into());
    }
    let base = std::env::var_os("LOCALAPPDATA").ok_or("LOCALAPPDATA is not set")?;
    let dir = Path::new(&base).join("AIOps/prometheus");
    fs::create_dir_all(&dir)?;
    let mut config =
        fs::read_to_string(root.join("infrastructure/observability/prometheus/prometheus.yml"))?;
    config = config.replace("127.0.0.1:8080", &format!("127.0.0.1:{aiops_port}"));
    let config_path = dir.join("prometheus.yml");
    fs::write(&config_path, config)?;
    util::run(
        exe.to_str().ok_or("invalid executable path")?,
        [
            "--config.file".to_owned(),
            config_path.display().to_string(),
            "--storage.tsdb.path".into(),
            dir.join("data").display().to_string(),
            "--storage.tsdb.retention.time=7d".into(),
            "--web.listen-address=127.0.0.1:9090".into(),
        ],
        root,
    )?;
    Ok(())
}

pub fn start_grafana(
    root: &Path,
    exe: &Path,
    port: u16,
    prometheus_url: &str,
) -> Result<(), Box<dyn std::error::Error>> {
    if !exe.is_file() {
        return Err(format!("Grafana executable not found: {}", exe.display()).into());
    }
    let base = std::env::var_os("LOCALAPPDATA").ok_or("LOCALAPPDATA is not set")?;
    let dir = Path::new(&base).join("AIOps");
    let data = dir.join("grafana-data");
    let logs = dir.join("grafana-logs");
    let plugins = dir.join("grafana-plugins");
    let provisioning = dir.join("grafana-config/provisioning");
    let dashboard_root = data.join("provisioned-dashboards");
    for p in [
        &data,
        &logs,
        &plugins,
        &provisioning.join("alerting"),
        &provisioning.join("datasources"),
        &provisioning.join("plugins"),
        &provisioning.join("dashboards"),
        &dashboard_root,
    ] {
        fs::create_dir_all(p)?;
    }
    let password_file = dir.join("grafana-admin-password");
    if !password_file.exists() {
        fs::write(&password_file, bootstrap::random_secret()?)?;
    }
    let password = fs::read_to_string(&password_file)?;
    if password.trim().is_empty() {
        return Err("Grafana admin password file is empty".into());
    }
    fs::write(
        provisioning.join("datasources/prometheus.yaml"),
        format!(
            "apiVersion: 1\ndatasources:\n  - name: Prometheus\n    uid: aiops-prometheus\n    type: prometheus\n    access: proxy\n    url: {prometheus_url}\n    isDefault: true\n    editable: true\n    jsonData:\n      timeInterval: 1s\n"
        ),
    )?;
    let dashboard_path = dashboard_root.display().to_string().replace('\\', "/");
    fs::write(
        provisioning.join("dashboards/aiops.yaml"),
        format!(
            "apiVersion: 1\nproviders:\n  - name: AIOps\n    orgId: 1\n    folder: AIOps\n    type: file\n    disableDeletion: true\n    updateIntervalSeconds: 10\n    allowUiUpdates: false\n    options:\n      path: '{dashboard_path}'\n"
        ),
    )?;
    let dashboard = root.join("infrastructure/observability/grafana/aiops-overview.json");
    if !dashboard.is_file() {
        return Err("Grafana dashboard file is missing".into());
    }
    fs::copy(dashboard, dashboard_root.join("aiops-overview.json"))?;
    let home = exe.parent().and_then(Path::parent).unwrap_or(root);
    let mut reset = Command::new(exe);
    reset
        .args(["cli", "--homepath"])
        .arg(home)
        .args(["admin", "reset-admin-password", "--password-from-stdin"])
        .current_dir(home)
        .stdin(Stdio::piped())
        .stdout(Stdio::null())
        .stderr(Stdio::null());
    let mut child = reset.spawn()?;
    use std::io::Write;
    child
        .stdin
        .take()
        .ok_or("Grafana reset stdin missing")?
        .write_all(password.trim().as_bytes())?;
    let status = child.wait()?;
    if !status.success() {
        return Err("Grafana admin password initialization failed".into());
    }
    let log = fs::File::create(logs.join("grafana-console.log"))?;
    let mut command = Command::new(exe);
    command
        .args(["server", "--homepath"])
        .arg(home)
        .current_dir(home)
        .env("GF_SERVER_HTTP_ADDR", "127.0.0.1")
        .env("GF_SERVER_HTTP_PORT", port.to_string())
        .env("GF_SECURITY_ADMIN_USER", "admin")
        .env("GF_SECURITY_ADMIN_PASSWORD", password.trim())
        .env("GF_USERS_ALLOW_SIGN_UP", "false")
        .env("GF_AUTH_ANONYMOUS_ENABLED", "false")
        .env("GF_DASHBOARDS_MIN_REFRESH_INTERVAL", "1s")
        .env("GF_PATHS_DATA", &data)
        .env("GF_PATHS_LOGS", &logs)
        .env("GF_PATHS_PLUGINS", &plugins)
        .env("GF_PATHS_PROVISIONING", &provisioning)
        .stdout(log.try_clone()?)
        .stderr(log);
    let status = command.status()?;
    if !status.success() {
        return Err(format!(
            "Grafana exited with {status}; inspect {}",
            logs.join("grafana-console.log").display()
        )
        .into());
    }
    Ok(())
}
