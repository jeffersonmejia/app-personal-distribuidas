use std::ffi::OsStr;
use std::io::{self, Write};
use std::path::{Path, PathBuf};
use std::process::{Command, Output, Stdio};

fn is_repository_root(path: &Path) -> bool {
    path.join(".git").exists()
        && (path.join("compose.yaml").is_file() || path.join("README.md").is_file())
}

pub fn repository_root(explicit: Option<PathBuf>) -> io::Result<PathBuf> {
    if let Some(path) = explicit {
        let path = path.canonicalize()?;
        if !is_repository_root(&path) {
            return Err(io::Error::new(
                io::ErrorKind::InvalidInput,
                "--repo must point to this repository root",
            ));
        }
        return Ok(path);
    }
    let cwd = std::env::current_dir()?;
    for path in cwd.ancestors() {
        if is_repository_root(path) {
            return Ok(path.to_path_buf());
        }
    }
    Err(io::Error::new(
        io::ErrorKind::NotFound,
        "repository root not found; run from the repository or pass --repo",
    ))
}

pub fn command<I, S>(program: &str, args: I, cwd: &Path) -> io::Result<Output>
where
    I: IntoIterator<Item = S>,
    S: AsRef<OsStr>,
{
    Command::new(program).args(args).current_dir(cwd).output()
}

pub fn run<I, S>(program: &str, args: I, cwd: &Path) -> io::Result<()>
where
    I: IntoIterator<Item = S>,
    S: AsRef<OsStr>,
{
    let status = Command::new(program).args(args).current_dir(cwd).status()?;
    if status.success() {
        Ok(())
    } else {
        Err(io::Error::other(format!("{program} exited with {status}")))
    }
}

pub fn checked_output(output: Output, label: &str) -> io::Result<String> {
    if !output.status.success() {
        return Err(io::Error::other(format!(
            "{label} failed: {}",
            String::from_utf8_lossy(&output.stderr).trim()
        )));
    }
    Ok(String::from_utf8_lossy(&output.stdout).trim().to_owned())
}

pub fn env_file(path: &Path) -> io::Result<Vec<(String, String)>> {
    let text = std::fs::read_to_string(path)?;
    let mut values = Vec::new();
    for line in text.lines() {
        let line = line.trim();
        if line.is_empty() || line.starts_with('#') {
            continue;
        }
        if let Some((key, value)) = line.split_once('=') {
            values.push((
                key.trim().to_owned(),
                value.trim().trim_matches('"').to_owned(),
            ));
        }
    }
    Ok(values)
}

pub fn load_env(path: &Path, overwrite: bool) -> io::Result<()> {
    for (key, value) in env_file(path)? {
        if overwrite || std::env::var_os(&key).is_none() {
            unsafe_set_var(&key, &value);
        }
    }
    Ok(())
}

#[allow(unsafe_code)]
fn unsafe_set_var(key: &str, value: &str) {
    // This synchronous CLI sets process variables before starting child processes.
    unsafe {
        std::env::set_var(key, value);
    }
}

pub fn require_files(root: &Path, names: &[&str]) -> io::Result<()> {
    for name in names {
        if !root.join(".secrets").join(name).is_file() {
            return Err(io::Error::new(
                io::ErrorKind::NotFound,
                format!("missing local secret '{name}'; run `dev-tools bootstrap init`"),
            ));
        }
    }
    Ok(())
}

pub fn prompt(text: &str) -> io::Result<String> {
    print!("{text}");
    io::stdout().flush()?;
    let mut value = String::new();
    io::stdin().read_line(&mut value)?;
    Ok(value.trim_start_matches('\u{feff}').trim().to_owned())
}

pub fn spawn_detached(program: &str, args: &[String], cwd: &Path) -> io::Result<()> {
    let mut command = Command::new(program);
    command
        .args(args)
        .current_dir(cwd)
        .stdin(Stdio::null())
        .stdout(Stdio::null())
        .stderr(Stdio::null());
    #[cfg(windows)]
    {
        use std::os::windows::process::CommandExt;
        command.creation_flags(0x08000000);
    }
    command.spawn()?;
    Ok(())
}

pub fn http_status(url: &str) -> io::Result<u16> {
    let without_scheme = url.strip_prefix("http://").ok_or_else(|| {
        io::Error::new(
            io::ErrorKind::InvalidInput,
            "only http:// readiness URLs are supported",
        )
    })?;
    let (host_port, path) = match without_scheme.split_once('/') {
        Some((host, path)) => (host, format!("/{path}")),
        None => (without_scheme, "/".to_owned()),
    };
    let (host, port) = host_port
        .rsplit_once(':')
        .ok_or_else(|| io::Error::new(io::ErrorKind::InvalidInput, "readiness URL has no port"))?;
    let mut stream =
        std::net::TcpStream::connect((host, port.parse::<u16>().map_err(io::Error::other)?))?;
    stream.set_read_timeout(Some(std::time::Duration::from_secs(2)))?;
    write!(
        stream,
        "GET {path} HTTP/1.1\r\nHost: {host_port}\r\nConnection: close\r\n\r\n"
    )?;
    let mut line = String::new();
    use std::io::BufRead;
    std::io::BufReader::new(stream).read_line(&mut line)?;
    let status = line
        .split_whitespace()
        .nth(1)
        .ok_or_else(|| io::Error::other("invalid HTTP response"))?;
    status.parse().map_err(io::Error::other)
}

pub fn is_ready(url: &str) -> bool {
    http_status(url).is_ok_and(|status| (200..400).contains(&status))
}
