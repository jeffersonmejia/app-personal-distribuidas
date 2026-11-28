#!/usr/bin/env python3
"""Create one semantic Git commit after reviewing the staged change summary."""

from __future__ import annotations

import hashlib
import os
import re
import shutil
import subprocess
import sys
import tempfile
from pathlib import Path


REPOSITORY_ROOT = Path(__file__).resolve().parents[2]
COMMITLINT_VERSION = "21.3.0"
TYPES = (
    "build",
    "chore",
    "ci",
    "docs",
    "feat",
    "fix",
    "perf",
    "refactor",
    "revert",
    "security",
    "style",
    "test",
)

COLOR = {
    "reset": "\033[0m",
    "cyan": "\033[36m",
    "green": "\033[32m",
    "yellow": "\033[33m",
    "muted": "\033[90m",
    "bold": "\033[1m",
}


def paint(value: str, *styles: str) -> str:
    if not sys.stdout.isatty():
        return value
    return "".join(COLOR[style] for style in styles) + value + COLOR["reset"]


class CommitToolError(RuntimeError):
    pass


def run(command: list[str], *, capture: bool = False) -> subprocess.CompletedProcess[str]:
    try:
        return subprocess.run(
            command,
            cwd=REPOSITORY_ROOT,
            check=False,
            text=True,
            encoding="utf-8",
            errors="replace",
            stdout=subprocess.PIPE if capture else None,
            stderr=subprocess.PIPE if capture else None,
        )
    except OSError as error:
        raise CommitToolError(f"Could not run {command[0]}: {error}") from error


def npm_command(*arguments: str) -> list[str]:
    node = shutil.which("node")
    npm = shutil.which("npm")
    if not node or not npm:
        raise CommitToolError("Node.js/npm is required to run the root commitlint configuration.")

    npm_path = Path(npm)
    candidates = [
        npm_path.parent / "node_modules" / "npm" / "bin" / "npm-cli.js",
        npm_path.resolve(),
    ]
    npm_cli = next((path for path in candidates if path.is_file() and path.suffix.lower() == ".js"), None)
    if not npm_cli:
        raise CommitToolError("Could not locate npm's JavaScript CLI next to the Node.js installation.")
    return [node, str(npm_cli), *arguments]


def git(*arguments: str, capture: bool = False) -> subprocess.CompletedProcess[str]:
    result = run(["git", *arguments], capture=capture)
    if result.returncode != 0:
        detail = (result.stderr or result.stdout or "").strip()
        raise CommitToolError(detail or f"git {' '.join(arguments)} failed")
    return result


def staged_diff() -> bytes:
    result = subprocess.run(
        ["git", "diff", "--cached", "--binary"],
        cwd=REPOSITORY_ROOT,
        check=False,
        stdout=subprocess.PIPE,
        stderr=subprocess.PIPE,
    )
    if result.returncode != 0:
        detail = result.stderr.decode("utf-8", errors="replace").strip()
        raise CommitToolError(detail or "Could not inspect the staged diff")
    return result.stdout


def show_manual_summary() -> bytes:
    staged = git("diff", "--cached", "--stat", capture=True)
    unstaged = git("diff", "--stat", capture=True)
    names = git("diff", "--cached", "--name-status", capture=True)

    print(paint("\nPrepared changes", "bold", "cyan"))
    print(paint("Staged", "green"))
    print(names.stdout.rstrip() or paint("(none)", "muted"))
    print(paint("\nStaged summary", "green"))
    print(staged.stdout.rstrip() or paint("(no staged changes)", "muted"))
    print(paint("\nUnstaged summary (not included in this commit)", "yellow"))
    print(unstaged.stdout.rstrip() or paint("(none)", "muted"))

    diff = staged_diff()
    if not diff:
        raise CommitToolError(
            "There are no staged changes. Stage only the files for this commit, then run this tool again."
        )
    return diff


def show_agent_context() -> bytes:
    status = git("status", capture=True).stdout
    unstaged_diff = git("diff", capture=True).stdout
    staged_diff_text = git("diff", "--cached", capture=True).stdout
    combined_diff = staged_diff()
    if not combined_diff:
        raise CommitToolError("There are no staged changes. Stage the files for this commit, then run this tool again.")

    print(paint("\nFull context for agent analysis", "bold", "cyan"))
    print(paint("===== git status =====", "bold", "green"))
    print(status.rstrip() or "(clean)")
    print(paint("\n===== git diff (working tree) =====", "bold", "yellow"))
    print(unstaged_diff.rstrip() or paint("(no unstaged tracked changes)", "muted"))
    print(paint("\n===== git diff --cached (staged) =====", "bold", "green"))
    print(staged_diff_text.rstrip() or paint("(no staged changes)", "muted"))
    return combined_diff


def choose_mode() -> str:
    print(paint("\n+------------------------------+", "cyan"))
    print(paint("|       Semantic Git Commit    |", "bold", "cyan"))
    print(paint("+------------------------------+", "cyan"))
    print(f"  {paint('1', 'bold', 'green')}  Manual")
    print(f"  {paint('2', 'bold', 'yellow')}  Agent (show full status and diffs)")
    choice = input(paint("\nSelect mode [1/2]: ", "bold")).strip()
    if choice not in {"1", "2"}:
        raise CommitToolError("Choose 1 (Manual) or 2 (Agent).")
    return choice


def read_body() -> str:
    print("Optional commit body; finish with an empty line:")
    lines: list[str] = []
    while True:
        line = input()
        if not line:
            break
        lines.append(line)
    return "\n".join(lines).strip()


def manual_message() -> str:
    print("Allowed types: " + ", ".join(TYPES))
    commit_type = input("Type: ").strip().lower()
    if commit_type not in TYPES:
        raise CommitToolError(f"Unsupported type: {commit_type or '(empty)'}")

    scope = input("Scope (optional): ").strip()
    if scope and not re.fullmatch(r"[a-z0-9][a-z0-9._/-]*", scope):
        raise CommitToolError("Scope must use lowercase letters, digits, dots, underscores, slashes, or hyphens.")

    breaking = input("Breaking change? [y/N]: ").strip().lower() in {"y", "yes", "s", "si", "sí"}
    subject = input("Subject: ").strip()
    if not subject:
        raise CommitToolError("Subject cannot be empty.")
    breaking_note = input("Breaking change description: ").strip() if breaking else ""
    if breaking and not breaking_note:
        raise CommitToolError("A breaking change needs a short description.")

    scope_part = f"({scope})" if scope else ""
    breaking_part = "!" if breaking else ""
    header = f"{commit_type}{scope_part}{breaking_part}: {subject}"
    body = read_body()
    if breaking_note:
        body = f"{body}\n\nBREAKING CHANGE: {breaking_note}" if body else f"BREAKING CHANGE: {breaking_note}"
    return f"{header}\n\n{body}\n" if body else f"{header}\n"


def agent_message() -> str:
    print(
        "Analyze the full status and both diffs above. Identify the logical change, then write a concise Conventional Commit header.\n"
        "Accepted form: type(scope): subject; scope is optional."
    )
    header = input("Agent-proposed header: ").strip()
    if not header:
        raise CommitToolError("The agent-proposed header cannot be empty.")
    body = read_body()
    return f"{header}\n\n{body}\n" if body else f"{header}\n"


def ensure_commitlint() -> None:
    executable = "commitlint.cmd" if os.name == "nt" else "commitlint"
    local_cli = REPOSITORY_ROOT / "node_modules" / ".bin" / executable
    if local_cli.is_file():
        return

    print(f"Installing root commitlint dependencies (@commitlint {COMMITLINT_VERSION})...")
    npm_result = run(npm_command("ci", "--ignore-scripts", "--no-audit", "--no-fund"))
    if npm_result.returncode != 0 or not local_cli.is_file():
        raise CommitToolError("Could not install the root commitlint dependencies with npm ci.")


def lint_message(message: str) -> Path:
    ensure_commitlint()

    with tempfile.NamedTemporaryFile(
        mode="w",
        encoding="utf-8",
        newline="\n",
        prefix="semantic-commit-",
        suffix=".txt",
        delete=False,
    ) as message_file:
        message_file.write(message)
        message_path = Path(message_file.name)

    try:
        result = run(npm_command("exec", "--", "commitlint", "--edit", str(message_path)))
    except CommitToolError:
        message_path.unlink(missing_ok=True)
        raise
    if result.returncode != 0:
        message_path.unlink(missing_ok=True)
        raise CommitToolError("Commitlint rejected the message; revise it and run the command again.")
    return message_path


def main() -> int:
    for stream in (sys.stdout, sys.stderr):
        reconfigure = getattr(stream, "reconfigure", None)
        if reconfigure:
            reconfigure(encoding="utf-8", errors="replace")

    if len(sys.argv) != 1:
        print("This tool has no command-line parameters. Run: python scripts/git/commit.py", file=sys.stderr)
        return 2

    try:
        root = git("rev-parse", "--show-toplevel", capture=True).stdout.strip()
        if Path(root).resolve() != REPOSITORY_ROOT:
            raise CommitToolError("Run this tool from its own repository.")

        choice = choose_mode()
        original_diff = show_manual_summary() if choice == "1" else show_agent_context()
        if choice == "1":
            message = manual_message()
        elif choice == "2":
            message = agent_message()
        else:
            raise CommitToolError("Choose 1 (Manual) or 2 (Agent).")

        message_path = lint_message(message)
        try:
            print("\nCommitlint accepted this message:")
            print(message.rstrip())
            if input("Create this commit? [y/N]: ").strip().lower() not in {"y", "yes", "s", "si", "sí"}:
                print("Commit cancelled; staged changes were left untouched.")
                return 0

            if hashlib.sha256(staged_diff()).digest() != hashlib.sha256(original_diff).digest():
                raise CommitToolError("The staged diff changed while preparing the commit. Review it and run again.")
            result = run(["git", "commit", "--file", str(message_path)])
            return result.returncode
        finally:
            message_path.unlink(missing_ok=True)
    except (CommitToolError, EOFError, KeyboardInterrupt) as error:
        if isinstance(error, KeyboardInterrupt):
            print("\nCommit cancelled.", file=sys.stderr)
            return 130
        if isinstance(error, EOFError):
            print("\nCommit cancelled.", file=sys.stderr)
            return 130
        print(f"Error: {error}", file=sys.stderr)
        return 1


if __name__ == "__main__":
    raise SystemExit(main())
