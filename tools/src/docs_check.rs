use std::fs;
use std::io;
use std::path::{Path, PathBuf};

pub fn run(root: &Path) -> Result<(), Box<dyn std::error::Error>> {
    let mut documents = Vec::new();
    collect_markdown(root, root, &mut documents)?;
    let mut broken = Vec::new();
    for document in &documents {
        let contents = fs::read_to_string(document)?;
        for target in link_targets(&contents) {
            if is_external(&target) {
                continue;
            }
            let path_part = target.split(['#', '?']).next().unwrap_or_default().trim();
            if path_part.is_empty() {
                continue;
            }
            let candidate = if path_part.starts_with('/') {
                root.join(path_part.trim_start_matches('/'))
            } else {
                document.parent().unwrap_or(root).join(path_part)
            };
            let valid = candidate
                .canonicalize()
                .ok()
                .is_some_and(|resolved| resolved.starts_with(root));
            if !valid {
                broken.push((document.clone(), target));
            }
        }
    }
    if broken.is_empty() {
        println!(
            "Checked {} Markdown files; relative links resolve.",
            documents.len()
        );
        return Ok(());
    }
    for (document, target) in &broken {
        println!(
            "broken link: {} -> {target}",
            document.strip_prefix(root).unwrap_or(document).display()
        );
    }
    Err(format!("{} broken local Markdown link(s)", broken.len()).into())
}

fn collect_markdown(root: &Path, directory: &Path, files: &mut Vec<PathBuf>) -> io::Result<()> {
    for entry in fs::read_dir(directory)? {
        let entry = entry?;
        let path = entry.path();
        let name = entry.file_name();
        let name = name.to_string_lossy();
        if path.is_dir()
            && matches!(
                name.as_ref(),
                ".git"
                    | ".secrets"
                    | ".venv"
                    | "target"
                    | "node_modules"
                    | "build"
                    | "dist"
                    | "runs"
            )
        {
            continue;
        }
        if path.is_dir() {
            collect_markdown(root, &path, files)?;
        } else if path.extension().is_some_and(|extension| extension == "md") {
            if path.canonicalize()?.starts_with(root) {
                files.push(path);
            }
        }
    }
    Ok(())
}

fn link_targets(markdown: &str) -> Vec<String> {
    let mut links = Vec::new();
    let mut remaining = markdown;
    while let Some(start) = remaining.find("](") {
        remaining = &remaining[start + 2..];
        let Some(end) = remaining.find(')') else {
            break;
        };
        let destination = remaining[..end]
            .trim()
            .trim_start_matches('<')
            .trim_end_matches('>')
            .split_whitespace()
            .next()
            .unwrap_or_default();
        if !destination.is_empty() {
            links.push(destination.to_owned());
        }
        remaining = &remaining[end + 1..];
    }
    links
}

fn is_external(target: &str) -> bool {
    let target = target.to_ascii_lowercase();
    target.starts_with("https://")
        || target.starts_with("http://")
        || target.starts_with("mailto:")
        || target.starts_with("tel:")
        || target.starts_with("data:")
}
