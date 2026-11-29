#!/usr/bin/env python3
"""Update the README badge with the recent staging-to-main lead time."""

from __future__ import annotations

import json
import math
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


def get_recent_staging_pull_requests(api_url: str, repository: str, token: str) -> list[dict]:
    """Return up to 10 most recently merged PRs from staging into main."""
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
            if pr.get("merged_at") and pr.get("head", {}).get("ref") == "staging"
        )
        if len(page_items) < PULL_REQUESTS_PER_PAGE:
            break
        page += 1

    pull_requests.sort(key=lambda pr: pr["merged_at"], reverse=True)
    return pull_requests[:SAMPLE_SIZE]


def get_promotion_duration(pr: dict) -> float | None:
    """Measure how long the staging-to-main pull request stayed open."""
    created_at = pr.get("created_at")
    merged_at = pr.get("merged_at")
    if not created_at or not merged_at:
        return None

    duration = (parse_timestamp(merged_at) - parse_timestamp(created_at)).total_seconds()
    return duration if duration >= 0 else None


def format_duration(seconds: float) -> str:
    """Format a duration as days, hours, and minutes."""
    total_minutes = int(seconds / 60 + 0.5)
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
    """Build Shields.io badges for the median and 90th-percentile duration."""
    if not durations:
        metrics = [("p50", None), ("p90", None)]
    else:
        ordered = sorted(durations)
        p90 = ordered[math.ceil(0.9 * len(ordered)) - 1]
        metrics = [("p50", statistics.median(ordered)), ("p90", p90)]

    pull_requests_url = (
        f"https://github.com/{os.environ['GITHUB_REPOSITORY']}"
        "/pulls?q=is%3Apr+is%3Amerged+base%3Amain+head%3Astaging"
    )
    badges = []
    for percentile, duration in metrics:
        label = (
            f"{percentile} {format_duration(duration)}"
            if duration is not None
            else f"{percentile} no data"
        )
        if duration is None:
            color = "lightgrey"
        elif duration < 86400:
            color = "brightgreen"
        elif duration < 3 * 86400:
            color = "green"
        elif duration < 7 * 86400:
            color = "yellow"
        else:
            color = "orange"
        badge_url = f"https://img.shields.io/badge/staging%20to%20main-{quote(label, safe='')}-{color}"
        badges.append(
            f"[![Staging-to-main promotion time {percentile}]({badge_url})]"
            f"({pull_requests_url})"
        )
    return " ".join(badges)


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

    pull_requests = get_recent_staging_pull_requests(api_url, repository, token)
    durations = [
        duration
        for pr in pull_requests
        if (duration := get_promotion_duration(pr)) is not None
    ]
    updated = update_readme(badge_markdown(durations))
    print(f"Updated README.md using {len(durations)} merged staging-to-main promotion(s).")
    print("README badge changed." if updated else "README badge is already current.")
    return 0


if __name__ == "__main__":
    try:
        raise SystemExit(main())
    except (HTTPError, URLError, KeyError, ValueError) as error:
        print(f"Could not update lead-time badge: {error}", file=sys.stderr)
        raise SystemExit(1)
