# xp: Flagsmith experiments for any command

`xp run <flag> -- <command>` turns any dev, CI or AI-agent command into a Flagsmith A/B experiment. xp asks Flagsmith for a variant, applies it to the command (env vars, args, `{{vars}}` in the command line, or files such as `AGENTS.md`), runs the command, restores the files, and reports the outcome and duration to Flagsmith. `xp results` shows Flagsmith's inference and `xp ship` rolls the winner out to every machine.

Built for Toggle Wars Track 3 (WeMakeDevs x Flagsmith). Verdict on our own pre-registered rule: **KEEP** (see [MEMO.md](MEMO.md)).

**Demo video (2:22):** [xp-demo.mp4](https://github.com/rajj28/xp/releases/download/v1.0.0/xp-demo.mp4), a real Windows cmd recording against self-hosted Flagsmith, narrated. Waits are sped up and labelled; every number is a real Flagsmith result.

## Track 03 at a glance

| Judges look for | Where it is in xp |
|---|---|
| **Self-hosted Flagsmith** | Everything here ran on self-hosted Flagsmith 2.295.2 (official Docker images, Experimentation on). `quickstart/` brings up the same stack in about 3 minutes, and the demo workflow brings it up inside a GitHub runner. |
| **Flagsmith is core** | Flagsmith does all of the experiment: the multivariate flag holds the variants, identities pick the arm, events carry the metrics, Experimentation computes the lift, the 95% CI and the chance to win, and `xp ship` rolls the winner out through the same flag. xp keeps no statistics of its own. |
| **Integrations and plugins** | `action.yml`, a GitHub Action: any CI step becomes an experiment arm, and Flagsmith's verdict lands in the job summary. `--json` and `--markdown` for bots and PR comments. |
| **Developer tools** | One CLI: `xp init / run / ab / results / ship`. Coloured verdict and a live progress bar in a terminal, plain text in pipes. Fail-open: if Flagsmith is down, your command still runs (control). |
| **Easy for others to reuse** | `npm install`, then three quickstart commands; or fork the repo and run the **xp demo** workflow. 197 tests (`npm test`). Every number below has its command and raw data in `results/`. |
| **Impact** | Real questions answered on real tools: is fresh-session retry worth it for an AI coding agent (no: 35% more tokens, no more fixes), do the popular vitest speed tips help (`--no-isolate` made ohash 4.3% *slower*), does gzip level 1 pay off. |

## Why

Benchmarks run back to back (A then B) mix up the change with whatever the machine was doing at the time. xp interleaves the arms by design: every run is randomly assigned, so load drift falls evenly on both. And because the variant comes from a flag, the same experiment runs on laptops, CI and Docker, and shipping the winner is one command.

## Results (every row is backed by a command and a raw file in `results/`)

| What we tested | Result | Command | Raw data |
|---|---|---|---|
| A/A drift under a load ramp (two identical commands) | hyperfine (A then B): diff 108.9 ms, 95% CI [79.9, 137.9], a false positive. xp (interleaved): diff -2.7 ms, CI [-53.4, 48], correctly no difference | `node exp/drift/run-hyperfine.mjs --runs 20 --step-s 1 --max 12 --duration-s 120` and `node exp/drift/run-xp.mjs --flag xp_k1_aa --unit run --runs 40 --step-s 1 --max 12 --duration-s 120` | `results/k1/` |
| Overhead of wrapping a command with xp (local Flagsmith) | median 200.7 ms under load and 204.2 ms on a quiet machine, 60 interleaved pairs each | `node exp/drift/overhead.mjs --n 60 --flag xp_probe_mwuozzef` | `results/overhead/`, `results/overhead-real-underload-*.json` |
| vitest knobs on a real repo (unjs/ohash v1.1.4, 210 runs) | `--pool=threads` -1.5% wall time, CI [-2.9%, -0.16%]; `--no-isolate` +4.3% slower, CI [+3.1%, +5.5%]; n = 72 / 62 / 64 | `node exp/build/run.mjs --flag xp_build_vitest --unit run --runs 210` | `results/build/` |
| AI agent context: a "Project conventions" section in `AGENTS.md` vs none (Hermes agent, nemotron-3.5-super, 140 real runs over 8 small generated coding tasks) | task_success 100% in both arms (no difference). Time per task -12.7%, CI [-24.9%, -0.5%], chance to win 97.9%. Tokens per run 37,863 vs 33,118 (-12.5%, local means) | `node exp/agent/loop.mjs --flag xp_agent_ctx2 --runs 140` then `xp results xp_agent_ctx2 --json` | `results/k2/` |
| The pitch example, for real: vitest `--maxWorkers` 4 vs 8 (remeda v2.62.4, 179 test files, 130 interleaved runs, pre-registered in SPEC.md section 8) | 8 workers 1.04% faster, CI [-1.61%, -0.47%], chance to win 99.98%, n = 69 / 61. A flaky timing test in remeda (`funnel.remeda-debounce`, fails about half the time outside xp too) failed 33 runs; excluding them as pre-registered: -1.38%, Welch CI [-2.01%, -0.75%], n = 49 / 48. Shipped with `xp ship xp_workers w8`; the next 3 runs got `w8` | `bash exp/workers/run.sh` (flag from `xp init` in SPEC.md section 8) | `results/workers/` |
| AI agent after a failed CI run: resume the same session vs start a fresh one in the same workspace (Hermes agent, nemotron-3.5-super, 120 real recoveries of 24 failed first attempts on 6 generated QA tasks, pre-registered in SPEC.md section 8) | Fix rate: no measurable difference (32% vs 31%, CI [-54%, +46%]). Fresh used 35% more tokens, CI [+7.2%, +63.1%], and took 44% longer. By the pre-registered rule, resume wins and was shipped. No first attempt passed CI (0/28, 8-turn cap). A duplicate loop briefly overlapped this run; the clean-subset check gives the same decision (`results/fork/INTEGRITY.md`) | `node exp/fork/fork.mjs loop --flag xp_fork --runs 120 --jobs 6`, then `xp results xp_fork` | `results/fork/` |
| Ship the winner | `xp ship xp_agent_ctx2 conventions`, then 10/10 Windows runs and 10/10 Docker runs got `conventions`; the repo stayed git-clean (xp restores overlay files) | see `p_k3` in `exp/finish/finish.sh` | `results/k3/` |

CI = 95% confidence interval from Flagsmith's own inference (K1 uses Welch intervals computed in `exp/finish/finish-lib.mjs`). The 8 agent tasks are generated QA fixtures (simulated task data); the agent runs on them are real. All numbers come from one Windows 11 laptop against a self-hosted Flagsmith 2.295.2.

`exp/finish/finish.sh` is the driver that ran everything above in order and wrote `results/SUMMARY.txt` (it has absolute paths for our machine; read it as the exact record of what ran).

## Quickstart: self-hosted Flagsmith plus a real experiment, about 3 minutes

You need Docker and Node 20 or newer. Run from the repo root:

```sh
npm install
docker compose -f quickstart/docker-compose.yml up -d   # self-hosted Flagsmith 2.295.2 with Experimentation, on localhost:8000
node quickstart/setup.mjs    # creates the org, project, environment and keys, and writes ./xp.config.json (gitignored)
node quickstart/demo.mjs     # one xp ab command: gzip level 6 vs 1, 120+ real runs, Flagsmith's verdict, ships the winner
```

On a fresh install, setup took 101 s (most of it database migrations). The demo took 22 s on our laptop: 100 planned runs split 56/44, so xp topped up 14 more runs until every arm had the 50 Flagsmith needs, then Flagsmith said level 1 cut wall time by 12.68%, 95% CI [-16.44%, -8.93%], 100% chance to win (n = 63 / 51), and xp shipped it. The `bytes` metric shows the cost: output about 4% larger. Your numbers will vary by machine. After setup, `xp` reads `./xp.config.json`, so no env vars are needed. Port 8000 taken? Set `XP_QS_PORT` and pass `--url` to setup. Start over with `docker compose -f quickstart/docker-compose.yml down -v`, then delete `xp.config.json`.

## Connect your team's Flagsmith

Install xp with the repo's install steps, then run this from the root of the team project:

```sh
xp connect ci_tests --vars workers=1,4 -- node --test '--test-concurrency={{workers|1}}'
```

Enter the Flagsmith URL and a project-capable admin key, then select a project and environment by name. xp saves a local Git-ignored configuration, creates and starts the experiment, and prints a CircleCI step with your command. Copy the environment SDK key to the CI project's `XP_ENV_KEY` secret. The generated test step uses only that key. Use `xp results ci_tests --wait` and `xp ship` locally once enough measurements arrive.

The [CircleCI demo](.circleci/config.yml) runs real xp tests against self-hosted Flagsmith on a hosted runner. A success guardrail applies before any automatic rollout, and the follow-up run records the assignment.

## In CI: the GitHub Action

`action.yml` makes any CI step an experiment arm on your self-hosted Flagsmith. In GitHub Actions, `xp results` (and `xp ab`) also write Flagsmith's verdict to the job summary.

```yaml
# Every CI run is one sample: the test step gets the pool Flagsmith assigns.
- uses: rajj28/xp@main
  with:
    flag: vitest_pool
    run: npx vitest run {{args}}
    args: --unit run
    api-url: https://flags.example.com/api/v1/
    environment-key: ${{ secrets.FLAGSMITH_ENV_KEY }}

# Nightly: read the verdict into the job summary.
- uses: rajj28/xp@main
  with:
    command: results
    flag: vitest_pool
    api-url: https://flags.example.com/api/v1/
    master-key: ${{ secrets.FLAGSMITH_ADMIN_KEY }}
    project-id: '1'
```

Inputs: `command` (`run`, `ab`, `results`, `init`, `ship`), `flag`, `run` (the shell command; `{{name}}` placeholders come from the variant), `args` (extra xp options, split on spaces), and `api-url`, `environment-key`, `master-key`, `project-id` (or an `xp.config.json` in the workspace). Keys go in secrets; xp removes them from the environment of the command it runs.

Try it with nothing to set up: fork this repo and run the **xp demo** workflow (`.github/workflows/xp-demo.yml`). The runner starts self-hosted Flagsmith with the quickstart compose file, runs the same gzip comparison on two runners with different byte budgets, and shows both blocked and successful rollouts in the job summaries.

## An experiment can decide how an agent uses Flagsmith

xp assigned the official CLI or official MCP server to 132 real three-read tasks on self-hosted Flagsmith. Every task produced the expected flag value. MCP used 49.98% less time for this workload, cleared the correctness floor and was shipped through the same flag. Six follow-up tasks confirmed the rollout. See [the recipe](exp/toolchain/README.md) and [observed results](results/toolchain/README.md).

## What you can build on xp

xp is the plumbing: a flag picks a variant, the command runs with it, Flagsmith decides. These are the shapes we ran for real (raw data in `results/`):

- **Tune CI for speed or cost.** Test runner pools, worker counts, cache settings, Docker build flags: one variant per knob, every CI run is a sample, ship the winner to every pipeline. (vitest on ohash and remeda above.)
- **Tune an AI coding agent's policy.** Variants can be files: xp writes `AGENTS.md` or a prompt file for the run and restores it afterwards. Measure tokens, time and task success per variant; we did this for project conventions and for retry strategy (resume vs fresh).
- **Pick build and runtime settings.** Compression levels, bundler targets, JVM or Node flags: anything set by an env var, an argument or a file.
- **Feed bots and dashboards.** `xp results --json` for machines, `--markdown` for PR comments and job summaries.

## Install

Node 20 or newer.

```sh
git clone https://github.com/rajj28/xp.git && cd xp && npm install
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

### One command

```sh
xp ab gzip --vars level=6,1 --runs 120 --jobs 4 --metric bytes='bytes=(\d+)' --ship -- node quickstart/work.mjs {{level}}
```

This starts an experiment comparing gzip levels 6 and 1, runs the workload 120 times with up to four jobs, and waits for results.
If the random split leaves an arm under 50 runs, xp runs more until each arm has enough (`--min-per-arm`, capped by `--max-runs`). With `--ship`, xp rolls out the winner when Flagsmith's results recommend it.

Add `--guardrail bytes:max=1950000` to cap mean output size, or use `--guardrail fix_rate:min=0.8` with a custom numeric metric that emits 0 or 1 on every run. Every configured bound must pass on the candidate's observed mean, with a measurement for each measured run and at least 50 samples (or your higher `--min-per-arm`). A failed or missing measurement check leaves the experiment running and explains the block in the terminal and GitHub job summary. The bounds apply to automatic rollout in `xp ab` and can be previewed without `--ship`.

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
- Use `--primary NAME` with `xp results` or `xp ab` to choose the metric that decides the recommendation. The default is `duration_ms`.
- **Logs:** `--log-json file.jsonl` keeps one row per run (variant, fail-open, exit code, duration, metrics, overhead).
- **Output:** in a terminal, lifts whose 95% CI excludes zero are green (good) or red (bad), a one-line verdict ends the table, and `run`/`ab` show a live progress bar. Pipes and logs get plain text; `NO_COLOR` turns colour off, `FORCE_COLOR=1` forces it on. `--json` and `--markdown` are for machines.
- **Fail-open:** if Flagsmith is unreachable or slow, xp runs control, marks the row `failOpen`, and never blocks your command.

## Honest notes

- The first K2 agent attempt (8 runs) was discarded: Hermes ignored the spawn directory, so no workspace was edited. Fixed by setting `TERMINAL_CWD`; the rerun used a fresh flag. The raw rows are kept in `results/k2/attempt1-broken-cwd.jsonl`.
- A build inference line reads FAIL in `SUMMARY.txt`: our script could not map metric ids to names. After the fix the same data gave the PASS line below it.
- K1 dropped 3 xp rows that failed open while Flagsmith warmed up. The under-load overhead run has one 2.2 s outlier from the same cold start; the median is unaffected.
- A K3 rehearsal on a scratch flag found that Docker runs could not load the Flagsmith SDK (not mounted); fixed before the real K3 run. Rehearsal rows are in `results/k3/rehearsal/`.
- The agent effect is from 8 small tasks and one model, so treat it as a demonstration of the method, not a general claim about `AGENTS.md`.
