#!/usr/bin/env sh
set -eu

REPO_ROOT=$(CDPATH= cd -- "$(dirname -- "$0")" && pwd)
TOOL_BIN="$REPO_ROOT/tools/target/release/tool"

if [ ! -x "$TOOL_BIN" ]; then
  if [ -x "$TOOL_BIN.exe" ]; then
    TOOL_BIN="$TOOL_BIN.exe"
  else
    echo "Building tool CLI..." >&2
    cargo build --manifest-path "$REPO_ROOT/tools/Cargo.toml" --release
    if [ ! -x "$TOOL_BIN" ] && [ -x "$TOOL_BIN.exe" ]; then
      TOOL_BIN="$TOOL_BIN.exe"
    fi
  fi
fi

exec "$TOOL_BIN" "$@"
