use crate::util;
use serde_json::{json, Value};
use sha2::{Digest, Sha256};
use std::fs;
use std::io::Read;
use std::path::Path;
use std::process::{Command, Stdio};

struct Locks(Vec<std::path::PathBuf>);
impl Drop for Locks {
    fn drop(&mut self) {
        for path in &self.0 {
            let _ = fs::remove_file(path);
        }
    }
}

fn save(path: &Path, value: &Value) -> Result<(), Box<dyn std::error::Error>> {
    let tmp = path.with_extension("json.tmp");
    fs::write(&tmp, serde_json::to_vec_pretty(value)?)?;
    fs::rename(tmp, path)?;
    Ok(())
}
fn digest(path: &Path) -> Result<String, Box<dyn std::error::Error>> {
    let mut file = fs::File::open(path)?;
    let mut hash = Sha256::new();
    let mut buf = [0u8; 65536];
    loop {
        let count = file.read(&mut buf)?;
        if count == 0 {
            break;
        }
        hash.update(&buf[..count]);
    }
    Ok(format!("{:x}", hash.finalize()))
}
fn hardware(raw: &str) -> Result<Value, Box<dyn std::error::Error>> {
    let line = raw
        .lines()
        .find(|l| l.contains("Hardware:"))
        .ok_or("Colab status omitted hardware metadata")?;
    let mut map = std::collections::BTreeMap::new();
    for field in line.split('|').map(str::trim) {
        if let Some((k, v)) = field.split_once(':') {
            map.insert(k.trim().to_ascii_lowercase(), v.trim().to_owned());
        }
    }
    let hw = map
        .remove("hardware")
        .ok_or("Colab status omitted hardware field")?;
    let shape = map
        .remove("shape")
        .ok_or("Colab status omitted shape field")?;
    let variant = map
        .remove("variant")
        .ok_or("Colab status omitted variant field")?;
    let status = map
        .remove("status")
        .ok_or("Colab status omitted status field")?;
    Ok(json!({"hardware": hw, "shape": shape, "variant": variant, "status": status}))
}

fn session_list_contains(listing: &str, session: &str) -> bool {
    listing.lines().any(|line| {
        let line = line.trim();
        let listed_session = line
            .strip_prefix('[')
            .and_then(|value| value.split_once(']').map(|(name, _)| name))
            .or_else(|| line.split_whitespace().next());
        listed_session == Some(session)
    })
}

#[cfg(test)]
mod tests {
    use super::session_list_contains;

    #[test]
    fn matches_bracketed_session_listing() {
        let output = "[ml] m-s-usw1c4-example | Hardware: CPU | Shape: Standard";
        assert!(session_list_contains(output, "ml"));
    }

    #[test]
    fn matches_legacy_unbracketed_session_listing() {
        assert!(session_list_contains("ml\n", "ml"));
    }

    #[test]
    fn does_not_match_a_session_name_prefix() {
        assert!(!session_list_contains("[ml-extra] runtime-id", "ml"));
    }
}
fn remote_artifacts(
    session: &str,
    remote: &str,
    out: &Path,
) -> Result<Vec<String>, Box<dyn std::error::Error>> {
    let listing = colab(
        &["ls".into(), "-s".into(), session.into(), remote.into()],
        true,
    )
    .unwrap_or_default();
    let mut downloaded = Vec::new();
    for name in [
        "manifest.json",
        "diagnosis_rf_openrca2.onnx",
        "prediction_rf_openrca2.onnx",
    ] {
        if listing.contains(name) {
            let target = out.join(name);
            let args = [
                "download".into(),
                "-s".into(),
                session.into(),
                format!("{remote}/{name}"),
                wsl_path(&target)?,
            ];
            if colab(&args, false).is_ok() && target.is_file() {
                downloaded.push(name.to_owned())
            }
        }
    }
    Ok(downloaded)
}
fn validate_result(
    root: &Path,
    out: &Path,
    state: &Value,
) -> Result<Value, Box<dyn std::error::Error>> {
    let manifest_path = out.join("manifest.json");
    if !manifest_path.is_file() {
        return Ok(
            json!({"result":"NO_MANIFEST","reason":"remote evaluator did not produce a downloadable manifest"}),
        );
    }
    let manifest: Value = load(&manifest_path)?;
    let hashes = state["source_files_sha256"].clone();
    let matches = manifest["source_files_sha256"] == hashes;
    let mut result = json!({"result":manifest["evaluation_status"],"dataset":manifest["dataset"],"dataset_revision":manifest["dataset_revision"],"elapsed_seconds":manifest["elapsed_seconds"],"processed_case_count":manifest["processed_case_count"],"diagnosis_case_count":manifest["diagnosis_case_count"],"prediction_case_count":manifest["prediction_case_count"],"source_hashes_match":matches,"acceptance_eligible":manifest["acceptance_eligible"],"production_eligible":manifest["production_eligible"]});
    if !matches {
        result["artifact_validation"] = json!("NOT_RUN_SOURCE_HASH_MISMATCH");
        return Ok(result);
    }
    let artifacts = [
        "manifest.json",
        "diagnosis_rf_openrca2.onnx",
        "prediction_rf_openrca2.onnx",
    ];
    if !artifacts.iter().all(|name| out.join(name).is_file()) {
        result["artifact_validation"] = json!("NOT_RUN_REQUIRED_ARTIFACTS_MISSING");
        return Ok(result);
    }
    let ml = root.join("apps/workloads/ml");
    let cmd = util::command(
        "wsl.exe",
        ["-d", "Ubuntu", "--", "bash", "-lc", "command -v uv"],
        root,
    )?;
    if !cmd.status.success() {
        result["artifact_validation"] = json!("NOT_RUN_UV_NOT_INSTALLED");
        return Ok(result);
    }
    let validation = out.join("validation.json");
    let args = [
        "-d".into(),
        "Ubuntu".into(),
        "--".into(),
        "uv".into(),
        "run".into(),
        "--project".into(),
        wsl_path(&ml)?,
        "python".into(),
        wsl_path(&ml.join("src/validate_openrca2_artifacts.py"))?,
        wsl_path(out)?,
        "--output".into(),
        wsl_path(&validation)?,
    ];
    let output = util::command("wsl.exe", args, root)?;
    let mut text = String::from_utf8_lossy(&output.stdout).into_owned();
    text.push_str(&String::from_utf8_lossy(&output.stderr));
    fs::write(out.join("validation-output.txt"), &text)?;
    result["artifact_validation"] = json!(if output.status.success() {
        "PASS"
    } else {
        "FAIL"
    });
    result["validation_exit_code"] = json!(output.status.code());
    if validation.is_file() {
        result["validation"] = load(&validation)?;
    }
    Ok(result)
}
fn validate_id(id: &str) -> Result<(), Box<dyn std::error::Error>> {
    if id.is_empty()
        || id.len() > 80
        || !id
            .chars()
            .all(|c| c.is_ascii_alphanumeric() || "._-".contains(c))
    {
        return Err("invalid run ID".into());
    }
    Ok(())
}

fn wsl_path(path: &Path) -> Result<String, Box<dyn std::error::Error>> {
    let raw = path.to_str().ok_or("invalid path")?.replace('\\', "/");
    let bytes = raw.as_bytes();
    if bytes.len() >= 3 && bytes[0].is_ascii_alphabetic() && bytes[1] == b':' && bytes[2] == b'/' {
        let drive = (bytes[0] as char).to_ascii_lowercase();
        return Ok(format!("/mnt/{drive}/{}", &raw[3..]));
    }
    Ok(util::checked_output(
        util::command(
            "wsl.exe",
            ["-d", "Ubuntu", "--", "wslpath", "-a", &raw],
            Path::new("."),
        )?,
        "WSL path conversion",
    )?)
}
fn sh_quote(arg: &str) -> String {
    format!("'{}'", arg.replace('\'', "'\\''"))
}

fn colab(args: &[String], capture: bool) -> Result<String, Box<dyn std::error::Error>> {
    let mut script = String::from(
        "PATH=\"$HOME/.local/bin:$HOME/google-cloud-sdk/bin:$PATH\"; export PATH; exec colab --auth=adc",
    );
    for arg in args {
        script.push(' ');
        script.push_str(&sh_quote(arg));
    }
    let mut command = Command::new("wsl.exe");
    command.args(["-d", "Ubuntu", "--", "bash", "-lc", &script]);
    if capture {
        let out = command.output()?;
        if !out.status.success() {
            return Err(format!(
                "Colab command failed: {}",
                String::from_utf8_lossy(&out.stderr).trim()
            )
            .into());
        }
        Ok(String::from_utf8_lossy(&out.stdout).into_owned())
    } else {
        let status = command.status()?;
        if !status.success() {
            return Err(format!("Colab command exited with {status}").into());
        }
        Ok(String::new())
    }
}
fn output_dir(root: &Path) -> std::path::PathBuf {
    root.join("apps/workloads/ml/runs/colab-orchestrator")
}
fn load(path: &Path) -> Result<Value, Box<dyn std::error::Error>> {
    Ok(serde_json::from_slice(&fs::read(path)?)?)
}

fn wsl_check_cmd(script: &str) -> bool {
    Command::new("wsl.exe")
        .args([
            "-d",
            "Ubuntu",
            "--",
            "bash",
            "-lc",
            &format!("export PATH=\"$HOME/.local/bin:$HOME/google-cloud-sdk/bin:$PATH\"; {script}"),
        ])
        .stdout(Stdio::null())
        .stderr(Stdio::null())
        .status()
        .is_ok_and(|s| s.success())
}

pub fn doctor() -> Result<(), Box<dyn std::error::Error>> {
    let wsl_list = Command::new("wsl.exe").args(["-l", "-q"]).output().ok();
    let wsl_available = wsl_list.as_ref().is_some_and(|o| o.status.success());
    let ubuntu_installed = wsl_list.as_ref().is_some_and(|o| {
        let raw = String::from_utf8_lossy(&o.stdout).replace('\0', "");
        raw.lines().any(|l| l.trim().eq_ignore_ascii_case("Ubuntu"))
    });
    let uv_installed = ubuntu_installed && wsl_check_cmd("command -v uv >/dev/null 2>&1");
    let gcloud_installed = ubuntu_installed && wsl_check_cmd("command -v gcloud >/dev/null 2>&1");
    let colab_installed = ubuntu_installed && wsl_check_cmd("command -v colab >/dev/null 2>&1");
    let adc_present = ubuntu_installed
        && wsl_check_cmd("test -f \"$HOME/.config/gcloud/application_default_credentials.json\"");
    let adc_valid = adc_present
        && gcloud_installed
        && wsl_check_cmd("gcloud auth application-default print-access-token >/dev/null 2>&1");
    let tools_ready = ubuntu_installed && uv_installed && gcloud_installed && colab_installed;
    let ready = tools_ready && adc_valid;

    println!(
        "{}",
        serde_json::to_string(&json!({
            "wslAvailable": wsl_available,
            "ubuntuInstalled": ubuntu_installed,
            "uvInstalled": uv_installed,
            "gcloudInstalled": gcloud_installed,
            "colabInstalled": colab_installed,
            "adcPresent": adc_present,
            "adcValid": adc_valid,
            "toolsReady": tools_ready,
            "ready": ready,
        }))?
    );
    Ok(())
}

pub fn setup() -> Result<(), Box<dyn std::error::Error>> {
    let script = r#"
set -e
export PATH="$HOME/.local/bin:$HOME/google-cloud-sdk/bin:$PATH"
if ! command -v uv >/dev/null 2>&1; then
  curl -LsSf https://astral.sh/uv/install.sh | sh
  export PATH="$HOME/.local/bin:$PATH"
fi
if ! command -v colab >/dev/null 2>&1; then
  uv tool install --upgrade google-colab-cli
fi
if ! command -v gcloud >/dev/null 2>&1; then
  curl -sSL https://sdk.cloud.google.com | bash -s -- --disable-prompts --install-dir="$HOME"
fi
"#;
    util::run(
        "wsl.exe",
        ["-d", "Ubuntu", "--", "bash", "-lc", script],
        Path::new("."),
    )?;
    doctor()
}

pub fn revoke() -> Result<(), Box<dyn std::error::Error>> {
    let _ = Command::new("wsl.exe")
        .args([
            "-d",
            "Ubuntu",
            "--",
            "bash",
            "-lc",
            "rm -f \"$HOME/.config/gcloud/application_default_credentials.json\"",
        ])
        .status();
    doctor()
}

pub fn auth(login: bool) -> Result<(), Box<dyn std::error::Error>> {
    if login {
        let scopes = "openid,https://www.googleapis.com/auth/cloud-platform,https://www.googleapis.com/auth/userinfo.email,https://www.googleapis.com/auth/colaboratory,https://www.googleapis.com/auth/drive.file";
        util::run(
            "wsl.exe",
            [
                "-d",
                "Ubuntu",
                "--",
                "bash",
                "-lc",
                "export PATH=\"$HOME/.local/bin:$HOME/google-cloud-sdk/bin:$PATH\"; exec gcloud auth application-default login \"$@\"",
                "_",
                &format!("--scopes={scopes}"),
            ],
            Path::new("."),
        )?;
    }
    let out = colab(&["sessions".into()], true)?;
    let creds = util::checked_output(
        util::command(
            "wsl.exe",
            [
                "-d",
                "Ubuntu",
                "--",
                "bash",
                "-lc",
                "test -f ~/.config/gcloud/application_default_credentials.json && echo present",
            ],
            Path::new("."),
        )?,
        "Google ADC credentials",
    )?;
    if creds != "present" {
        return Err("Google ADC credentials are missing in Ubuntu WSL; rerun with --login".into());
    }
    println!("{{\"adc\":\"present\",\"colab_sessions\":\"available\"}}");
    let _ = out;
    Ok(())
}

pub fn run(
    root: &Path,
    session: &str,
    run_id: Option<&str>,
    create: bool,
    gpu: Option<&str>,
    high_mem: bool,
) -> Result<(), Box<dyn std::error::Error>> {
    let id = run_id
        .map(str::to_owned)
        .unwrap_or_else(|| format!("openrca2-{}", chrono_fallback()));
    validate_id(&id)?;
    let out = output_dir(root).join(&id);
    fs::create_dir_all(output_dir(root))?;
    let run_lock = output_dir(root).join(format!(".{id}.lock"));
    let mut lock_files = Vec::new();
    fs::OpenOptions::new()
        .write(true)
        .create_new(true)
        .open(&run_lock)?;
    lock_files.push(run_lock);
    let session_key = {
        let mut h = Sha256::new();
        h.update(session.as_bytes());
        h.finalize()[..10]
            .iter()
            .map(|b| format!("{b:02x}"))
            .collect::<String>()
    };
    let session_lock = output_dir(root).join(format!(".session-{session_key}.lock"));
    if let Err(error) = fs::OpenOptions::new()
        .write(true)
        .create_new(true)
        .open(&session_lock)
    {
        for p in &lock_files {
            let _ = fs::remove_file(p);
        }
        return Err(format!("another run owns Colab session '{session}': {error}").into());
    }
    lock_files.push(session_lock);
    let _locks = Locks(lock_files);
    if out.exists() {
        return Err(format!(
            "run ID already has saved evidence at {}; use resume or choose a new ID",
            out.display()
        )
        .into());
    }
    fs::create_dir(&out)?;
    let state_path = out.join("state.json");
    auth(false)?;
    let requirements = root.join("apps/workloads/ml/requirements-colab.txt");
    let ml = root.join("apps/workloads/ml");
    let source_files = [
        "evaluate_openrca2.py",
        "openrca2_features.py",
        "train_hybrid.py",
    ];
    let source_hashes: serde_json::Map<String, Value> = source_files
        .iter()
        .map(|n| Ok(((*n).to_owned(), json!(digest(&ml.join("src").join(n))?))))
        .collect::<Result<_, Box<dyn std::error::Error>>>()?;
    let remote = format!("/content/ml-runs/{id}");
    let mut state = json!({"run_id":id,"session":session,"status":"PREPARING","stage":"session_preflight","requirements_sha256":digest(&requirements)?,"source_files_sha256":source_hashes,"remote_output_dir":remote,"local_output_dir":out});
    save(&state_path, &state)?;
    let sessions = colab(&["sessions".into()], true)?;
    if !session_list_contains(&sessions, session) {
        if !create {
            return Err(
                format!("Colab session '{session}' not found; pass --create-session").into(),
            );
        }
        let mut args = vec!["new".into(), "-s".into(), session.into()];
        if let Some(gpu) = gpu {
            args.extend(["--gpu".into(), gpu.into()])
        }
        if high_mem {
            args.push("--high-mem".into())
        }
        colab(&args, false)?;
    }
    let raw = colab(&["status".into(), "-s".into(), session.into()], true)?;
    fs::write(out.join("colab-status.txt"), &raw)?;
    let hw = hardware(&raw)?;
    if !hw["status"]
        .as_str()
        .unwrap_or("")
        .to_ascii_uppercase()
        .starts_with("IDLE")
    {
        return Err(format!("Colab must be IDLE before setup; got {}", hw["status"]).into());
    }
    state["colab_hardware"] = hw;
    state["stage"] = json!("dependency_install");
    save(&state_path, &state)?;
    let probe = out.join("runtime_probe.py");
    fs::write(
        &probe,
        "import json,os,platform,sys\nprint(json.dumps({'platform':platform.platform(),'python':sys.version,'machine':platform.machine(),'logical_cpus':os.cpu_count(),'memory_bytes':os.sysconf('SC_PAGE_SIZE')*os.sysconf('SC_PHYS_PAGES')}))\n",
    )?;
    let probe_output = colab(
        &[
            "exec".into(),
            "-s".into(),
            session.into(),
            "--timeout".into(),
            "120".into(),
            "-f".into(),
            wsl_path(&probe)?,
        ],
        true,
    )?;
    fs::write(out.join("hardware-probe-output.txt"), &probe_output)?;
    let runtime = probe_output
        .lines()
        .rev()
        .find_map(|l| {
            serde_json::from_str::<Value>(l.trim())
                .ok()
                .filter(|v| v.get("logical_cpus").is_some() && v.get("memory_bytes").is_some())
        })
        .ok_or("remote hardware probe returned invalid JSON")?;
    state["runtime_probe"] = runtime;
    state["stage"] = json!("install_dependencies");
    save(&state_path, &state)?;
    colab(
        &[
            "install".into(),
            "-s".into(),
            session.into(),
            "-r".into(),
            wsl_path(&ml.join("requirements-colab.txt"))?,
        ],
        false,
    )?;
    for name in [
        "evaluate_openrca2.py",
        "openrca2_features.py",
        "train_hybrid.py",
    ] {
        colab(
            &[
                "upload".into(),
                "-s".into(),
                session.into(),
                wsl_path(&ml.join("src").join(name))?,
                format!("/content/{name}"),
            ],
            false,
        )?;
    }
    let launcher = out.join("launch_evaluator.py");
    fs::write(
        &launcher,
        "import runpy\nrunpy.run_path('/content/evaluate_openrca2.py', run_name='__main__')\n",
    )?;
    let hardware_record = format!(
        "hardware={}; shape={}; variant={}; status={}",
        state["colab_hardware"]["hardware"],
        state["colab_hardware"]["shape"],
        state["colab_hardware"]["variant"],
        state["colab_hardware"]["status"]
    );
    let exec_script = format!(
        "PATH=\"$HOME/.local/bin:$HOME/google-cloud-sdk/bin:$PATH\"; export PATH; exec colab --auth=adc exec -s {} --timeout 0 --env {} --env {} --env PYTHONUNBUFFERED=1 -f {}",
        sh_quote(session),
        sh_quote(&format!("AIOPS_ML_OUTPUT_DIR={remote}")),
        sh_quote(&format!("AIOPS_ML_HARDWARE={hardware_record}")),
        sh_quote(&wsl_path(&launcher)?),
    );
    let log = fs::File::create(out.join("training.log"))?;
    let status = Command::new("wsl.exe")
        .args(["-d", "Ubuntu", "--", "bash", "-lc", &exec_script])
        .stdout(Stdio::from(log.try_clone()?))
        .stderr(Stdio::from(log))
        .status()?;
    state["stage"] = json!("download_results");
    state["evaluator_exit_code"] = json!(status.code());
    state["status"] = json!(if status.success() {
        "EXECUTION_FINISHED"
    } else {
        "EXECUTION_FAILED"
    });
    save(&state_path, &state)?;
    let downloaded = remote_artifacts(session, &remote, &out)?;
    let log_path = wsl_path(&out.join("colab-session.ipynb"))?;
    let log_args = [
        "log".into(),
        "-s".into(),
        session.into(),
        "-o".into(),
        log_path,
    ];
    if colab(&log_args, false).is_err() {
        fs::write(
            out.join("colab-log-export-error.txt"),
            "Colab log export failed; retry using dev-tools ml colab resume",
        )?;
    }
    state["downloaded"] = json!(downloaded);
    state["result"] = validate_result(root, &out, &state)?;
    state["status"] = json!(if status.success() {
        "COMPLETE"
    } else if out.join("manifest.json").is_file() {
        "EVALUATION_REPORTED_NONZERO"
    } else {
        "EXECUTION_FAILED_NO_MANIFEST"
    });
    state["stage"] = json!("complete");
    save(&state_path, &state)?;
    if !status.success() {
        return Err(format!("Colab evaluation failed; evidence: {}", out.display()).into());
    }
    println!("Colab run {id} finished; state: {}", state_path.display());
    Ok(())
}
fn chrono_fallback() -> String {
    use std::time::{SystemTime, UNIX_EPOCH};
    SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .unwrap_or_default()
        .as_secs()
        .to_string()
}
pub fn status(
    root: &Path,
    id: &str,
    resume: bool,
    no_log_export: bool,
) -> Result<(), Box<dyn std::error::Error>> {
    let dir = output_dir(root).join(id);
    validate_id(id)?;
    let mut state = load(&dir.join("state.json"))?;
    let session = state["session"]
        .as_str()
        .ok_or("saved state has no session")?;
    let raw = colab(&["status".into(), "-s".into(), session.into()], true)?;
    fs::write(dir.join("colab-status.txt"), &raw)?;
    let current = hardware(&raw)?;
    if resume {
        if current["status"]
            .as_str()
            .unwrap_or("")
            .to_ascii_uppercase()
            .starts_with("BUSY")
        {
            return Err(
                "Colab session is still busy; resume will not launch another evaluation".into(),
            );
        }
        let remote = state["remote_output_dir"]
            .as_str()
            .ok_or("saved state has no remote output directory")?;
        let downloaded = remote_artifacts(session, remote, &dir)?;
        if !no_log_export {
            let target = wsl_path(&dir.join("colab-session.ipynb"))?;
            let args = [
                "log".into(),
                "-s".into(),
                session.into(),
                "-o".into(),
                target,
            ];
            if colab(&args, false).is_err() {
                fs::write(
                    dir.join("colab-log-export-error.txt"),
                    "Colab log export failed",
                )?;
            }
        }
        state["downloaded"] = json!(downloaded);
        state["result"] = validate_result(root, &dir, &state)?;
        state["last_colab_hardware_status"] = current.clone();
        state["status"] = json!(if dir.join("manifest.json").is_file() {
            "RECOVERED"
        } else {
            "INTERRUPTED_NO_REMOTE_ARTIFACTS"
        });
        state["stage"] = json!("result_recovery");
        save(&dir.join("state.json"), &state)?;
    }
    println!(
        "{}",
        serde_json::to_string(&json!({"saved_state":state,"current_colab_status":current}))?
    );
    Ok(())
}
