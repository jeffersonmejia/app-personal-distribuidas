use crate::{PortAction, PortsArgs, util};
use serde_json::{Value, json};
use std::fs;
use std::io::{Read, Write};
use std::path::{Path, PathBuf};
use std::process::{Command, Stdio};

const PORTS: [u16; 3] = [18081, 18082, 18083];

fn api(
    distro: &str,
    method: &str,
    path: &str,
    payload: Option<&Value>,
) -> Result<(u16, Value), Box<dyn std::error::Error>> {
    let uid = util::checked_output(
        util::command("wsl.exe", ["-d", distro, "--", "id", "-u"], Path::new("."))?,
        "WSL user id",
    )?;
    let socket = format!("/run/user/{}/dockerd-rootless/api.sock", uid.trim());
    let body = payload.map(Value::to_string).unwrap_or_default();
    let request = format!(
        "{method} {path} HTTP/1.1\r\nHost: rootlesskit\r\nConnection: close\r\nContent-Type: application/json\r\nContent-Length: {}\r\n\r\n{body}",
        body.len()
    );
    let mut child = Command::new("wsl.exe")
        .args(["-d", distro, "--", "nc", "-U", &socket])
        .stdin(Stdio::piped())
        .stdout(Stdio::piped())
        .stderr(Stdio::piped())
        .spawn()?;
    child
        .stdin
        .take()
        .ok_or("failed to open WSL socket input")?
        .write_all(request.as_bytes())?;
    let mut raw = Vec::new();
    child
        .stdout
        .take()
        .ok_or("failed to open WSL socket output")?
        .take(65_537)
        .read_to_end(&mut raw)?;
    let output = child.wait_with_output()?;
    if !output.status.success() && raw.is_empty() {
        return Err(format!(
            "WSL nc failed: {}",
            String::from_utf8_lossy(&output.stderr).trim()
        )
        .into());
    }
    let text = String::from_utf8(raw)?;
    let (head, data) = text
        .split_once("\r\n\r\n")
        .ok_or("invalid RootlessKit HTTP response")?;
    let status = head
        .lines()
        .next()
        .and_then(|line| line.split_whitespace().nth(1))
        .ok_or("missing HTTP status")?
        .parse::<u16>()?;
    let decoded = if data.trim().is_empty() {
        Value::Null
    } else {
        serde_json::from_str(data.trim())?
    };
    Ok((status, decoded))
}

pub(crate) fn internal_port(port: u16) -> u16 {
    port + 100
}

fn spec(port: u16) -> Value {
    json!({"proto":"tcp","parentIP":"127.0.0.1","parentPort":port,"childIP":"127.0.0.1","childPort":internal_port(port)})
}
fn mappings(distro: &str) -> Result<Vec<Value>, Box<dyn std::error::Error>> {
    let (status, value) = api(distro, "GET", "/v1/ports", None)?;
    if status != 200 {
        return Err(format!("RootlessKit port listing returned HTTP {status}").into());
    }
    // RootlessKit serializes an empty Go slice as JSON null before any mapping exists.
    if value.is_null() {
        return Ok(Vec::new());
    }
    Ok(value
        .as_array()
        .cloned()
        .ok_or("RootlessKit port list is not an array")?)
}
fn state_path(root: &Path, raw: &Path) -> Result<PathBuf, Box<dyn std::error::Error>> {
    let base = root.join("apps/workloads/ml/runs/temp");
    fs::create_dir_all(&base)?;
    let path = if raw.is_absolute() {
        raw.to_path_buf()
    } else {
        root.join(raw)
    };
    let parent = path.parent().ok_or("state path has no parent")?;
    fs::create_dir_all(parent)?;
    let parent = parent.canonicalize()?;
    let base = base.canonicalize()?;
    if !parent.starts_with(&base) || path.extension().is_none_or(|x| x != "json") {
        return Err("state path must be a JSON file under apps/workloads/ml/runs/temp".into());
    }
    Ok(parent.join(path.file_name().ok_or("invalid state file name")?))
}

pub fn manage_ports(root: &Path, args: PortsArgs) -> Result<(), Box<dyn std::error::Error>> {
    if args.container_suffix.len() > 25
        || !args
            .container_suffix
            .chars()
            .all(|c| c.is_ascii_lowercase() || c.is_ascii_digit() || c == '-')
    {
        return Err("invalid deployment suffix".into());
    }
    let path = state_path(root, &args.state_path)?;
    match args.action {
        PortAction::Ensure => {
            let (status, info) = api(&args.wsl_distribution, "GET", "/v1/info", None)?;
            if status != 200
                || info["networkDriver"]["driver"] != "gvisor-tap-vsock"
                || info["portDriver"]["driver"] != "builtin"
                || info["portDriver"]["disallowLoopbackChildIP"] == true
            {
                return Err(
                    "RootlessKit configuration does not support loopback forwarding".into(),
                );
            }
            let old = if path.exists() {
                serde_json::from_slice::<Value>(&fs::read(&path)?)?
            } else {
                Value::Null
            };
            if !old.is_null() && old["containerSuffix"] != args.container_suffix {
                return Err("mapping manifest belongs to a different deployment suffix".into());
            }
            let mut owned = old["ports"].as_object().cloned().unwrap_or_default();
            let mut created = Vec::new();
            for port in PORTS {
                let current = mappings(&args.wsl_distribution)?;
                if let Some(entry) = current.iter().find(|e| e["spec"]["parentPort"] == port) {
                    if entry["spec"] != spec(port)
                        || owned
                            .get(&port.to_string())
                            .is_none_or(|id| *id != entry["id"])
                    {
                        return Err(
                            format!("port {port} has an unowned/conflicting mapping").into()
                        );
                    }
                    continue;
                }
                let (code, value) = api(
                    &args.wsl_distribution,
                    "POST",
                    "/v1/ports",
                    Some(&spec(port)),
                )?;
                if code != 201 || value["id"].as_u64().is_none() {
                    for id in created.iter().rev() {
                        let _ = api(
                            &args.wsl_distribution,
                            "DELETE",
                            &format!("/v1/ports/{id}"),
                            None,
                        );
                    }
                    return Err(
                        format!("RootlessKit failed to create port {port}: HTTP {code}").into(),
                    );
                }
                let id = value["id"].clone();
                owned.insert(port.to_string(), id.clone());
                created.push(id);
            }
            let manifest =
                json!({"version":1,"containerSuffix":args.container_suffix,"ports":owned});
            let tmp = path.with_extension("json.tmp");
            fs::write(&tmp, serde_json::to_vec(&manifest)?)?;
            fs::rename(tmp, path)?;
            println!(
                "RootlessKit loopback ports ensured: {}",
                PORTS
                    .iter()
                    .map(u16::to_string)
                    .collect::<Vec<_>>()
                    .join(",")
            );
        }
        PortAction::Remove => {
            if !path.exists() {
                println!("no owned port mappings");
                return Ok(());
            }
            let state: Value = serde_json::from_slice(&fs::read(&path)?)?;
            if state["containerSuffix"] != args.container_suffix {
                return Err("refusing to remove mappings for a different suffix".into());
            }
            let current = mappings(&args.wsl_distribution)?;
            for port in PORTS {
                if let Some(id) = state["ports"][port.to_string()].as_u64() {
                    if current
                        .iter()
                        .any(|x| x["id"] == id && x["spec"] == spec(port))
                    {
                        let (code, _) = api(
                            &args.wsl_distribution,
                            "DELETE",
                            &format!("/v1/ports/{id}"),
                            None,
                        )?;
                        if ![200, 204, 404].contains(&code) {
                            return Err(format!("failed to remove owned mapping {id}").into());
                        }
                    }
                } else {
                    return Err("mapping manifest has an invalid ID".into());
                }
            }
            fs::remove_file(path)?;
            println!("owned RootlessKit mappings removed");
        }
    }
    Ok(())
}
