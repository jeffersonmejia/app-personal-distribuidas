use std::collections::BTreeSet;
use std::fs;
use std::io;
use std::path::{Component, Path, PathBuf};

pub fn context(
    root: &Path,
    requested_file: Option<&Path>,
    max_bytes: usize,
) -> Result<(), Box<dyn std::error::Error>> {
    if max_bytes == 0 {
        return Err("--max-bytes must be greater than zero".into());
    }
    let Some(requested_file) = requested_file else {
        print_map(root);
        return Ok(());
    };

    let file = normalize_repo_path(root, requested_file)?;
    let mut sections = Vec::new();
    add_file(&mut sections, root, &root.join(&file));
    add_file(&mut sections, root, &root.join("AGENTS.md"));

    if let Some(parent) = file.parent() {
        let mut included = BTreeSet::new();
        for name in ["README.md", "Cargo.toml", "package.json", "pom.xml"] {
            if let Some(candidate) = nearest_file(root, parent, name) {
                if included.insert(candidate.clone()) {
                    add_file(&mut sections, root, &candidate);
                }
            }
        }
    }

    let mut ancestors: Vec<PathBuf> = file
        .parent()
        .into_iter()
        .flat_map(Path::ancestors)
        .filter(|path| !path.as_os_str().is_empty())
        .map(Path::to_path_buf)
        .collect();
    ancestors.reverse();
    for directory in ancestors {
        let scoped_instructions = root.join(&directory).join("AGENTS.md");
        if scoped_instructions != root.join("AGENTS.md") {
            add_file(&mut sections, root, &scoped_instructions);
        }
    }
    let mut remaining = max_bytes;
    for (label, content) in sections {
        if remaining == 0 {
            break;
        }
        let header = format!("\n\n--- {} ---\n", label);
        let available = remaining.saturating_sub(header.len());
        if available == 0 {
            break;
        }
        let excerpt: String = content
            .char_indices()
            .take_while(|(index, character)| index + character.len_utf8() <= available)
            .map(|(_, character)| character)
            .collect();
        print!("{header}{excerpt}");
        remaining = remaining.saturating_sub(header.len() + excerpt.len());
    }
    if remaining == 0 {
        eprintln!("\n[context truncated at --max-bytes]");
    }
    Ok(())
}

pub fn status(root: &Path) -> Result<(), Box<dyn std::error::Error>> {
    for (label, args) in [
        ("Working tree", vec!["status", "--short", "--branch"]),
        ("Change summary", vec!["diff", "--stat", "HEAD"]),
    ] {
        let output = crate::util::command("git", args, root)?;
        if !output.status.success() {
            return Err(io::Error::other(
                String::from_utf8_lossy(&output.stderr).trim().to_owned(),
            )
            .into());
        }
        println!("{label}:");
        let text = String::from_utf8_lossy(&output.stdout);
        if text.trim().is_empty() {
            println!("  clean");
        } else {
            for line in text.lines() {
                println!("  {line}");
            }
        }
    }
    Ok(())
}

fn normalize_repo_path(root: &Path, path: &Path) -> io::Result<PathBuf> {
    let relative = if path.is_absolute() {
        path.strip_prefix(root).map_err(|_| {
            io::Error::new(
                io::ErrorKind::InvalidInput,
                "file must be inside the repository",
            )
        })?
    } else {
        path
    };
    if relative
        .components()
        .any(|part| matches!(part, Component::ParentDir))
    {
        return Err(io::Error::new(
            io::ErrorKind::InvalidInput,
            "file path cannot escape the repository",
        ));
    }
    let full = root.join(relative);
    if !full.is_file() {
        return Err(io::Error::new(
            io::ErrorKind::NotFound,
            format!("file does not exist: {}", relative.display()),
        ));
    }
    let canonical_root = root.canonicalize()?;
    let canonical_file = full.canonicalize()?;
    if !canonical_file.starts_with(canonical_root) {
        return Err(io::Error::new(
            io::ErrorKind::InvalidInput,
            "file must resolve inside the repository",
        ));
    }
    Ok(relative.to_path_buf())
}

fn nearest_file(root: &Path, start: &Path, name: &str) -> Option<PathBuf> {
    start
        .ancestors()
        .filter(|path| !path.as_os_str().is_empty())
        .map(|path| root.join(path).join(name))
        .find(|path| path.is_file())
}

fn add_file(sections: &mut Vec<(String, String)>, root: &Path, path: &Path) {
    let sensitive_name = path.file_name().is_some_and(|name| {
        let name = name.to_string_lossy();
        (name == ".env" || name.starts_with(".env.")) && name != ".env.example"
    });
    let sensitive_path = path.components().any(|part| {
        matches!(part, Component::Normal(name) if matches!(name.to_str(), Some(".secrets" | "runs" | "node_modules" | ".venv")))
    });
    if !path.is_file()
        || sensitive_name
        || sensitive_path
        || path.extension().is_some_and(|extension| extension == "pem")
    {
        return;
    }
    let Ok(canonical_root) = root.canonicalize() else {
        return;
    };
    let Ok(canonical_path) = path.canonicalize() else {
        return;
    };
    if !canonical_path.starts_with(canonical_root) {
        return;
    }
    if let Ok(content) = fs::read_to_string(path) {
        let label = path
            .strip_prefix(root)
            .unwrap_or(path)
            .display()
            .to_string();
        sections.push((label, content));
    }
}

fn print_map(root: &Path) {
    println!("# Repository map\n");
    for path in [
        "apps/healops/server",
        "apps/healops/client",
        "apps/healops/contracts",
        "apps/workloads/microservices/auth",
        "apps/workloads/microservices/products",
        "apps/workloads/microservices/orders",
        "apps/workloads/microservices/client",
        "apps/workloads/ml",
        "tools",
        "quality",
        "infrastructure",
    ] {
        if root.join(path).is_dir() {
            println!("- `{path}/`");
        }
    }
    println!(
        "\nUse `dev-tools repo context --file <path>` to print scoped instructions and nearby project files."
    );
}
