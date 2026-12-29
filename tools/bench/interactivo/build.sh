#!/usr/bin/env bash
# build.sh <worktree> <nombre>
set -euo pipefail
P=${ROWLY_PERF:-$HOME/.cache/rowly-perf}
cd "$1/app"
[ -d node_modules ] || npm ci --no-audit --no-fund
CARGO_TARGET_DIR=$P/target-$2 npx tauri build --no-bundle
ls -la $P/target-$2/release | grep -v '\.d$' | head -20
