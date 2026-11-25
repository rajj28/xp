# xp: Flagsmith experiments for any command

`xp run <flag> -- <command>` turns any dev, CI or AI-agent command into a Flagsmith A/B experiment. xp asks Flagsmith for a variant, applies it to the command (env vars, args, `{{vars}}` in the command line, or files such as `AGENTS.md`), runs the command, restores the files, and reports the outcome and duration to Flagsmith. `xp results` shows Flagsmith's inference and `xp ship` rolls the winner out to every machine.

Built for Toggle Wars Track 3 (WeMakeDevs x Flagsmith). Verdict on our own pre-registered rule: **KEEP** (see [MEMO.md](MEMO.md)).

## Why

Benchmarks run back to back (A then B) mix up the change with whatever the machine was doing at the time. xp interleaves the arms by design: every run is randomly assigned, so load drift falls evenly on both. And because the variant comes from a flag, the same experiment runs on laptops, CI and Docker, and shipping the winner is one command.

## Results (every row is backed by a command and a raw file in `results/`)

| What we tested | Result | Command | Raw data |
|---|---|---|---|
| A/A drift under a load ramp (two identical commands) | hyperfine (A then B): diff 108.9 ms, 95% CI [79.9, 137.9], a false positive. xp (interleaved): diff -2.7 ms, CI [-53.4, 48], correctly no difference | `node exp/drift/run-hyperfine.mjs --runs 20 --step-s 1 --max 12 --duration-s 120` and `node exp/drift/run-xp.mjs --flag xp_k1_aa --unit run --runs 40 --step-s 1 --max 12 --duration-s 120` | `results/k1/` |
| Overhead of wrapping a command with xp (local Flagsmith) | median 200.7 ms under load and 204.2 ms on a quiet machine, 60 interleaved pairs each | `node exp/drift/overhead.mjs --n 60 --flag xp_probe_mwuozzef` | `results/overhead/`, `results/overhead-real-underload-*.json` |
| vitest knobs on a real repo (unjs/ohash v1.1.4, 210 runs) | `--pool=threads` -1.5% wall time, CI [-2.9%, -0.16%]; `--no-isolate` +4.3% slower, CI [+3.1%, +5.5%]; n = 72 / 62 / 64 | `node exp/build/run.mjs --flag xp_build_vitest --unit run --runs 210` | `results/build/` |
| AI agent context: a "Project conventions" section in `AGENTS.md` vs none (Hermes agent, nemotron-3.5-super, 140 real runs over 8 small generated coding tasks) | task_success 100% in both arms (no difference). Time per task -12.7%, CI [-24.9%, -0.5%], chance to win 97.9%. Tokens per run 37,863 vs 33,118 (-12.5%, local means) | `node exp/agent/loop.mjs --flag xp_agent_ctx2 --runs 140` then `xp results xp_agent_ctx2 --json` | `results/k2/` |
| Ship the winner | `xp ship xp_agent_ctx2 conventions`, then 10/10 Windows runs and 10/10 Docker runs got `conventions`; the repo stayed git-clean (xp restores overlay files) | see `p_k3` in `exp/finish/finish.sh` | `results/k3/` |

CI = 95% confidence interval from Flagsmith's own inference (K1 uses Welch intervals computed in `exp/finish/finish-lib.mjs`). The 8 agent tasks are generated QA fixtures (simulated task data); the agent runs on them are real. All numbers come from one Windows 11 laptop against a self-hosted Flagsmith 2.295.2.

`exp/finish/finish.sh` is the driver that ran everything above in order and wrote `results/SUMMARY.txt` (it has absolute paths for our machine; read it as the exact record of what ran).

## Install

Node 20 or newer.

```sh
git clone <this repo> && cd <repo> && npm install
npm link        # puts `xp` on your PATH, or run `node bin/xp.mjs`
npm test
```

The npm names `xp` and `xp-cli` belong to unrelated packages, so install from this repo (the package is `xp-prototype`).

## Configure

| Variable | Used by | Meaning |
|---|---|---|
| `XP_ENV_KEY` | `xp run` | Flagsmith environment (client) key. Without it xp fails open: it runs control and says so. |
| `XP_API_URL` | all | Flagsmith API (default `http://localhost:8000/api/v1/`, a self-hosted Flagsmith). |
| `XP_MASTER_KEY`, `XP_PROJECT_ID` | `init`, `results`, `ship` | Admin API key and project, only needed to create, read and ship experiments. |
| `XP_TIMEOUT_MS` | `xp run` | How long to wait for Flagsmith before failing open (default 2000). A self-hosted Flagsmith can take ~2.2 s on the first request after idle; we used 5000 for the agent runs. |

xp removes `XP_ENV_KEY` and `XP_MASTER_KEY` from the environment of the command it runs.

## Use

```sh
# 1. Create the flag and experiment. Each variant is a document with env, args, vars and/or files.
xp init vitest_pool --control '{"vars":{"args":""}}' \
  --variant 'threads={"vars":{"args":"--pool=threads"}}' --start

# 2. Run the command through xp as often as you like (CI, laptops, Docker).
xp run vitest_pool --unit run -- npx vitest run {{args}}

# 3. Read Flagsmith's inference, then roll out the winner everywhere.
xp results vitest_pool
xp ship vitest_pool threads
```

- **Variant documents:** `env` (environment variables), `args` (appended arguments), `vars` (replace `{{name}}` in the command), `files` (path to content, written before the run and restored afterwards; paths must stay inside the working directory).
- **Units** (`--unit`): `run` (a new unit every run, for interleaved benchmarks), `machine`, `repo` or `branch` (stable assignment).
- **Metrics:** exit code and duration are always reported. Add your own with `--metric NAME=REGEX` (captures a number from the command's output) or `--metrics-file path.json` (the command writes JSON there); the agent harness reports `task_success` and `tokens` this way.
- **Logs:** `--log-json file.jsonl` keeps one row per run (variant, fail-open, exit code, duration, metrics, overhead).
- **Fail-open:** if Flagsmith is unreachable or slow, xp runs control, marks the row `failOpen`, and never blocks your command.

## Honest notes

- The first K2 agent attempt (8 runs) was discarded: Hermes ignored the spawn directory, so no workspace was edited. Fixed by setting `TERMINAL_CWD`; the rerun used a fresh flag. The raw rows are kept in `results/k2/attempt1-broken-cwd.jsonl`.
- A build inference line reads FAIL in `SUMMARY.txt`: our script could not map metric ids to names. After the fix the same data gave the PASS line below it.
- K1 dropped 3 xp rows that failed open while Flagsmith warmed up. The under-load overhead run has one 2.2 s outlier from the same cold start; the median is unaffected.
- A K3 rehearsal on a scratch flag found that Docker runs could not load the Flagsmith SDK (not mounted); fixed before the real K3 run. Rehearsal rows are in `results/k3/rehearsal/`.
- The agent effect is from 8 small tasks and one model, so treat it as a demonstration of the method, not a general claim about `AGENTS.md`.
