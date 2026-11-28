#!/usr/bin/env python3
"""Add/remove fixed loopback forwards through the local RootlessKit Unix API."""

from __future__ import annotations

import argparse
import fcntl
import http.client
import json
import os
import socket
import stat
import subprocess
import sys
import tempfile
from pathlib import Path
from typing import Any

PORTS = (18081, 18082, 18083)
LIMIT = 64 * 1024


class ForwardError(RuntimeError):
    pass


class UnixHTTPConnection(http.client.HTTPConnection):
    def __init__(self, socket_path: Path) -> None:
        super().__init__("rootlesskit", timeout=3)
        self.socket_path = socket_path

    def connect(self) -> None:
        metadata = self.socket_path.stat()
        if not stat.S_ISSOCK(metadata.st_mode) or metadata.st_uid != os.getuid():
            raise ForwardError("RootlessKit API socket owner or type is unexpected")
        self.sock = socket.socket(socket.AF_UNIX, socket.SOCK_STREAM)
        self.sock.settimeout(3)
        self.sock.connect(str(self.socket_path))


def api(method: str, path: str, payload: dict[str, Any] | None = None) -> tuple[int, Any]:
    sock = Path(f"/run/user/{os.getuid()}/dockerd-rootless/api.sock")
    connection = UnixHTTPConnection(sock)
    try:
        body = None if payload is None else json.dumps(payload, separators=(",", ":"))
        connection.request(method, path, body=body, headers={"Content-Type": "application/json"})
        response = connection.getresponse()
        raw = response.read(LIMIT + 1)
        if len(raw) > LIMIT:
            raise ForwardError("RootlessKit API response exceeded its size limit")
        if not raw:
            decoded = None
        else:
            try:
                decoded = json.loads(raw)
            except (UnicodeDecodeError, json.JSONDecodeError) as error:
                raise ForwardError("RootlessKit API returned invalid JSON") from error
        return response.status, decoded
    except (OSError, http.client.HTTPException) as error:
        raise ForwardError("RootlessKit Unix API request failed") from error
    finally:
        connection.close()


def spec(port: int) -> dict[str, Any]:
    return {
        "proto": "tcp",
        "parentIP": "127.0.0.1",
        "parentPort": port,
        "childIP": "127.0.0.1",
        "childPort": port,
    }


def mappings() -> list[dict[str, Any]]:
    status, result = api("GET", "/v1/ports")
    if status != 200 or (result is not None and not isinstance(result, list)):
        raise ForwardError(f"RootlessKit port listing returned HTTP {status} or invalid JSON")
    return result or []


def port_diagnostic(port: int) -> str:
    try:
        result = subprocess.run(
            ["ss", "-lntp"], capture_output=True, text=True, timeout=2, check=False
        )
    except (OSError, subprocess.TimeoutExpired):
        return "listener diagnostic unavailable"
    if result.returncode != 0:
        return "listener diagnostic unavailable"
    matching = [line for line in result.stdout.splitlines() if f":{port} " in line or line.endswith(f":{port}")]
    return ("; ".join(matching)[:300] if matching else "no listener reported")


def verify_driver() -> None:
    status, info = api("GET", "/v1/info")
    if status != 200 or not isinstance(info, dict):
        raise ForwardError(f"RootlessKit info returned HTTP {status}")
    network = info.get("networkDriver") or {}
    driver = info.get("portDriver") or {}
    if network.get("driver") != "gvisor-tap-vsock" or driver.get("driver") != "builtin":
        raise ForwardError("expected gvisor-tap-vsock with the builtin port driver")
    if driver.get("disallowLoopbackChildIP") is True:
        raise ForwardError("RootlessKit does not allow loopback child targets")


def state_path(repo_root: Path, raw_path: str) -> Path:
    root = (repo_root / "apps" / "workloads" / "model" / "runs" / "temp").resolve()
    root.mkdir(parents=True, exist_ok=True)
    path = Path(raw_path).resolve()
    try:
        path.relative_to(root)
    except ValueError as error:
        raise ForwardError("state path must stay under apps/workloads/model/runs/temp") from error
    if path == root or path.suffix.lower() != ".json":
        raise ForwardError("state path must be a JSON file under apps/workloads/model/runs/temp")
    path.parent.mkdir(parents=True, exist_ok=True)
    return path


def read_manifest(path: Path) -> dict[str, Any] | None:
    try:
        data = json.loads(path.read_text(encoding="utf-8"))
    except FileNotFoundError:
        return None
    except (OSError, json.JSONDecodeError) as error:
        raise ForwardError("mapping ownership manifest cannot be read") from error
    if not isinstance(data, dict) or data.get("version") != 1 or not isinstance(data.get("ports"), dict):
        raise ForwardError("mapping ownership manifest is invalid")
    return data


def write_manifest(path: Path, data: dict[str, Any]) -> None:
    temp_name: str | None = None
    try:
        with tempfile.NamedTemporaryFile(mode="w", encoding="utf-8", dir=path.parent, delete=False) as file:
            temp_name = file.name
            json.dump(data, file, sort_keys=True)
            file.write("\n")
            file.flush()
            os.fsync(file.fileno())
        os.chmod(temp_name, 0o600)
        os.replace(temp_name, path)
    except OSError as error:
        if temp_name:
            Path(temp_name).unlink(missing_ok=True)
        raise ForwardError("mapping ownership manifest could not be written") from error


def lock(repo_root: Path) -> int:
    root = (repo_root / "apps" / "workloads" / "model" / "runs" / "temp").resolve()
    root.mkdir(parents=True, exist_ok=True)
    fd = os.open(root / ".rootlesskit-loopback-ports.lock", os.O_CREAT | os.O_RDWR, 0o600)
    os.fchmod(fd, 0o600)
    fcntl.flock(fd, fcntl.LOCK_EX)
    return fd


def item_id(item: dict[str, Any], port: int) -> int | None:
    value = item.get("id")
    return value if item.get("spec") == spec(port) and isinstance(value, int) and value > 0 else None


def ensure(path: Path, suffix: str, repo_root: Path) -> None:
    fd = lock(repo_root)
    created: list[int] = []
    try:
        verify_driver()
        manifest = read_manifest(path)
        if manifest is not None and manifest.get("containerSuffix") != suffix:
            raise ForwardError("manifest belongs to a different deployment suffix")
        active = mappings()
        recorded = {} if manifest is None else manifest["ports"]
        identifiers: dict[str, int] = {}

        for port in PORTS:
            occupying = [entry for entry in active if (entry.get("spec") or {}).get("parentPort") == port]
            if len(occupying) > 1:
                raise ForwardError(f"multiple mappings occupy parent loopback port {port}")
            if not occupying:
                continue
            identifier = item_id(occupying[0], port)
            if identifier is None:
                raise ForwardError(f"parent loopback port {port} has a conflicting mapping")
            if recorded.get(str(port)) != identifier:
                raise ForwardError(f"parent loopback port {port} has a mapping with unknown owner")
            identifiers[str(port)] = identifier

        for port in PORTS:
            key = str(port)
            if key in identifiers:
                continue
            before_ids = {entry.get("id") for entry in mappings()}
            try:
                status, result = api("POST", "/v1/ports", spec(port))
                identifier = item_id(result, port) if isinstance(result, dict) else None
                if status != 201 or identifier is None:
                    detail = json.dumps(result, ensure_ascii=True, separators=(",", ":"))[:500]
                    raise ForwardError(
                        f"RootlessKit did not confirm mapping for port {port} (HTTP {status}); "
                        f"response={detail}; listener={port_diagnostic(port)}"
                    )
            except ForwardError:
                # If the API accepted the POST but its response was lost or malformed,
                # remove only matching IDs that appeared after the pre-call snapshot.
                after = mappings()
                for entry in after:
                    new_id = item_id(entry, port)
                    if new_id is not None and new_id not in before_ids:
                        api("DELETE", f"/v1/ports/{new_id}")
                raise
            created.append(identifier)
            identifiers[key] = identifier

        write_manifest(path, {"version": 1, "containerSuffix": suffix, "ports": identifiers})
    except Exception:
        for identifier in reversed(created):
            api("DELETE", f"/v1/ports/{identifier}")
        raise
    finally:
        os.close(fd)


def remove(path: Path, suffix: str, repo_root: Path) -> None:
    fd = lock(repo_root)
    try:
        manifest = read_manifest(path)
        if manifest is None:
            return
        if manifest.get("containerSuffix") != suffix:
            raise ForwardError("refusing to remove mappings owned by a different deployment suffix")
        active = {entry.get("id"): entry for entry in mappings()}
        for port in PORTS:
            identifier = manifest["ports"].get(str(port))
            if not isinstance(identifier, int) or identifier <= 0:
                raise ForwardError("manifest contains an invalid RootlessKit mapping ID")
            entry = active.get(identifier)
            if entry is None:
                continue
            if item_id(entry, port) != identifier:
                raise ForwardError(f"refusing to remove non-matching mapping ID {identifier}")
            status, _ = api("DELETE", f"/v1/ports/{identifier}")
            if status not in (200, 204, 404):
                raise ForwardError(f"RootlessKit failed to remove owned mapping ID {identifier}")
        path.unlink(missing_ok=True)
    finally:
        os.close(fd)


def main() -> int:
    parser = argparse.ArgumentParser()
    parser.add_argument("--action", choices=("Ensure", "Remove"), required=True)
    parser.add_argument("--repo-root", required=True)
    parser.add_argument("--state-path", required=True)
    parser.add_argument("--container-suffix", default="")
    args = parser.parse_args()
    suffix = args.container_suffix
    if len(suffix) > 25 or any(not (char.isascii() and (char.islower() or char.isdigit() or char == "-")) for char in suffix):
        print("invalid deployment suffix", file=sys.stderr)
        return 2
    try:
        root = Path(args.repo_root).resolve(strict=True)
        path = state_path(root, args.state_path)
        (ensure if args.action == "Ensure" else remove)(path, suffix, root)
    except (OSError, ForwardError) as error:
        print(f"RootlessKit loopback mapping failed: {error}", file=sys.stderr)
        return 1
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
