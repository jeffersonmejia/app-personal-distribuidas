use crate::util;
use std::collections::BTreeSet;
use std::io;
use std::path::Path;

#[derive(Debug, Default)]
struct Plan {
    rust_server: bool,
    rust_tools: bool,
    java: bool,
    healops_client: bool,
    microservices_client: bool,
    contracts: bool,
}

pub fn run(root: &Path, dry_run: bool) -> Result<(), Box<dyn std::error::Error>> {
    let changed = changed_files(root)?;
    if changed.is_empty() {
        println!("No changed or untracked files.");
        return Ok(());
    }

    let plan = make_plan(&changed);
    println!("Changed files ({}):", changed.len());
    for file in &changed {
        println!("  {file}");
    }
    let commands = commands(&plan);
    if commands.is_empty() {
        println!("No configured checks match these paths.");
        return Ok(());
    }
    println!("\nChecks:");
    for check in &commands {
        println!("  {}", check.display);
    }
    if dry_run {
        println!("\nDry run: no checks were executed.");
        return Ok(());
    }
    for check in commands {
        println!("\n> {}", check.display);
        check.run(root)?;
    }
    Ok(())
}

pub fn doctor(root: &Path) {
    let checks = [
        ("Rust compiler", "rustc"),
        ("Cargo", "cargo"),
        ("Java", "java"),
        ("Node.js", "node"),
        ("pnpm", "pnpm"),
        ("Docker", "docker"),
        ("WSL", "wsl"),
        ("uv (optional ML)", "uv"),
    ];
    println!("Local development prerequisites:");
    for (label, executable) in checks {
        let state = if executable_available(executable) {
            "available"
        } else {
            "missing"
        };
        println!("  {label}: {state}");
    }
    let initialized = root.join(".env").is_file()
        && [
            "auth-db-password",
            "products-db-password",
            "orders-db-password",
            "microservices-auth-bootstrap-key",
            "microservices-auth-private-key.pem",
            "microservices-auth-public-key.pem",
        ]
        .iter()
        .all(|name| root.join(".secrets").join(name).is_file());
    println!(
        "  Local configuration and credentials: {}",
        if initialized { "ready" } else { "incomplete" }
    );
    println!(
        "  Maven wrapper: {}",
        if root.join("apps/mvnw.cmd").is_file() {
            "available"
        } else {
            "missing"
        }
    );
    println!("\nDoctor is read-only; it does not install tools, start services, or run workloads.");
}

fn executable_available(name: &str) -> bool {
    let Some(path) = std::env::var_os("PATH") else {
        return false;
    };
    std::env::split_paths(&path).any(|directory| {
        if directory.join(name).is_file() {
            return true;
        }
        cfg!(windows)
            && [".exe", ".cmd", ".bat"]
                .iter()
                .any(|extension| directory.join(format!("{name}{extension}")).is_file())
    })
}

fn changed_files(root: &Path) -> io::Result<BTreeSet<String>> {
    let mut files = BTreeSet::new();
    for args in [
        vec!["diff", "--name-only", "HEAD"],
        vec!["ls-files", "--others", "--exclude-standard"],
    ] {
        let output = util::command("git", args, root)?;
        if !output.status.success() {
            return Err(io::Error::other(
                String::from_utf8_lossy(&output.stderr).trim().to_owned(),
            ));
        }
        files.extend(
            String::from_utf8_lossy(&output.stdout)
                .lines()
                .filter(|line| !line.trim().is_empty())
                .map(|line| line.replace('\\', "/")),
        );
    }
    Ok(files)
}

fn make_plan(files: &BTreeSet<String>) -> Plan {
    let mut plan = Plan::default();
    for file in files {
        plan.rust_server |= file.starts_with("apps/healops/server/");
        plan.rust_tools |= file.starts_with("tools/");
        plan.java |= file.starts_with("apps/workloads/microservices/auth/")
            || file.starts_with("apps/workloads/microservices/products/")
            || file.starts_with("apps/workloads/microservices/orders/");
        plan.healops_client |= file.starts_with("apps/healops/client/");
        plan.microservices_client |= file.starts_with("apps/workloads/microservices/client/");
        plan.contracts |= file.starts_with("apps/healops/contracts/")
            || file.starts_with("apps/workloads/microservices/") && file.contains("/contracts/");
    }
    plan
}

struct Check {
    display: String,
    program: &'static str,
    args: Vec<&'static str>,
    cwd: &'static str,
    windows_cmd: bool,
}

impl Check {
    fn run(&self, root: &Path) -> io::Result<()> {
        let cwd = root.join(self.cwd);
        if cfg!(windows) && self.windows_cmd {
            let command_line = self.args.join(" ");
            util::run("cmd.exe", ["/D", "/S", "/C", &command_line], &cwd)
        } else if self.windows_cmd && self.args.first() == Some(&"apps\\mvnw.cmd") {
            let args = std::iter::once("./mvnw").chain(self.args.iter().skip(1).copied());
            util::run("sh", args, &root.join("apps"))
        } else if self.windows_cmd {
            util::run(self.args[0], self.args.iter().skip(1).copied(), &cwd)
        } else {
            util::run(self.program, self.args.iter().copied(), &cwd)
        }
    }
}

fn commands(plan: &Plan) -> Vec<Check> {
    let mut checks = Vec::new();
    if plan.rust_server {
        checks.push(Check {
            display: "cargo fmt --all -- --check (HealOps server)".into(),
            program: "cargo",
            args: vec!["fmt", "--all", "--", "--check"],
            cwd: "apps/healops/server",
            windows_cmd: false,
        });
        checks.push(Check {
            display: "cargo clippy --all-targets -- -D warnings (HealOps server)".into(),
            program: "cargo",
            args: vec!["clippy", "--all-targets", "--", "-D", "warnings"],
            cwd: "apps/healops/server",
            windows_cmd: false,
        });
        checks.push(Check {
            display: "cargo test (HealOps server)".into(),
            program: "cargo",
            args: vec!["test"],
            cwd: "apps/healops/server",
            windows_cmd: false,
        });
    }
    if plan.rust_tools {
        checks.push(Check {
            display: "cargo fmt --manifest-path tools/Cargo.toml -- --check".into(),
            program: "cargo",
            args: vec![
                "fmt",
                "--manifest-path",
                "tools/Cargo.toml",
                "--",
                "--check",
            ],
            cwd: ".",
            windows_cmd: false,
        });
        checks.push(Check {
            display: "cargo test --manifest-path tools/Cargo.toml".into(),
            program: "cargo",
            args: vec!["test", "--manifest-path", "tools/Cargo.toml"],
            cwd: ".",
            windows_cmd: false,
        });
    }
    if plan.java {
        checks.push(Check {
            display: "Maven tests (microservices)".into(),
            program: "cmd.exe",
            args: vec![
                "apps\\mvnw.cmd",
                "--batch-mode",
                "--no-transfer-progress",
                "test",
            ],
            cwd: ".",
            windows_cmd: true,
        });
    }
    for (enabled, dir, label) in [
        (plan.healops_client, "apps/healops/client", "HealOps client"),
        (
            plan.microservices_client,
            "apps/workloads/microservices/client",
            "Microservices client",
        ),
    ] {
        if enabled {
            for script in ["lint", "test", "build"] {
                checks.push(Check {
                    display: format!("pnpm {script} ({label})"),
                    program: "pnpm",
                    args: vec!["pnpm", script],
                    cwd: dir,
                    windows_cmd: true,
                });
            }
        }
    }
    if plan.contracts {
        checks.push(Check {
            display: "dev-tools quality contracts".into(),
            program: "dev-tools",
            args: vec!["dev-tools", "quality", "contracts"],
            cwd: ".",
            windows_cmd: true,
        });
    }
    checks
}
