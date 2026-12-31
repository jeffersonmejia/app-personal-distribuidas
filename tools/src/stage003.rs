use crate::{Scenario, Viewport};
use serde_json::json;
use std::fs::{self, File};
use std::path::Path;
use std::process::{Child, Command, Stdio};
use std::thread;
use std::time::{Duration, Instant, SystemTime, UNIX_EPOCH};

fn run_command(
    root: &Path,
    program: &str,
    args: &[String],
    env: &[(String, String)],
) -> Result<(), Box<dyn std::error::Error>> {
    let mut c = Command::new(program);
    c.args(args).current_dir(root).envs(env.iter().cloned());
    let s = c.status()?;
    if !s.success() {
        return Err(format!("{program} exited with {s}").into());
    }
    Ok(())
}
fn compose(
    root: &Path,
    project: &str,
    env: &[(String, String)],
    command: &[&str],
) -> Result<(), Box<dyn std::error::Error>> {
    let mut args = vec![
        "compose".to_owned(),
        "-p".into(),
        project.into(),
        "--env-file".into(),
        ".env".into(),
        "--file".into(),
        "compose.yaml".into(),
    ];
    args.extend(command.iter().map(|s| s.to_string()));
    run_command(root, "docker", &args, env)
}
fn spawn(
    name: &str,
    exe: &Path,
    args: &[String],
    cwd: &Path,
    env: &[(String, String)],
    dir: &Path,
) -> Result<Child, Box<dyn std::error::Error>> {
    let out = File::create(dir.join(format!("{name}.stdout.log")))?;
    let err = File::create(dir.join(format!("{name}.stderr.log")))?;
    let mut c = Command::new(exe);
    c.args(args)
        .current_dir(cwd)
        .envs(env.iter().cloned())
        .stdin(Stdio::null())
        .stdout(out)
        .stderr(err);
    #[cfg(windows)]
    {
        use std::os::windows::process::CommandExt;
        c.creation_flags(0x08000000);
    }
    Ok(c.spawn()?)
}
fn wait(url: &str, child: &mut Child) -> Result<(), Box<dyn std::error::Error>> {
    let deadline = Instant::now() + Duration::from_secs(45);
    while Instant::now() < deadline {
        if let Some(s) = child.try_wait()? {
            return Err(format!("service exited before readiness: {s}").into());
        }
        if crate::util::is_ready(url) {
            return Ok(());
        }
        thread::sleep(Duration::from_millis(250))
    }
    Err(format!("service did not become ready: {url}").into())
}
fn timestamp() -> u128 {
    SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .unwrap_or_default()
        .as_millis()
}
fn encode_url(value: &str) -> String {
    let mut out = String::new();
    for b in value.bytes() {
        if b.is_ascii_alphanumeric() || b"-._~".contains(&b) {
            out.push(b as char)
        } else {
            out.push_str(&format!("%{b:02X}"))
        }
    }
    out
}
fn check_ports(ports: &[u16]) -> Result<(), Box<dyn std::error::Error>> {
    for p in ports {
        if std::net::TcpListener::bind(("127.0.0.1", *p)).is_err() {
            return Err(
                format!("required port {p} is occupied; existing services left untouched").into(),
            );
        }
    }
    Ok(())
}

pub fn run(
    root: &Path,
    viewport: Viewport,
    scenario: Scenario,
    include_accessibility: bool,
    prometheus: Option<&Path>,
) -> Result<(), Box<dyn std::error::Error>> {
    let scenario_name = match scenario {
        Scenario::Events => "events",
        Scenario::Signals => "signals",
        Scenario::Network => "network",
    };
    let viewports: Vec<(&str, &str, &str)> = match viewport {
        Viewport::Desktop => vec![("desktop", "1440", "1000")],
        Viewport::Mobile => vec![("mobile", "390", "844")],
        Viewport::Both => vec![("desktop", "1440", "1000"), ("mobile", "390", "844")],
    };
    if matches!(scenario, Scenario::Signals) && prometheus.is_none_or(|p| !p.is_file()) {
        return Err(
            "signals scenario requires --prometheus-executable with an installed Prometheus binary"
                .into(),
        );
    }
    crate::util::require_files(
        root,
        &[
            "aiops-app-password",
            "aiops-bootstrap-password",
            "aiops-jwt-signing-key",
        ],
    )?;
    let (ports, feature, bins) = match scenario {
        Scenario::Events => (
            &[8080, 9090, 5173, 55441][..],
            "stage003-test-fixture",
            vec!["aiops-server", "stage003-fixture"],
        ),
        Scenario::Signals => (
            &[8080, 9090, 5173, 9091, 55441, 55442, 18081, 18082, 18083][..],
            "container-observer",
            vec!["aiops-server", "aiops-container-observer"],
        ),
        Scenario::Network => (&[55442, 18081, 18082, 18083][..], "", vec![]),
    };
    check_ports(ports)?;
    let run_id = format!(
        "stage003-{scenario_name}-{}-{}",
        timestamp(),
        &uuid::Uuid::new_v4().simple().to_string()[..8]
    );
    let output = root.join("apps/workloads/ml/runs/temp").join(&run_id);
    fs::create_dir_all(&output)?;
    let mut children: Vec<Child> = Vec::new();
    let mut db_created = false;
    let mut container_suffix = String::new();
    let port_state = output.join("rootlesskit-loopback-ports.json");
    let mut microservices_created = false;
    let mut verdict = "FAIL";
    let result = (|| -> Result<(), Box<dyn std::error::Error>> {
        if matches!(scenario, Scenario::Network) {
            crate::bootstrap::initialize_microservices(root)?;
            crate::util::run(
                "wsl.exe",
                [
                    "-d",
                    "Ubuntu",
                    "--",
                    "systemctl",
                    "--user",
                    "start",
                    "docker",
                ],
                root,
            )?;
            for image in [
                "microservices-auth",
                "microservices-products",
                "microservices-orders",
            ] {
                crate::util::run(
                    "wsl.exe",
                    [
                        "-d",
                        "Ubuntu",
                        "--",
                        "docker",
                        "image",
                        "inspect",
                        &format!("app-personal-distribuidas/{image}:local"),
                        "--format",
                        "{{.Id}}",
                    ],
                    root,
                )?;
            }
            let env = vec![("LAB_POSTGRES_PORT".into(), "55442".into())];
            compose(
                root,
                &run_id,
                &env,
                &["up", "-d", "--wait", "microservices-postgres"],
            )?;
            db_created = true;
            container_suffix = format!(
                "-s003signals-{}",
                &uuid::Uuid::new_v4().simple().to_string()[..8]
            );
            let linux_state = port_state.clone();
            crate::operations::deploy_microservices(
                root,
                crate::DeployArgs {
                    wsl_distribution: "Ubuntu".into(),
                    postgres_port: 55442,
                    container_suffix: container_suffix.clone(),
                    port_forward_state: Some(linux_state),
                    enable_evaluation_faults: false,
                },
            )?;
            microservices_created = true;
            verdict = "PASS";
            return Ok(());
        }
        if matches!(scenario, Scenario::Signals) {
            crate::bootstrap::initialize_microservices(root)?;
            crate::util::run(
                "wsl.exe",
                [
                    "-d",
                    "Ubuntu",
                    "--",
                    "systemctl",
                    "--user",
                    "start",
                    "docker",
                ],
                root,
            )?;
            let maven = root.join("apps/mvnw.cmd").display().to_string();
            for args in [
                format!(
                    "\"{maven}\" -f apps/workloads/microservices/auth/pom.xml -q -DskipTests package"
                ),
                format!(
                    "\"{maven}\" -f apps/pom.xml -q -pl workloads/microservices/products,workloads/microservices/orders -am -DskipTests package"
                ),
            ] {
                run_command(
                    root,
                    "cmd.exe",
                    &["/D".into(), "/S".into(), "/C".into(), args],
                    &[],
                )?;
            }
            crate::operations::build_microservices(root, "Ubuntu")?;
        }
        let server_manifest = "apps/healops/server/Cargo.toml";
        let mut build = vec![
            "build".into(),
            "--manifest-path".into(),
            server_manifest.into(),
            "--locked".into(),
            "--offline".into(),
            "--features".into(),
            feature.into(),
        ];
        for bin in &bins {
            build.extend(["--bin".into(), (*bin).into()])
        }
        run_command(root, "cargo", &build, &[])?;
        let harness = root.join("quality/integration/aiops-client-e2e");
        if matches!(scenario, Scenario::Events)
            && !harness.join("node_modules/.bin/playwright.cmd").is_file()
        {
            run_command(
                &harness,
                "pnpm",
                &["install".into(), "--frozen-lockfile".into()],
                &[],
            )?;
        }
        if matches!(scenario, Scenario::Events) {
            run_command(
                &harness,
                "pnpm",
                &[
                    "exec".into(),
                    "playwright".into(),
                    "install".into(),
                    "chromium".into(),
                ],
                &[],
            )?;
        }
        let secret = fs::read_to_string(root.join(".secrets/aiops-app-password"))?;
        let mut env = crate::util::env_file(&root.join(".env"))?;
        env.extend([
            ("AIOPS_POSTGRES_PORT".into(), "55441".into()),
            (
                "AIOPS_DATABASE_URL".into(),
                format!(
                    "postgres://aiops_app:{}@127.0.0.1:55441/aiops_db?connect_timeout=3",
                    encode_url(secret.trim())
                ),
            ),
            ("AIOPS_SERVER_PORT".into(), "8080".into()),
            ("AIOPS_SERVER_ADDRESS".into(), "127.0.0.1".into()),
            (
                "AIOPS_DEVELOPMENT_INFERENCE_ENABLED".into(),
                if matches!(scenario, Scenario::Signals) {
                    "true"
                } else {
                    "false"
                }
                .into(),
            ),
            ("RUST_LOG".into(), "info".into()),
            (
                "AIOPS_CORS_ALLOWED_ORIGINS".into(),
                "http://127.0.0.1:5173".into(),
            ),
            (
                "AIOPS_BOOTSTRAP_SECRET_FILE".into(),
                root.join(".secrets/aiops-bootstrap-password")
                    .display()
                    .to_string(),
            ),
            (
                "AIOPS_JWT_SIGNING_KEY_FILE".into(),
                root.join(".secrets/aiops-jwt-signing-key")
                    .display()
                    .to_string(),
            ),
            (
                "AIOPS_E2E_USERNAME".into(),
                format!(
                    "stage003-{}",
                    &uuid::Uuid::new_v4().simple().to_string()[..12]
                ),
            ),
            (
                "AIOPS_E2E_PASSWORD".into(),
                crate::bootstrap::random_secret()?,
            ),
            ("AIOPS_E2E_INCIDENT_FLOW".into(), "1".into()),
            ("AIOPS_E2E_BASE_URL".into(), "http://127.0.0.1:5173".into()),
        ]);
        if matches!(scenario, Scenario::Signals) {
            let suffix = format!(
                "-s003signals-{}",
                &uuid::Uuid::new_v4().simple().to_string()[..8]
            );
            container_suffix = suffix.clone();
            env.extend([
                ("AIOPS_OBSERVER_WSL_DISTRIBUTION".into(), "Ubuntu".into()),
                ("AIOPS_OBSERVER_CONTAINER_SUFFIX".into(), suffix.clone()),
                ("AIOPS_STAGE003_REAL_SIGNALS".into(), "1".into()),
                (
                    "LAB_E2E_USERNAME".into(),
                    format!(
                        "signal-{}",
                        &uuid::Uuid::new_v4().simple().to_string()[..12]
                    ),
                ),
                (
                    "LAB_E2E_PASSWORD".into(),
                    crate::bootstrap::random_secret()?,
                ),
                (
                    "LAB_AUTH_BOOTSTRAP_SECRET_FILE".into(),
                    root.join(".secrets/microservices-auth-bootstrap-key")
                        .display()
                        .to_string(),
                ),
                (
                    "AIOPS_STAGE003_SIGNAL_EVIDENCE_FILE".into(),
                    output.join("signals.json").display().to_string(),
                ),
            ]);
        }
        let mut db_env = env.clone();
        db_env.push(("AIOPS_POSTGRES_PORT".into(), "55441".into()));
        let mut database_services = vec!["up", "-d", "--wait", "aiops-postgres"];
        if matches!(scenario, Scenario::Signals) {
            db_env.push(("LAB_POSTGRES_PORT".into(), "55442".into()));
            db_env.push((
                "LAB_POSTGRES_VOLUME".into(),
                format!("{run_id}_laboratory_pgdata"),
            ));
            database_services.push("microservices-postgres");
        }
        compose(root, &run_id, &db_env, &database_services)?;
        db_created = true;
        let mut test_env = env.clone();
        test_env.push(("AIOPS_STAGE003_TEST_DATABASE".into(), "1".into()));
        run_command(
            root,
            "cargo",
            &[
                "test".into(),
                "--manifest-path".into(),
                server_manifest.into(),
                "--locked".into(),
                "--offline".into(),
                "--test".into(),
                "diagnosis_evidence_flow".into(),
                "--".into(),
                "--ignored".into(),
                "--nocapture".into(),
            ],
            &test_env,
        )?;
        if matches!(scenario, Scenario::Signals) {
            crate::operations::deploy_microservices(
                root,
                crate::DeployArgs {
                    wsl_distribution: "Ubuntu".into(),
                    postgres_port: 55442,
                    container_suffix: container_suffix.clone(),
                    port_forward_state: Some(port_state.clone()),
                    enable_evaluation_faults: false,
                },
            )?;
            microservices_created = true;
            let bindir = root.join("apps/healops/server/target/debug");
            children.push(spawn(
                "observer",
                &bindir.join("aiops-container-observer.exe"),
                &[],
                root,
                &env,
                &output,
            )?);
            wait(
                "http://127.0.0.1:9091/metrics",
                children.last_mut().unwrap(),
            )?;
            let prom_args = vec![
                format!(
                    "--config.file={}",
                    root.join("infrastructure/observability/prometheus/prometheus.yml")
                        .display()
                ),
                format!(
                    "--storage.tsdb.path={}",
                    output.join("prometheus-data").display()
                ),
                "--storage.tsdb.retention.time=7d".into(),
                "--web.listen-address=127.0.0.1:9090".into(),
            ];
            children.push(spawn(
                "prometheus",
                prometheus.unwrap(),
                &prom_args,
                root,
                &env,
                &output,
            )?);
            wait(
                "http://127.0.0.1:9090/-/ready",
                children.last_mut().unwrap(),
            )?;
            children.push(spawn(
                "api",
                &bindir.join("aiops-server.exe"),
                &[],
                root,
                &env,
                &output,
            )?);
            wait(
                "http://127.0.0.1:8080/actuator/health",
                children.last_mut().unwrap(),
            )?;
            let bootstrap_key = fs::read_to_string(root.join(".secrets/aiops-bootstrap-password"))?;
            let username = env
                .iter()
                .find(|(k, _)| k == "AIOPS_E2E_USERNAME")
                .unwrap()
                .1
                .clone();
            let password = env
                .iter()
                .find(|(k, _)| k == "AIOPS_E2E_PASSWORD")
                .unwrap()
                .1
                .clone();
            let payload = json!({"username":username,"password":password}).to_string();
            let (code, _) = crate::operations::http_request(
                "POST",
                "http://127.0.0.1:8080/api/v1/auth/bootstrap",
                &[
                    ("X-AIOps-Bootstrap-Key".into(), bootstrap_key.trim().into()),
                    ("Content-Type".into(), "application/json".into()),
                ],
                Some(&payload),
            )?;
            if code != 201 {
                return Err(format!("temporary AIOps admin bootstrap returned HTTP {code}").into());
            }
            let mut real_env = env.clone();
            real_env.push(("AIOPS_STAGE003_REAL_SIGNALS".into(), "1".into()));
            run_command(
                root,
                "cargo",
                &[
                    "test".into(),
                    "--manifest-path".into(),
                    server_manifest.into(),
                    "--locked".into(),
                    "--offline".into(),
                    "--features".into(),
                    "container-observer".into(),
                    "--test".into(),
                    "real_signal_sources".into(),
                    "--".into(),
                    "--ignored".into(),
                    "--nocapture".into(),
                ],
                &real_env,
            )?;
            if include_accessibility {
                let vite = root.join("apps/healops/client/node_modules/vite/bin/vite.js");
                children.push(spawn(
                    "vite",
                    Path::new("node"),
                    &[
                        vite.display().to_string(),
                        "--host".into(),
                        "127.0.0.1".into(),
                        "--port".into(),
                        "5173".into(),
                        "--strictPort".into(),
                    ],
                    &root.join("apps/healops/client"),
                    &env,
                    &output,
                )?);
                wait("http://127.0.0.1:5173", children.last_mut().unwrap())?;
                for (label, width, height) in &viewports {
                    let mut browser_env = env.clone();
                    browser_env.extend([
                        ("AIOPS_E2E_REAL_GRAPH".into(), "1".into()),
                        ("AIOPS_E2E_VIEWPORT_WIDTH".into(), (*width).into()),
                        ("AIOPS_E2E_VIEWPORT_HEIGHT".into(), (*height).into()),
                    ]);
                    let specs = vec![
                        "exec".into(),
                        "playwright".into(),
                        "test".into(),
                        "specs/real-graph.spec.ts".into(),
                        "specs/accessibility.spec.ts".into(),
                    ];
                    run_command(&harness, "pnpm", &specs, &browser_env)
                        .map_err(|e| format!("real graph accessibility {label}: {e}"))?;
                }
            }
            verdict = "PASS";
            return Ok(());
        }
        let bindir = root.join("apps/healops/server/target/debug");
        children.push(spawn(
            "fixture",
            &bindir.join("stage003-fixture.exe"),
            &[],
            root,
            &env,
            &output,
        )?);
        wait(
            "http://127.0.0.1:9090/__test/health",
            children.last_mut().unwrap(),
        )?;
        children.push(spawn(
            "api",
            &bindir.join("aiops-server.exe"),
            &[],
            root,
            &env,
            &output,
        )?);
        wait(
            "http://127.0.0.1:8080/actuator/health",
            children.last_mut().unwrap(),
        )?;
        let bootstrap_key = fs::read_to_string(root.join(".secrets/aiops-bootstrap-password"))?;
        let username = env
            .iter()
            .find(|(k, _)| k == "AIOPS_E2E_USERNAME")
            .unwrap()
            .1
            .clone();
        let password = env
            .iter()
            .find(|(k, _)| k == "AIOPS_E2E_PASSWORD")
            .unwrap()
            .1
            .clone();
        let body = json!({"username":username,"password":password}).to_string();
        let (status, _) = crate::operations::http_request(
            "POST",
            "http://127.0.0.1:8080/api/v1/auth/bootstrap",
            &[
                ("X-AIOps-Bootstrap-Key".into(), bootstrap_key.trim().into()),
                ("Content-Type".into(), "application/json".into()),
            ],
            Some(&body),
        )?;
        if status != 201 {
            return Err(format!("temporary administrator bootstrap returned HTTP {status}").into());
        }
        let vite = root.join("apps/healops/client/node_modules/vite/bin/vite.js");
        children.push(spawn(
            "vite",
            Path::new("node"),
            &[
                vite.display().to_string(),
                "--host".into(),
                "127.0.0.1".into(),
                "--port".into(),
                "5173".into(),
                "--strictPort".into(),
            ],
            &root.join("apps/healops/client"),
            &env,
            &output,
        )?);
        wait("http://127.0.0.1:5173", children.last_mut().unwrap())?;
        for (label, width, height) in &viewports {
            let mut browser_env = env.clone();
            browser_env.extend([
                ("AIOPS_E2E_VIEWPORT_WIDTH".into(), (*width).into()),
                ("AIOPS_E2E_VIEWPORT_HEIGHT".into(), (*height).into()),
            ]);
            let mut args = vec![
                "exec".into(),
                "playwright".into(),
                "test".into(),
                "specs/incident-reconnect.spec.ts".into(),
            ];
            if include_accessibility {
                args.push("specs/accessibility.spec.ts".into())
            }
            run_command(&harness, "pnpm", &args, &browser_env)
                .map_err(|e| format!("Playwright {label} failed: {e}"))?;
        }
        verdict = "PASS";
        Ok(())
    })();
    for child in &mut children {
        if child.try_wait()?.is_none() {
            let _ = child.kill();
            let _ = child.wait();
        }
    }
    if microservices_created {
        for base in [
            "microservices-auth",
            "microservices-products",
            "microservices-orders",
        ] {
            let name = format!("{base}{container_suffix}");
            let _ = crate::util::command(
                "wsl.exe",
                ["-d", "Ubuntu", "--", "docker", "rm", "-f", &name],
                root,
            );
        }
        let _ = crate::rootless::manage_ports(
            root,
            crate::PortsArgs {
                action: crate::PortAction::Remove,
                wsl_distribution: "Ubuntu".into(),
                state_path: port_state.clone(),
                container_suffix: container_suffix.clone(),
            },
        );
    }
    if db_created {
        let _ = compose(
            root,
            &run_id,
            &[],
            &["down", "--volumes", "--remove-orphans"],
        );
    }
    let result_file = output.join("result.json");
    fs::write(
        result_file,
        serde_json::to_vec_pretty(
            &json!({"runId":run_id,"verdict":if result.is_ok(){verdict}else{"FAIL"},"scenario":scenario_name,"viewport":format!("{viewport:?}"),"utcEpochMs":timestamp()}),
        )?,
    )?;
    if let Err(error) = result {
        return Err(format!(
            "Stage003 {scenario_name} failed; evidence: {}: {error}",
            output.display()
        )
        .into());
    }
    if matches!(scenario, Scenario::Network) {
        println!(
            "Network resources were prepared and cleaned up; evidence: {}",
            output.display()
        )
    } else {
        println!(
            "Stage003 {scenario_name} passed; evidence: {}",
            output.display()
        )
    }
    Ok(())
}
