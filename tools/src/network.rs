//! Local protection deployment. No database initialization, recovery, or volume removal.
use crate::{bootstrap, util};
use std::{fs, path::Path, process::Command};

type Error = Box<dyn std::error::Error>;

fn checked(root: &Path, args: &[&str]) -> Result<String, Error> {
    Ok(util::checked_output(
        util::command("docker", args.iter().copied(), root)?,
        "network Docker operation",
    )?)
}

fn compose(root: &Path, args: &[&str]) -> Result<(), Error> {
    let result = Command::new("docker")
        .current_dir(root)
        .args([
            "compose",
            "--project-name",
            "healops-protection",
            "--file",
            "infrastructure/network/compose.yaml",
        ])
        .args(args)
        .status()?;
    if !result.success() {
        return Err(
            "protection Compose operation failed; inspect `dev-tools network status`".into(),
        );
    }
    Ok(())
}

pub fn status(root: &Path) -> Result<(), Error> {
    compose(root, &["ps"])
}

pub fn start(root: &Path, database: &str, distro: &str) -> Result<(), Error> {
    if database.is_empty()
        || !database
            .bytes()
            .all(|b| b.is_ascii_alphanumeric() || b"_.-".contains(&b))
    {
        return Err("invalid database container name".into());
    }
    // Confirm the named running container is PostgreSQL before connecting it.
    let db: serde_json::Value = serde_json::from_str(&checked(root, &["inspect", database])?)?;
    if db[0]["State"]["Running"] != true
        || !db[0]["Config"]["Image"]
            .as_str()
            .is_some_and(|i| i.starts_with("postgres:"))
    {
        return Err(
            "the selected container must be an existing running PostgreSQL instance".into(),
        );
    }
    let dir = root.join(".secrets/network");
    fs::create_dir_all(dir.join("logs"))?;
    fs::OpenOptions::new()
        .create(true)
        .append(true)
        .open(dir.join("logs/access.log"))?;
    let key_file = dir.join("bouncer-key");
    if !key_file.exists() {
        fs::write(&key_file, bootstrap::random_secret()?)?;
    }
    let key = fs::read_to_string(key_file)?;
    if !key
        .trim()
        .bytes()
        .all(|b| b.is_ascii_alphanumeric() || b"+/=_-".contains(&b))
        || key.trim().len() < 24
    {
        return Err("invalid local bouncer key".into());
    }
    fs::write(
        dir.join("bouncer.env"),
        format!("CROWDSEC_API_KEY={}\n", key.trim()),
    )?;
    fs::write(
        dir.join("crowdsec.env"),
        format!("BOUNCER_KEY_HEALOPS={}\n", key.trim()),
    )?;
    // Source workload images from the repository's existing WSL build, only if missing locally.
    let mut missing = Vec::new();
    for service in ["auth", "products", "orders"] {
        let image = format!("app-personal-distribuidas/microservices-{service}:local");
        if !util::command("docker", ["image", "inspect", image.as_str()], root)?
            .status
            .success()
        {
            missing.push(image);
        }
    }
    if !missing.is_empty() {
        let archive = dir.join("workloads.tar");
        if archive.exists() {
            return Err(
                "workloads.tar already exists; refusing to overwrite an earlier transfer".into(),
            );
        }
        let windows_path = archive.to_string_lossy().replace('\\', "/");
        let linux_path = util::checked_output(
            util::command(
                "wsl.exe",
                ["-d", distro, "--exec", "wslpath", "-a", &windows_path],
                root,
            )?,
            "WSL transfer path",
        )?;
        println!("Transferring existing workload images to Docker Desktop (no rebuild).");
        let mut args = vec![
            "-d",
            distro,
            "--exec",
            "docker",
            "image",
            "save",
            "-o",
            linux_path.trim(),
        ];
        args.extend(missing.iter().map(String::as_str));
        util::checked_output(
            util::command("wsl.exe", args, root)?,
            "workload image export",
        )?;
        checked(root, &["image", "load", "-i", &archive.to_string_lossy()])?;
        fs::remove_file(archive)?;
    }
    let network = "healops-protection-backend";
    let exists = util::command("docker", ["network", "inspect", network], root)?;
    if exists.status.success() {
        let value: serde_json::Value = serde_json::from_slice(&exists.stdout)?;
        if value[0]["Internal"] != true {
            return Err("existing backend network is not internal; refusing to use it".into());
        }
    } else {
        checked(root, &["network", "create", "--internal", network])?;
    }
    if db[0]["NetworkSettings"]["Networks"].get(network).is_none() {
        checked(
            root,
            &[
                "network", "connect", "--alias", "database", network, database,
            ],
        )?;
    }
    compose(root, &["config", "--quiet"])?;
    compose(root, &["up", "--detach", "--wait", "--wait-timeout", "240"])?;
    println!("Protected API: http://127.0.0.1:18280 (loopback only)");
    println!("Existing databases and previous workload containers were preserved.");
    Ok(())
}
