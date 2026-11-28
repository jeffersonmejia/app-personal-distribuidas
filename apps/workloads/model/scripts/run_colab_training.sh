#!/usr/bin/env bash
set -euo pipefail

if [[ -f "$HOME/.local/bin/env" ]]; then
  # shellcheck disable=SC1091
  source "$HOME/.local/bin/env"
fi
if [[ -d "$HOME/google-cloud-sdk/bin" ]]; then
  export PATH="$HOME/google-cloud-sdk/bin:$PATH"
fi

script_dir="$(cd -- "$(dirname -- "${BASH_SOURCE[0]}")" && pwd)"
repo_root="$(git -C "$script_dir" rev-parse --show-toplevel)"
cd "$repo_root"
ml_project="$repo_root/apps/workloads/model"

if ! command -v colab >/dev/null 2>&1; then
  echo "google-colab-cli is missing from PATH in WSL." >&2
  exit 1
fi
if [[ ! -s "$HOME/.config/gcloud/application_default_credentials.json" ]]; then
  echo "ADC is missing. Run gcloud auth application-default login with the documented Colab scopes." >&2
  exit 1
fi

status_output="$(colab --auth=adc status -s ml)"
printf '%s\n' "$status_output"
hardware_record="$(printf '%s\n' "$status_output" | sed -nE 's/.*\| Hardware: ([^|]+) \| Shape: ([^|]+) \| Variant: ([^|]+) \| Status: ([^|]+).*/hardware=\1; shape=\2; variant=\3; status=\4/p')"
if [[ -z "$hardware_record" ]]; then
  echo "Could not parse actual hardware/shape from colab status; refusing to train without provenance." >&2
  exit 1
fi
colab --auth=adc install -s ml -r "$ml_project/requirements-colab.txt"

run_id="$(date -u +%Y%m%dT%H%M%SZ)"
remote_output_dir="/content/ml-runs/colab/$run_id"
local_output_dir="$ml_project/runs/colab/$run_id"
source_hash="$(sha256sum "$ml_project/src/train_synthetic.py" | cut -d ' ' -f1)"
mkdir -p "$ml_project/runs/colab"
mkdir "$local_output_dir"

colab --auth=adc exec -s ml --timeout 0 \
  --env "AIOPS_ML_SOURCE_SHA256=$source_hash" \
  --env "AIOPS_ML_HARDWARE=$hardware_record" \
  --env "AIOPS_ML_OUTPUT_DIR=$remote_output_dir" \
  -f "$ml_project/src/train_synthetic.py"

for artifact in \
  manifest.json \
  synthetic_window_dataset.csv \
  diagnosis_rf_dev_synthetic.onnx \
  prediction_rf_dev_synthetic.onnx; do
  colab --auth=adc download -s ml \
    "$remote_output_dir/$artifact" "$local_output_dir/$artifact"
done

export UV_PROJECT_ENVIRONMENT="${TMPDIR:-/tmp}/aiops-ml-validation-env"
export UV_LINK_MODE=copy
uv sync --locked --project "$ml_project"
uv run --project "$ml_project" --no-sync python -B "$ml_project/src/validate_artifacts.py" "$local_output_dir"

colab --auth=adc log -s ml -o "$local_output_dir/AIOps_ML_Desarrollo_Sintetico.ipynb"
printf 'Downloaded synthetic-only artifacts and notebook to %s\n' "$local_output_dir"
printf 'To view the active runtime in Colab web, run: colab --auth=adc url -s ml --open\n'
