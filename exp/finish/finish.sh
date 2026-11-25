#!/usr/bin/env bash
# finish.sh - orchestrator-only driver for the real-Flagsmith experiments (not part of the repo).
# Each phase runs once: results/.done-<phase> marks success, so a rerun resumes after a failure.
# Never prints credentials. Logs: results/<phase>.log. Summary: results/SUMMARY.txt.
set -u
WT=/d/t3-wt; R=$WT/results; RW=D:/t3-wt/results; LIB=D:/t3-wt/finish-lib.mjs
PROTO=/c/Users/Acer/toggle-wars-t3/proto; S=$R/SUMMARY.txt
mkdir -p $R/k1 $R/build $R/k2 $R/k3 $R/overhead /d/t3-exp
export XP_API_URL=http://127.0.0.1:18300/api/v1/ XP_TASK_TIMEOUT_MS=300000
export npm_config_cache='D:\t3-exp\npm-cache' COREPACK_HOME='D:\t3-exp\corepack' XP_EXP_DIR='D:\t3-exp'
export HYPERFINE='D:\tools\hyperfine\hyperfine-v2.0.0-x86_64-pc-windows-msvc\hyperfine.exe'
export HERMES_HOME='D:\t3-hermes\home' PATH="/c/Users/Acer/AppData/Local/hermes/bin:$PATH"
export XP_AGENT_MODEL=nvidia/nemotron-3.5-super-vl-120b-a12b  # tasks.sh SUPER: already proven through hermes by the swarm
export XP_TIMEOUT_MS=5000  # first identity request after idle takes ~2.2 s here; K2/K3 only, overhead unsets it
eval "$(node -e 'const c=require(process.argv[1]);console.log("export XP_ENV_KEY="+JSON.stringify(String(c.env_key))+"; MK="+JSON.stringify(String(c.master_key))+"; PJ="+JSON.stringify(String(c.project_id)))' 'C:/Users/Acer/toggle-wars-t3/.secrets/t3dev-creds.json')"
[ -n "${XP_ENV_KEY:-}" ] || { echo "FAILED: could not load creds"; exit 1; }
adm() { XP_MASTER_KEY="$MK" XP_PROJECT_ID="$PJ" "$@"; }
say() { echo "$*" >> $S; }
phase() {
  [ -f $R/.done-$1 ] && return 0
  echo "[$(date '+%d %H:%M')] $1" >> $R/progress.txt
  if "$2" > $R/$1.log 2>&1; then touch $R/.done-$1; return 0; fi
  echo "FAILED phase $1 (log: results/$1.log)"; tail -15 $R/$1.log | cut -c1-220
  echo "--- summary so far"; cat $S 2>/dev/null; exit 1
}

p_wait() {  # until no pipeline/fix/review/gate script runs
  local n
  while :; do
    n=$(powershell.exe -NoProfile -Command '@(Get-CimInstance Win32_Process | Where-Object { $_.ProcessId -ne $PID -and $_.CommandLine -match "(pipeline|fix|review|gate)\.sh" }).Count' | tr -dc '0-9')
    [ "${n:-1}" = 0 ] && return 0
    sleep 60
  done
}
p_tree() {  # main + exp/ from agent/T4 (T4 may not be merged yet)
  local T=$WT/run-a; rm -rf "$T"; mkdir -p "$T"
  git -C $PROTO archive main | tar -x -C "$T" || return 1
  git -C $WT/T4 archive agent/T4 exp | tar -x -C "$T" || return 1
  say "run-a tree: main $(git -C $PROTO rev-parse --short main) + exp/ from agent/T4 $(git -C $WT/T4 rev-parse --short agent/T4)"
  node $LIB overhead $RW/overhead-real-underload-1124-2349.json overhead_underload | tee -a $S; return "${PIPESTATUS[0]}"
}
p_nodelinux() {  # Linux node binary on D: for Docker runs (no image pull to C:)
  mkdir -p /d/tools/node-linux && cd /d/tools/node-linux || return 1
  if [ ! -f node/bin/node ]; then
    curl -fsSL https://nodejs.org/dist/latest-v22.x/SHASUMS256.txt -o SHASUMS256.txt || return 1
    local f; f=$(grep -oE 'node-v22\.[0-9]+\.[0-9]+-linux-x64\.tar\.xz' SHASUMS256.txt | head -1); [ -n "$f" ] || return 1
    curl -fsSL "https://nodejs.org/dist/latest-v22.x/$f" -o "$f" || return 1
    grep " $f\$" SHASUMS256.txt | sha256sum -c - || return 1
    mkdir -p node && tar -xJf "$f" -C node --strip-components=1 --wildcards '*/bin/node' || return 1
  fi
  MSYS_NO_PATHCONV=1 docker run --rm --name t3dev-k3-probe -v D:/tools/node-linux/node:/node:ro ubuntu:22.04 /node/bin/node -e 'console.log("node in docker", process.version)'
}
p_flag_k1() { cd $WT/run-a && adm node $LIB init k1 xp_k1_aa .; }
p_flag_build() { cd $WT/run-a && adm node $LIB init build xp_build_vitest .; }
p_k1() {
  cd $WT/run-a || return 1
  say "K1 parameters (fixed before the run): hyperfine --runs 20 per command; xp --runs 40; load ramp --step-s 1 --max 12 --duration-s 120"
  node exp/drift/run-hyperfine.mjs --runs 20 --step-s 1 --max 12 --duration-s 120 --export-json $RW/k1/hf.json || return 1
  sleep 130  # let the first load ramp end and the CPU cool before the xp run
  node exp/drift/run-xp.mjs --flag xp_k1_aa --unit run --runs 40 --step-s 1 --max 12 --duration-s 120 --log-json $RW/k1/xp.jsonl || return 1
}
p_k1an() {  # run-hyperfine.mjs and run-xp.mjs ignore --export-json/--log-json and always write to exp/drift/out/
  cd $WT/run-a && cp exp/drift/out/hf.json exp/drift/out/xp.jsonl $R/k1/ || return 1
  say "K1 raw data: run-a/exp/drift/out/hf.json + xp.jsonl copied to results/k1/ (the run scripts write there)"
  node exp/drift/analyze.mjs --hf $RW/k1/hf.json --xp $RW/k1/xp.jsonl --out $RW/k1/analyze.json > $R/k1/analyze.txt 2>&1 || return 1
  node $LIB k1 $RW/k1/hf.json $RW/k1/xp.jsonl | tee -a $S; return "${PIPESTATUS[0]}"
}
p_build_run() {
  cd $WT/run-a || return 1
  node exp/build/setup.mjs || return 1
  say "BUILD parameters (fixed before the run): unjs/ohash v1.1.4, 210 runs of 'npx vitest run', arms control / threads / no-isolate"
  node exp/build/run.mjs --flag xp_build_vitest --unit run --runs 210 --log-json $RW/build/build.jsonl
  node $LIB arms $RW/build/build.jsonl | tee -a $S; return "${PIPESTATUS[0]}"
}
p_results() {  # p_results FLAG DIR METRIC LABEL
  adm node bin/xp.mjs results $1 --refresh > $R/$2/results-refresh.txt 2>&1; sleep 45
  adm node bin/xp.mjs results $1 > $R/$2/results.txt 2>&1
  adm node bin/xp.mjs results $1 --json > $R/$2/results.json 2> $R/$2/results.err || return 1
  adm node $LIB inference $RW/$2/results.json $3 $4 | tee -a $S; return "${PIPESTATUS[0]}"
}
p_build_results() { cd $WT/run-a && cp exp/build/out/build.jsonl $R/build/build.jsonl && p_results xp_build_vitest build duration_ms build; }
p_k2wait() { say "waiting for D:/t3-wt/k2.go (T5 merged into main)"; while [ ! -f $WT/k2.go ]; do sleep 60; done; }
p_k2tree() {
  local T=$WT/run-k2; rm -rf "$T"; mkdir -p "$T/node_modules"
  git -C $PROTO archive main | tar -x -C "$T" || return 1
  [ -f "$T/exp/agent/loop.mjs" ] || { echo "main has no exp/agent: merge T5 first"; return 1; }
  say "run-k2 tree: main $(git -C $PROTO rev-parse --short main)"
}
p_k2canary() {
  cd $WT/run-k2 || return 1
  [ -f $R/k2/.canary-init ] || { adm node $LIB init k2 xp_k2_canary . && touch $R/k2/.canary-init; } || return 1
  node exp/agent/loop.mjs --flag xp_k2_canary --runs 4 --fake-agent fake-pass --log-json $RW/k2/canary.jsonl
  local d n=0  # every canary workspace must have received xp's AGENTS.md overlay
  for d in $(ls -td /d/t3-exp/agent-runs/*/ 2>/dev/null | head -4); do
    if [ -f "$d/AGENTS.md" ]; then n=$((n + 1)); say "canary $(basename $d): AGENTS.md $(grep -q '## Project conventions' "$d/AGENTS.md" && echo conventions || echo control)"; else say "canary $(basename $d): NO AGENTS.md"; fi
  done
  [ "$n" = 4 ] || { say "canary FAIL: $n/4 workspaces got the AGENTS.md overlay"; return 1; }
  node $LIB canary $RW/k2/canary.jsonl 4 | tee -a $S; return "${PIPESTATUS[0]}"
}
p_k2smoke() {  # 2 real hermes runs prove the model and provider work before the long run
  cd $WT/run-k2 || return 1
  rm -f $R/k2/smoke.jsonl; node exp/agent/loop.mjs --flag xp_k2_canary --runs 2 --log-json $RW/k2/smoke.jsonl
  node $LIB smoke $RW/k2/smoke.jsonl | tee -a $S; return "${PIPESTATUS[0]}"
}
p_k2init() { cd $WT/run-k2 && adm node $LIB init k2 xp_agent_ctx2 .; }
p_k2run() {  # resumable: tops the log up to 140 runs
  cd $WT/run-k2 || return 1
  local f=$R/k2/agent.jsonl have
  have=$(grep -c . $f 2>/dev/null); have=${have:-0}
  [ "$have" = 0 ] && say "K2 parameters (fixed before the run): flag xp_agent_ctx2, 140 runs round-robin over the 8 tasks, agent hermes, model ${XP_AGENT_MODEL:-run-task default}, 5 min cap per task"
  [ "$have" -lt 140 ] && node exp/agent/loop.mjs --flag xp_agent_ctx2 --runs $((140 - have)) --log-json $RW/k2/agent.jsonl
  node $LIB arms $RW/k2/agent.jsonl task_success | tee -a $S
  [ "$(grep -c . $f)" -ge 140 ]
}
p_k2results() { cd $WT/run-k2 && { p_results xp_agent_ctx2 k2 task_success k2; true; }; }
p_k3() {  # ship the winner; 10 Windows + 10 Docker runs in a scratch git repo that must stay clean
  local W E i win="" dock="" K=/d/t3-exp/k3-repo G
  W=$(adm node $LIB winner $RW/k2/agent.jsonl task_success $RW/k2/results.json) || return 1; if [ "$W" = control ]; then E=control; else E=conventions; fi
  say "K3: shipping '$W' (higher observed task_success; ties go to the treatment)"
  rm -rf $K; mkdir -p $K && cd $K || return 1
  printf 'K3 ORIGINAL: xp must restore this file after every run\n' > AGENTS.md
  git init -q && git config core.autocrlf false && git add AGENTS.md && git -c user.name=k3 -c user.email=k3@localhost commit -qm original || return 1
  adm node $WT/run-k2/bin/xp.mjs ship xp_agent_ctx2 "$W" || return 1
  sleep 5; rm -f $R/k3/windows.jsonl $R/k3/docker.jsonl
  local DET="const fs=require('fs');let s='';try{s=fs.readFileSync('AGENTS.md','utf8')}catch{};process.stdout.write(!s?'none':s.includes('K3 ORIGINAL')?'original':s.includes('## Project conventions')?'conventions':'control')"
  for i in $(seq 10); do win+="$(node $WT/run-k2/bin/xp.mjs run xp_agent_ctx2 --unit run --log-json $RW/k3/windows.jsonl -- node -e "$DET") "; done
  for i in $(seq 10); do dock+="$(MSYS_NO_PATHCONV=1 docker run --rm --name t3dev-k3-$i -e XP_ENV_KEY -e XP_TIMEOUT_MS -e XP_API_URL=http://host.docker.internal:18300/api/v1/ -v D:/tools/node-linux/node:/node:ro -v D:/t3-wt/run-k2:/repo:ro -v D:/t3-exp/k3-repo:/work -v D:/t3-wt/results/k3:/out -w /work ubuntu:22.04 /node/bin/node /repo/bin/xp.mjs run xp_agent_ctx2 --unit run --log-json /out/docker.jsonl -- /node/bin/node -e "$DET") "; done
  G=$(git -C $K status --porcelain | head -3 | tr '\n' ' ')
  say "K3 repo after 20 runs: git status ${G:-clean}; AGENTS.md starts '$(head -c 11 $K/AGENTS.md)'"
  node $LIB k3 "$E" "$win" "$dock" $RW/k3/windows.jsonl $RW/k3/docker.jsonl "$([ -z "$G" ] && echo clean || echo dirty)" | tee -a $S; return "${PIPESTATUS[0]}"
}
p_overhead() {  # last, so nothing else runs: the quiet-machine number
  unset XP_TIMEOUT_MS  # overhead measures the default timeout
  cd $WT/run-a || return 1
  say "OVERHEAD quiet run: 3 warm-ups, then 60 interleaved pairs, nothing else running"
  for i in 1 2 3; do node bin/xp.mjs run xp_probe_mwuozzef -- node -e 0 > /dev/null 2>&1; done
  node exp/drift/overhead.mjs --n 60 --flag xp_probe_mwuozzef > $R/overhead/quiet.txt 2>&1 || return 1
  cp exp/drift/out/overhead-pairs.json $R/overhead/overhead-real-quiet.json
  node $LIB overhead $RW/overhead/overhead-real-quiet.json overhead_quiet | tee -a $S; return "${PIPESTATUS[0]}"
}
p_verdict() { node $LIB verdict | tee -a $S; }

phase wait p_wait; phase tree p_tree; phase nodelinux p_nodelinux
phase flag_k1 p_flag_k1; phase flag_build p_flag_build; phase k1 p_k1; phase k1an p_k1an
phase build_run p_build_run; phase build_results p_build_results
phase k2wait p_k2wait; phase k2tree p_k2tree; phase k2canary p_k2canary; phase k2smoke p_k2smoke; phase k2init p_k2init
phase k2run p_k2run; phase k2results p_k2results; phase k3 p_k3; phase overhead p_overhead; phase verdict p_verdict
echo "=== ALL PHASES DONE"; cat $S
