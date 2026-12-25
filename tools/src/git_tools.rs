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
    let is_feature = branch
        .strip_prefix("feature/")
        .is_some_and(|name| !name.is_empty());
    if branch != "dev" && !is_feature {
        return Err(format!(
            "commit workflow requires 'dev' or 'feature/<name>'; current branch is '{branch}'"
        )
        .into());
    }
    let merge_in_progress = util::command("git", ["rev-parse", "--verify", "MERGE_HEAD"], root)?
        .status
        .success();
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
    println!("Every project commit is pushed to origin/{branch}.");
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
    if branch == "dev" {
        if merge_in_progress {
            util::run("git", ["push", "origin", "dev"], root)?;
        } else {
            sync(root)?;
        }
    } else {
        util::run("git", ["push", "--set-upstream", "origin", &branch], root)?;
    }
    println!("commit created and pushed to origin/{branch}");
    Ok(())
}

pub fn sync(root: &Path) -> Result<(), Box<dyn std::error::Error>> {
    let branch = util::checked_output(
        util::command("git", ["branch", "--show-current"], root)?,
        "current branch",
    )?;
    if branch != "dev" {
        return Err(
            format!("sync workflow requires branch 'dev'; current branch is '{branch}'").into(),
        );
    }

    let status = util::checked_output(
        util::command("git", ["status", "--porcelain"], root)?,
        "working tree status",
    )?;
    if !status.is_empty() {
        return Err(
            "sync requires a clean working tree; commit or stash local changes first".into(),
        );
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

pub fn commit_metrics(root: &Path, message: &str) -> Result<(), Box<dyn std::error::Error>> {
    let branch = util::checked_output(
        util::command("git", ["branch", "--show-current"], root)?,
        "current branch",
    )?;
    if branch != "dev" {
        return Err(
            format!("metrics commit requires branch 'dev'; current branch is '{branch}'").into(),
        );
    }
    let conventional = message
        .split_once(':')
        .is_some_and(|(kind, rest)| !kind.trim().is_empty() && !rest.trim().is_empty());
    if !conventional {
        return Err("message must follow Conventional Commits".into());
    }

    let staged = util::checked_output(
        util::command("git", ["diff", "--cached", "--name-only"], root)?,
        "staged file list",
    )?;
    if !staged.is_empty() {
        return Err("metrics commit requires an empty index".into());
    }
    let status_output = util::command(
        "git",
        ["status", "--porcelain", "--untracked-files=all"],
        root,
    )?;
    if !status_output.status.success() {
        return Err(format!(
            "working tree status failed: {}",
            String::from_utf8_lossy(&status_output.stderr).trim()
        )
        .into());
    }
    let status = String::from_utf8_lossy(&status_output.stdout);
    let status_lines: Vec<&str> = status.lines().filter(|line| !line.is_empty()).collect();
    if status_lines
        .iter()
        .any(|line| line.get(3..) != Some("README.md"))
    {
        return Err("metrics commit only accepts changes to README.md".into());
    }
    if status_lines.is_empty() {
        return Err("README.md has no metrics update to commit".into());
    }

    util::run("git", ["add", "--", "README.md"], root)?;
    let staged = util::checked_output(
        util::command("git", ["diff", "--cached", "--name-only"], root)?,
        "staged file list",
    )?;
    if staged != "README.md" {
        return Err("metrics commit must stage only README.md".into());
    }
    util::run("git", ["config", "user.name", "github-actions[bot]"], root)?;
    util::run(
        "git",
        [
            "config",
            "user.email",
            "41898282+github-actions[bot]@users.noreply.github.com",
        ],
        root,
    )?;
    util::run("git", ["commit", "--message", message], root)?;
    util::run("git", ["push", "origin", "dev"], root)?;
    println!("README metrics committed and pushed to origin/dev");
    Ok(())
}
