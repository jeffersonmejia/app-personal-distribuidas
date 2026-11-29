use crate::{bootstrap, util};
use std::fs;
use std::path::Path;
use std::process::{Command, Stdio};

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
