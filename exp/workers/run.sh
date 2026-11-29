#!/usr/bin/env bash
# E5 (SPEC.md section 8): 4 vs 8 vitest workers on remeda, interleaved through xp.
# Needs XP_ENV_KEY and XP_API_URL in the environment; the flag must exist (xp init, see SPEC.md).
set -u
PROTO=$(cd "$(dirname "$0")/../.." && pwd)
REPO=${XP_WORKERS_REPO:-/d/t3-exp/workers-repo}/packages/remeda
OUT=${XP_WORKERS_OUT:-$PROTO/exp/workers/out}
RUNS=${RUNS:-130}
mkdir -p "$OUT"; cd "$REPO" || exit 1
for i in $(seq "$RUNS"); do
  node "$PROTO/bin/xp.mjs" run xp_workers --unit run --log-json "$OUT/workers.jsonl" -- \
    npx vitest run --project runtime --maxWorkers={{w}} > "$OUT/last-run.txt" 2>&1
  echo "run $i exit $?"
done
