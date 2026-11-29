#!/usr/bin/env python3
"""Update the README badge with the recent dev-to-main lead time."""

from __future__ import annotations

import json
import os
import re
import statistics
import sys
from datetime import datetime
from urllib.error import HTTPError, URLError
from urllib.parse import quote
from urllib.request import Request, urlopen


README_PATH = "README.md"
MARKER_PATTERN = re.compile(
    r"(<!-- LEAD_TIME_START -->).*?(<!-- LEAD_TIME_END -->)", re.DOTALL
)
PULL_REQUESTS_PER_PAGE = 100
SAMPLE_SIZE = 10


def parse_timestamp(value: str) -> datetime:
    """Parse a GitHub ISO-8601 timestamp as a timezone-aware datetime."""
    return datetime.fromisoformat(value.replace("Z", "+00:00"))


def github_get(url: str, token: str) -> object:
    """Fetch and decode one authenticated GitHub API response."""
    request = Request(
        url,
        headers={
            "Accept": "application/vnd.github+json",
            "Authorization": f"Bearer {token}",
            "X-GitHub-Api-Version": "2022-11-28",
        },
    )
    with urlopen(request, timeout=30) as response:
        return json.load(response)


def get_recent_dev_pull_requests(api_url: str, repository: str, token: str) -> list[dict]:
    """Return up to 10 most recently merged PRs from dev into main."""
    pull_requests: list[dict] = []
    page = 1

    while len(pull_requests) < SAMPLE_SIZE:
        url = (
            f"{api_url}/repos/{repository}/pulls?state=closed&base=main"
            f"&per_page={PULL_REQUESTS_PER_PAGE}&page={page}"
        )
        page_items = github_get(url, token)
        if not isinstance(page_items, list) or not page_items:
            break

        pull_requests.extend(
            pr
            for pr in page_items
            if pr.get("merged_at") and pr.get("head", {}).get("ref") == "dev"
        )
        if len(page_items) < PULL_REQUESTS_PER_PAGE:
            break
        page += 1

    pull_requests.sort(key=lambda pr: pr["merged_at"], reverse=True)
    return pull_requests[:SAMPLE_SIZE]


def get_pull_request_durations(
    api_url: str, repository: str, token: str, pr: dict
) -> list[tuple[str, float]]:
    """Return commit SHAs and lead times through the PR's merge into main."""
    commits: list[dict] = []
    page = 1
    while True:
        url = f"{api_url}/repos/{repository}/pulls/{pr['number']}/commits?per_page=100&page={page}"
        page_items = github_get(url, token)
        if not isinstance(page_items, list) or not page_items:
            break
        commits.extend(page_items)
        if len(page_items) < 100:
            break
        page += 1

    merged_at = parse_timestamp(pr["merged_at"])
    durations = [
        (
            commit["sha"],
            (merged_at - parse_timestamp(commit["commit"]["committer"]["date"])).total_seconds(),
        )
        for commit in commits
        if commit.get("sha") and commit.get("commit", {}).get("committer", {}).get("date")
    ]
    return [(sha, duration) for sha, duration in durations if duration >= 0]


def format_duration(seconds: float) -> str:
    """Format a duration as days, hours, and minutes."""
    total_minutes = int(seconds // 60)
    days, remainder = divmod(total_minutes, 24 * 60)
    hours, minutes = divmod(remainder, 60)
    parts = []
    if days:
        parts.append(f"{days}d")
    if hours or days:
        parts.append(f"{hours}h")
    parts.append(f"{minutes}m")
    return " ".join(parts)


def badge_markdown(durations: list[float]) -> str:
    """Build an accessible Shields.io badge from the median commit lead time."""
    if not durations:
        label, color = "no data", "lightgrey"
    else:
        median = statistics.median(durations)
        days = median / 86400
        if days < 1:
            color = "brightgreen"
        elif days < 3:
            color = "green"
        elif days < 7:
            color = "yellow"
        else:
            color = "orange"
        label = f"p50 {format_duration(median)}"

    badge_url = f"https://img.shields.io/badge/dev%20to%20main-{quote(label, safe='')}-{color}"
    return f"[![Dev-to-main lead time, median]({badge_url})](https://github.com/{os.environ['GITHUB_REPOSITORY']}/pulls?q=is%3Apr+is%3Amerged+base%3Amain+head%3Adev)"


def update_readme(markdown: str) -> bool:
    """Replace the README badge marker content; return whether it changed."""
    with open(README_PATH, encoding="utf-8", newline="") as readme:
        content = readme.read()

    if not MARKER_PATTERN.search(content):
        raise ValueError("README.md is missing the lead-time badge markers")

    updated = MARKER_PATTERN.sub(rf"\1\n\n{markdown}\n\n\2", content, count=1)
    if updated == content:
        return False

    with open(README_PATH, "w", encoding="utf-8", newline="") as readme:
        readme.write(updated)
    return True


def main() -> int:
    repository = os.environ.get("GITHUB_REPOSITORY")
    token = os.environ.get("GITHUB_TOKEN")
    api_url = os.environ.get("GITHUB_API_URL", "https://api.github.com")
    if not repository or not token:
        print("GITHUB_REPOSITORY and GITHUB_TOKEN are required", file=sys.stderr)
        return 1

    pull_requests = get_recent_dev_pull_requests(api_url, repository, token)
    # Process promotions chronologically so repeated commits count at first delivery only.
    seen_commits: set[str] = set()
    durations: list[float] = []
    for pr in reversed(pull_requests):
        for sha, duration in get_pull_request_durations(api_url, repository, token, pr):
            if sha not in seen_commits:
                seen_commits.add(sha)
                durations.append(duration)
    updated = update_readme(badge_markdown(durations))
    print(
        f"Updated README.md using {len(pull_requests)} merged dev pull request(s) "
        f"and {len(durations)} unique commit sample(s)."
    )
    print("README badge changed." if updated else "README badge is already current.")
    return 0


if __name__ == "__main__":
    try:
        raise SystemExit(main())
    except (HTTPError, URLError, KeyError, ValueError) as error:
        print(f"Could not update lead-time badge: {error}", file=sys.stderr)
        raise SystemExit(1)
