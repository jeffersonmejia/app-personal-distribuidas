use crate::util;
use std::path::Path;

pub fn commit(root: &Path) -> Result<(), Box<dyn std::error::Error>> {
    let status = util::checked_output(
        util::command("git", ["status", "--short", "--branch"], root)?,
        "git status",
    )?;
    println!("{status}");
    let branch = util::checked_output(
        util::command("git", ["branch", "--show-current"], root)?,
        "current branch",
    )?;
    if branch != "dev" {
        return Err(
            format!("commit workflow requires branch 'dev'; current branch is '{branch}'").into(),
        );
    }
    let cached = util::checked_output(
        util::command("git", ["diff", "--cached", "--stat"], root)?,
        "staged diff",
    )?;
    if cached.is_empty() {
        return Err("nothing is staged; stage only the intended files first".into());
    }
    println!("\nStaged changes:\n{cached}");
    let unstaged = util::checked_output(
        util::command("git", ["diff", "--stat"], root)?,
        "working diff",
    )?;
    if !unstaged.is_empty() {
        println!("\nUnstaged changes (excluded):\n{unstaged}");
    }
    println!("Every project commit is pushed to origin/dev.");
    let message = util::prompt("Conventional Commit message: ")?;
    if message.is_empty() {
        return Err("commit message cannot be empty".into());
    }
    let lint = root.join("node_modules/.bin/commitlint.cmd");
    if lint.is_file() {
        #[cfg(windows)]
        let package_manager = "pnpm.cmd";
        #[cfg(not(windows))]
        let package_manager = "pnpm";
        let mut child = std::process::Command::new(package_manager)
            .args(["exec", "commitlint"])
            .current_dir(root)
            .stdin(std::process::Stdio::piped())
            .spawn()?;
        use std::io::Write;
        child
            .stdin
            .take()
            .unwrap()
            .write_all(format!("{message}\n").as_bytes())?;
        if !child.wait()?.success() {
            return Err("Commitlint rejected the message".into());
        }
    } else {
        let conventional = message
            .split_once(':')
            .is_some_and(|(kind, rest)| !kind.trim().is_empty() && !rest.trim().is_empty());
        if !conventional {
            return Err(
                "message must follow Conventional Commits (for example: docs: update guide)".into(),
            );
        }
    }
    if util::prompt("Create commit with staged files? [y/N] ")?.to_ascii_lowercase() != "y" {
        println!("cancelled");
        return Ok(());
    }
    let temp = std::env::temp_dir().join(format!("dev-tools-commit-{}.txt", std::process::id()));
    std::fs::write(&temp, message)?;
    let result = util::run(
        "git",
        ["commit", "--file", temp.to_str().unwrap_or_default()],
        root,
    );
    let _ = std::fs::remove_file(temp);
    result?;
    sync(root)?;
    println!("commit created and pushed to origin/dev");
    Ok(())
}

pub fn sync(root: &Path) -> Result<(), Box<dyn std::error::Error>> {
    let branch = util::checked_output(
        util::command("git", ["branch", "--show-current"], root)?,
        "current branch",
    )?;
    if branch != "dev" {
        return Err(format!("sync workflow requires branch 'dev'; current branch is '{branch}'").into());
    }

    let status = util::checked_output(
        util::command("git", ["status", "--porcelain"], root)?,
        "working tree status",
    )?;
    if !status.is_empty() {
        return Err("sync requires a clean working tree; commit or stash local changes first".into());
    }

    util::run(
        "git",
        ["fetch", "origin", "+refs/heads/dev:refs/remotes/origin/dev"],
        root,
    )?;
    util::run("git", ["rebase", "origin/dev"], root)?;
    util::run("git", ["push", "origin", "dev"], root)?;
    println!("dev synchronized and pushed to origin/dev");
    Ok(())
}
