#!/usr/bin/env python3
"""Repeatable runner for the pinned OpenRCA 2.0 Colab evaluation.

Run from WSL2 at the repository root. A run ID is a write-once execution key:
`run` never reuses it, and `resume` only recovers evidence/downloads. It never
silently starts the evaluator again after an interrupted remote execution.
"""

from __future__ import annotations

import argparse
import datetime as dt
import hashlib
import json
import os
import re
import shutil
import subprocess
import sys
import time
from pathlib import Path
from typing import Any, Sequence

REPO_ROOT = Path(__file__).resolve().parents[2]
ML_DIR = REPO_ROOT / "apps" / "workloads" / "model"
ML_SRC_DIR = ML_DIR / "src"
SOURCE_NAMES = ("evaluate_openrca2.py", "openrca2_features.py", "train_hybrid.py")
REQUIREMENTS = ML_DIR / "requirements-colab.txt"
OUTPUT_ROOT = ML_DIR / "runs" / "colab-orchestrator"
REMOTE_ROOT = "/content/ml-runs"
ARTIFACTS = ("manifest.json", "diagnosis_rf_openrca2.onnx", "prediction_rf_openrca2.onnx")

PROBE_SOURCE = r'''import json, os, platform, shutil, subprocess, sys
def read_cpu_model():
    try:
        for line in open("/proc/cpuinfo", encoding="utf-8"):
            if line.lower().startswith(("model name", "hardware")):
                return line.split(":", 1)[1].strip()
    except OSError:
        pass
    return platform.processor() or None
memory = None
try:
    memory = int(os.sysconf("SC_PAGE_SIZE") * os.sysconf("SC_PHYS_PAGES"))
except (ValueError, OSError, AttributeError):
    pass
gpu = None
if shutil.which("nvidia-smi"):
    p = subprocess.run(["nvidia-smi", "--query-gpu=name,memory.total,driver_version", "--format=csv,noheader"], capture_output=True, text=True)
    if p.returncode == 0:
        gpu = p.stdout.strip().splitlines()
print(json.dumps({"platform": platform.platform(), "python": sys.version, "machine": platform.machine(), "cpu_model": read_cpu_model(), "logical_cpus": os.cpu_count(), "memory_bytes": memory, "gpu": gpu}, sort_keys=True))
'''


class RunnerError(RuntimeError):
    pass


def now() -> str:
    return dt.datetime.now(dt.timezone.utc).isoformat(timespec="seconds")


def digest(path: Path) -> str:
    h = hashlib.sha256()
    with path.open("rb") as stream:
        for block in iter(lambda: stream.read(1024 * 1024), b""):
            h.update(block)
    return h.hexdigest()


def save_json(path: Path, data: dict[str, Any]) -> None:
    path.parent.mkdir(parents=True, exist_ok=True)
    tmp = path.with_suffix(path.suffix + ".tmp")
    tmp.write_text(json.dumps(data, indent=2, sort_keys=True) + "\n", encoding="utf-8")
    tmp.replace(path)


def append_event(run_dir: Path, event: str, **data: Any) -> None:
    record = {"at_utc": now(), "event": event, **data}
    with (run_dir / "events.jsonl").open("a", encoding="utf-8") as stream:
        stream.write(json.dumps(record, sort_keys=True) + "\n")
    print(f"[{record['at_utc']}] {event}" + (f" {json.dumps(data, sort_keys=True)}" if data else ""), flush=True)


def load_state(run_dir: Path) -> dict[str, Any]:
    path = run_dir / "state.json"
    if not path.is_file():
        raise RunnerError(f"No saved state at {path}")
    return json.loads(path.read_text(encoding="utf-8"))


def session_lock_path(session: str) -> Path:
    key = hashlib.sha256(session.encode("utf-8")).hexdigest()[:20]
    return OUTPUT_ROOT / f".session-{key}.lock"


def base_command() -> list[str]:
    if not shutil.which("colab"):
        raise RunnerError("Colab CLI is missing. Run this script in WSL2 where `colab` is installed.")
    return ["colab", "--auth=adc"]


def invoke(args: Sequence[str], *, check: bool = True, capture: bool = False,
           input_text: str | None = None) -> subprocess.CompletedProcess[str]:
    cmd = [*base_command(), *args]
    # Do not dump auth command output; only status and runtime evidence are retained.
    p = subprocess.run(cmd, cwd=REPO_ROOT, text=True, input=input_text,
                       stdout=subprocess.PIPE if capture else None,
                       stderr=subprocess.PIPE if capture else None)
    if check and p.returncode:
        detail = (p.stderr or p.stdout or "").strip() if capture else "See command output above."
        raise RunnerError(f"Command failed ({p.returncode}): {' '.join(cmd)}\n{detail}")
    return p


def invoke_stream(args: Sequence[str], log_path: Path) -> int:
    """Stream a long Colab execution to the terminal and persist the same output."""
    cmd = [*base_command(), *args]
    with log_path.open("w", encoding="utf-8", errors="replace") as log:
        proc = subprocess.Popen(cmd, cwd=REPO_ROOT, stdout=subprocess.PIPE,
                                stderr=subprocess.STDOUT, text=True,
                                encoding="utf-8", errors="replace", bufsize=1)
        assert proc.stdout is not None
        for line in proc.stdout:
            sys.stdout.write(line)
            sys.stdout.flush()
            log.write(line)
            log.flush()
        return proc.wait()


def auth_preflight() -> dict[str, Any]:
    base_command()
    cred = Path.home() / ".config" / "gcloud" / "application_default_credentials.json"
    if not cred.is_file():
        raise RunnerError(
            "Google ADC credentials not found. In WSL2, run `python3 scripts/model/colab_openrca2.py auth --login` "
            "to request Colab's required scopes, then retry. No token is stored by this script."
        )
    gcloud = shutil.which("gcloud")
    if gcloud:
        p = subprocess.run([gcloud, "auth", "application-default", "print-access-token"],
                           stdout=subprocess.DEVNULL, stderr=subprocess.PIPE, text=True)
        if p.returncode:
            raise RunnerError("ADC credentials exist but are not usable; run `python3 scripts/model/colab_openrca2.py auth --login`.")
    # Confirm the token also carries Colab's required scopes. Do not expose the
    # response (which can include account/session metadata) in persisted logs.
    p = invoke(["sessions"], check=False, capture=True)
    if p.returncode:
        raise RunnerError(
            "Colab ADC preflight failed (often missing Colab scopes). Run "
            "`python3 scripts/model/colab_openrca2.py auth --login`, then retry."
        )
    return {"adc_file_present": True, "adc_token_check": "PASS" if gcloud else "FILE_PRESENT_GCLOUD_UNAVAILABLE",
            "colab_api_auth": "PASS"}


def login_adc() -> dict[str, Any]:
    """Run the interactive Google ADC login only when explicitly requested."""
    gcloud = shutil.which("gcloud")
    if not gcloud:
        raise RunnerError("gcloud is missing from PATH in WSL2; install/configure Google Cloud CLI, then retry.")
    scopes = ",".join((
        "openid",
        "https://www.googleapis.com/auth/cloud-platform",
        "https://www.googleapis.com/auth/userinfo.email",
        "https://www.googleapis.com/auth/comicroservices",
    ))
    p = subprocess.run([gcloud, "auth", "application-default", "login", f"--scopes={scopes}"], cwd=REPO_ROOT)
    if p.returncode:
        raise RunnerError(f"Google ADC login exited with status {p.returncode}.")
    return auth_preflight()


def status(session: str) -> tuple[str, dict[str, str]]:
    p = invoke(["status", "-s", session], capture=True)
    output = (p.stdout or "") + (p.stderr or "")
    match = re.search(r"Hardware:\s*([^|]+)\|\s*Shape:\s*([^|]+)\|\s*Variant:\s*([^|]+)\|\s*Status:\s*([^|\r\n]+)", output)
    if not match:
        raise RunnerError("Colab status did not expose hardware, shape, variant, and status; refusing unrecorded execution.\n" + output.strip())
    hw = {"hardware": match.group(1).strip(), "shape": match.group(2).strip(),
          "variant": match.group(3).strip(), "status": match.group(4).strip()}
    return output.strip(), hw


def session_list_contains(output: str, session: str) -> bool:
    pattern = rf"(?m)^\s*(?:\[{re.escape(session)}\]|{re.escape(session)})(?=\s|\||$)"
    return re.search(pattern, output) is not None


def session_exists(session: str) -> bool:
    p = invoke(["sessions"], check=False, capture=True)
    output = (p.stdout or "") + "\n" + (p.stderr or "")
    return p.returncode == 0 and session_list_contains(output, session)


def create_session_if_requested(session: str, gpu: str | None, high_mem: bool, create: bool) -> None:
    if session_exists(session):
        return
    if not create:
        raise RunnerError(f"Colab session `{session}` does not exist. Create it with `colab --auth=adc new -s {session}` or pass --create-session.")
    args = ["new", "-s", session]
    if gpu:
        args += ["--gpu", gpu]
    if high_mem:
        args += ["--high-mem"]
    invoke(args)


def probe_hardware(session: str, run_dir: Path, remote_dir: str) -> dict[str, Any]:
    probe = run_dir / "runtime_probe.py"
    probe.write_text(PROBE_SOURCE, encoding="utf-8")
    # `colab exec -f` reads a local file and sends its source to the remote runtime.
    p = invoke(["exec", "-s", session, "--timeout", "120", "-f", str(probe)], capture=True)
    output = (p.stdout or "") + (p.stderr or "")
    # Colab logs can wrap output; select the last JSON object matching our keys.
    found = None
    for line in reversed(output.splitlines()):
        line = line.strip()
        if line.startswith("{"):
            try:
                obj = json.loads(line)
                if "logical_cpus" in obj and "memory_bytes" in obj:
                    found = obj
                    break
            except json.JSONDecodeError:
                continue
    if found is None:
        raise RunnerError("Could not parse remote hardware probe JSON; refusing to train without exact runtime metadata.\n" + output[-4000:])
    (run_dir / "hardware-probe-output.txt").write_text(output, encoding="utf-8")
    return found


def create_run(session: str, run_id: str, create_session: bool, gpu: str | None, high_mem: bool) -> Path:
    if not re.fullmatch(r"[A-Za-z0-9][A-Za-z0-9._-]{0,79}", run_id):
        raise RunnerError("Run ID may contain only letters, digits, dot, underscore, and hyphen (max 80 chars).")
    run_dir = OUTPUT_ROOT / run_id
    OUTPUT_ROOT.mkdir(parents=True, exist_ok=True)
    # Exclusive creation is the idempotency/parallel-run lock for this run ID.
    lock = OUTPUT_ROOT / f".{run_id}.lock"
    try:
        fd = os.open(lock, os.O_CREAT | os.O_EXCL | os.O_WRONLY, 0o600)
        os.close(fd)
    except FileExistsError as exc:
        raise RunnerError(f"Run {run_id} is already active or has a stale lock. Inspect {lock}; use a new run ID for a fresh execution.") from exc
    session_lock = session_lock_path(session)
    try:
        fd = os.open(session_lock, os.O_CREAT | os.O_EXCL | os.O_WRONLY, 0o600)
        with os.fdopen(fd, "w", encoding="utf-8") as stream:
            stream.write(json.dumps({"session": session, "run_id": run_id, "created_at_utc": now()}))
    except FileExistsError as exc:
        lock.unlink(missing_ok=True)
        raise RunnerError(f"A runner already owns Colab session `{session}` (lock {session_lock}); concurrent runs on one session are refused.") from exc
    try:
        run_dir.mkdir(exist_ok=False)
    except FileExistsError as exc:
        lock.unlink(missing_ok=True)
        session_lock.unlink(missing_ok=True)
        raise RunnerError(f"Run ID {run_id} already has saved evidence at {run_dir}; use `resume` to recover or choose a new ID.") from exc
    source_hashes = {name: digest(ML_SRC_DIR / name) for name in SOURCE_NAMES}
    state = {
        "run_id": run_id, "session": session, "created_at_utc": now(), "updated_at_utc": now(),
        "status": "PREPARING", "stage": "auth_preflight", "remote_output_dir": f"{REMOTE_ROOT}/{run_id}",
        "local_output_dir": str(run_dir), "source_files_sha256": source_hashes,
        "requirements_sha256": digest(REQUIREMENTS), "colab_hardware": None, "runtime_probe": None,
    }
    save_json(run_dir / "state.json", state)
    return run_dir


def update_state(run_dir: Path, **fields: Any) -> dict[str, Any]:
    state = load_state(run_dir)
    state.update(fields, updated_at_utc=now())
    save_json(run_dir / "state.json", state)
    return state


def download_if_present(session: str, remote_dir: str, local_dir: Path, filenames: Sequence[str]) -> list[str]:
    listing = invoke(["ls", "-s", session, remote_dir], check=False, capture=True)
    text = (listing.stdout or "") + (listing.stderr or "")
    downloaded: list[str] = []
    for name in filenames:
        if listing.returncode != 0 or not re.search(rf"(?<![A-Za-z0-9_.-]){re.escape(name)}(?![A-Za-z0-9_.-])", text):
            continue
        target = local_dir / name
        target.parent.mkdir(parents=True, exist_ok=True)
        p = invoke(["download", "-s", session, f"{remote_dir}/{name}", str(target)], check=False, capture=True)
        if p.returncode == 0 and target.is_file():
            downloaded.append(name)
        else:
            target.unlink(missing_ok=True)
    return downloaded


def export_notebook(session: str, local_dir: Path) -> None:
    p = invoke(["log", "-s", session, "-o", str(local_dir / "colab-session.ipynb")], check=False, capture=True)
    if p.returncode:
        (local_dir / "colab-log-export-error.txt").write_text(p.stderr or p.stdout or "unknown error", encoding="utf-8")


def validate_result(run_dir: Path) -> dict[str, Any]:
    manifest_path = run_dir / "manifest.json"
    if not manifest_path.is_file():
        return {"result": "NO_MANIFEST", "reason": "The remote evaluator did not produce a downloadable manifest."}
    manifest = json.loads(manifest_path.read_text(encoding="utf-8"))
    local_hashes = {name: digest(ML_SRC_DIR / name) for name in SOURCE_NAMES}
    remote_hashes = manifest.get("source_files_sha256")
    cv = manifest.get("cross_validation") or {}
    diagnosis = cv.get("diagnosis") or {}
    prediction = cv.get("prediction") or {}
    result: dict[str, Any] = {
        "result": manifest.get("evaluation_status", "MANIFEST_PRESENT"),
        "dataset": manifest.get("dataset"), "dataset_revision": manifest.get("dataset_revision"),
        "elapsed_seconds": manifest.get("elapsed_seconds"),
        "processed_case_count": manifest.get("processed_case_count"),
        "diagnosis_case_count": manifest.get("diagnosis_case_count"),
        "prediction_case_count": manifest.get("prediction_case_count"),
        "diagnosis_training_rows": manifest.get("diagnosis_training_rows"),
        "prediction_training_rows": manifest.get("prediction_training_rows"),
        "diagnosis_macro_f1": diagnosis.get("macro_f1_required_classes"),
        "diagnosis_failure_recall": diagnosis.get("failure_recall"),
        "prediction_f1": prediction.get("f1"),
        "skipped_cases": len(manifest.get("skipped_cases", [])),
        "diagnosis_excluded_cases": len(manifest.get("diagnosis_excluded_cases", [])),
        "experiment_hardware": manifest.get("hardware"),
        "source_hashes_match": remote_hashes == local_hashes,
        "acceptance_eligible": manifest.get("acceptance_eligible"),
        "production_eligible": manifest.get("production_eligible"),
    }
    if remote_hashes != local_hashes:
        result["artifact_validation"] = "NOT_RUN_SOURCE_HASH_MISMATCH"
        return result
    if not all((run_dir / name).is_file() for name in ARTIFACTS):
        result["artifact_validation"] = "NOT_RUN_REQUIRED_ARTIFACTS_MISSING"
        return result
    uv = shutil.which("uv")
    if not uv:
        result["artifact_validation"] = "NOT_RUN_UV_NOT_INSTALLED"
        return result
    output = run_dir / "validation.json"
    cmd = [uv, "run", "--project", str(ML_DIR), "python", str(ML_SRC_DIR / "validate_openrca2_artifacts.py"), str(run_dir), "--output", str(output)]
    p = subprocess.run(cmd, cwd=REPO_ROOT, text=True, stdout=subprocess.PIPE, stderr=subprocess.STDOUT)
    (run_dir / "validation-output.txt").write_text(p.stdout, encoding="utf-8")
    result["artifact_validation"] = "PASS" if p.returncode == 0 else "FAIL"
    result["validation_exit_code"] = p.returncode
    if output.is_file():
        result["validation"] = json.loads(output.read_text(encoding="utf-8"))
    return result


def recover(run_dir: Path, export_log: bool = True) -> dict[str, Any]:
    state = load_state(run_dir)
    session, remote_dir = state["session"], state["remote_output_dir"]
    raw_status, hw = status(session)
    (run_dir / "colab-status.txt").write_text(raw_status + "\n", encoding="utf-8")
    update_state(run_dir, last_colab_hardware_status=hw)
    if hw["status"].upper().startswith("BUSY"):
        raise RunnerError(f"Session is still busy ({hw['status']}). Recovery will not start another execution; retry resume when idle.")
    downloaded = download_if_present(session, remote_dir, run_dir, ARTIFACTS)
    if export_log:
        export_notebook(session, run_dir)
    result = validate_result(run_dir)
    state = update_state(run_dir, downloaded=downloaded, result=result,
                         status="RECOVERED" if downloaded else "INTERRUPTED_NO_REMOTE_ARTIFACTS",
                         stage="result_recovery")
    append_event(run_dir, "recovery_complete", downloaded=downloaded, result=result)
    return state


def run(args: argparse.Namespace) -> int:
    run_id = args.run_id or "openrca2-" + dt.datetime.now(dt.timezone.utc).strftime("%Y%m%dT%H%M%SZ")
    run_dir = create_run(args.session, run_id, args.create_session, args.gpu, args.high_mem)
    try:
        append_event(run_dir, "run_created", run_id=run_id, session=args.session)
        auth = auth_preflight()
        update_state(run_dir, auth_preflight=auth, stage="session_preflight")
        create_session_if_requested(args.session, args.gpu, args.high_mem, args.create_session)
        raw_status, hw = status(args.session)
        (run_dir / "colab-status.txt").write_text(raw_status + "\n", encoding="utf-8")
        update_state(run_dir, colab_hardware=hw, status="PREPARING", stage="dependency_install")
        append_event(run_dir, "colab_runtime", **hw)
        if not hw["status"].upper().startswith("IDLE"):
            raise RunnerError(f"Colab must be IDLE before setup; got {hw['status']}. No training was started.")
        probe = probe_hardware(args.session, run_dir, f"{REMOTE_ROOT}/{run_id}")
        update_state(run_dir, runtime_probe=probe, stage="install_dependencies")
        append_event(run_dir, "runtime_probe", **probe)
        invoke(["install", "-s", args.session, "-r", str(REQUIREMENTS)])
        remote_dir = f"{REMOTE_ROOT}/{run_id}"
        for name in SOURCE_NAMES:
            invoke(["upload", "-s", args.session, str(ML_SRC_DIR / name), f"/content/{name}"])
        (run_dir / "remote_output_dir.txt").write_text(remote_dir + "\n", encoding="utf-8")
        # Reassert source provenance inside the remote evaluator's manifest and capture live progress.
        hardware_record = "; ".join(f"{k}={v}" for k, v in hw.items())
        update_state(run_dir, stage="training", status="RUNNING", started_at_utc=now())
        append_event(run_dir, "training_started", remote_output_dir=remote_dir,
                     source_files_sha256=load_state(run_dir)["source_files_sha256"])
        env = ["--env", f"AIOPS_ML_OUTPUT_DIR={remote_dir}", "--env", f"AIOPS_ML_HARDWARE={hardware_record}", "--env", "PYTHONUNBUFFERED=1"]
        # `exec -f` reads a local file; its source runs remotely. The evaluator itself
        # was uploaded above, so the launcher can refer to its /content path.
        launcher = run_dir / "launch_evaluator.py"
        launcher.write_text("import runpy\nrunpy.run_path('/content/evaluate_openrca2.py', run_name='__main__')\n", encoding="utf-8")
        evaluator_rc = invoke_stream(["exec", "-s", args.session, "--timeout", "0", *env, "-f", str(launcher)], run_dir / "training.log")
        update_state(run_dir, evaluator_exit_code=evaluator_rc,
                     evaluator_finished_at_utc=now(), status="EXECUTION_FINISHED" if evaluator_rc == 0 else "EXECUTION_FAILED",
                     stage="download_results")
        append_event(run_dir, "training_terminal", exit_code=evaluator_rc)
        # Recover partial manifests even when the evaluator exits nonzero.
        downloaded = download_if_present(args.session, remote_dir, run_dir, ARTIFACTS)
        export_notebook(args.session, run_dir)
        result = validate_result(run_dir)
        final_status = "COMPLETE" if evaluator_rc == 0 else (
            "EVALUATION_REPORTED_NONZERO" if "manifest.json" in downloaded else "EXECUTION_FAILED_NO_MANIFEST"
        )
        state = update_state(run_dir, downloaded=downloaded, result=result,
                             status=final_status,
                             stage="complete")
        append_event(run_dir, "run_complete", status=state["status"], downloaded=downloaded, result=result)
        return 0 if evaluator_rc == 0 else evaluator_rc
    except Exception as exc:
        try:
            update_state(run_dir, status="INTERRUPTED_OR_FAILED", error=str(exc), stage="recovery_available")
            append_event(run_dir, "run_error", error=str(exc))
        except Exception:
            pass
        print(f"Run {run_id} stopped: {exc}\nEvidence/state: {run_dir}\nRecover without rerunning: python {Path(__file__).relative_to(REPO_ROOT)} resume --run-id {run_id}", file=sys.stderr)
        return 1
    finally:
        (OUTPUT_ROOT / f".{run_id}.lock").unlink(missing_ok=True)
        session_lock_path(args.session).unlink(missing_ok=True)


def main() -> int:
    parser = argparse.ArgumentParser(description=__doc__)
    sub = parser.add_subparsers(dest="command", required=True)
    p_auth = sub.add_parser("auth", help="Check Colab ADC scopes, or explicitly start scoped gcloud ADC login.")
    p_auth.add_argument("--login", action="store_true", help="Request Colab's required ADC scopes interactively.")
    p_run = sub.add_parser("run", help="Preflight, install, upload, evaluate, download, and validate once.")
    p_run.add_argument("--session", default="ml")
    p_run.add_argument("--run-id")
    p_run.add_argument("--create-session", action="store_true", help="Create a missing session; CPU by default.")
    p_run.add_argument("--gpu", choices=("T4", "L4", "G4", "H100", "A100"), help="Explicit GPU request when creating a missing session.")
    p_run.add_argument("--high-mem", action="store_true", help="Explicit high-memory request when creating a missing session.")
    p_resume = sub.add_parser("resume", help="Recover status/log/artifacts for a prior run; never reruns training.")
    p_resume.add_argument("--run-id", required=True)
    p_resume.add_argument("--no-log-export", action="store_true")
    p_status = sub.add_parser("status", help="Show saved run state and current Colab runtime status.")
    p_status.add_argument("--run-id", required=True)
    args = parser.parse_args()
    if args.command == "auth":
        try:
            info = login_adc() if args.login else auth_preflight()
            print(json.dumps(info, indent=2))
            return 0
        except Exception as exc:
            print(str(exc), file=sys.stderr)
            return 1
    if args.command == "run":
        try:
            return run(args)
        except Exception as exc:
            print(str(exc), file=sys.stderr)
            return 1
    run_dir = OUTPUT_ROOT / args.run_id
    try:
        state = load_state(run_dir)
        raw, hw = status(state["session"])
        (run_dir / "colab-status.txt").write_text(raw + "\n", encoding="utf-8")
        print(json.dumps({"saved_state": state, "current_colab_status": hw}, indent=2))
        if args.command == "resume":
            recovered = recover(run_dir, export_log=not args.no_log_export)
            print(json.dumps({"recovered_state": recovered}, indent=2))
        return 0
    except Exception as exc:
        print(str(exc), file=sys.stderr)
        return 1


if __name__ == "__main__":
    raise SystemExit(main())
