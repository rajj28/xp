# xp

**Measure a change to any build, test, or agent command. Roll it out with Flagsmith when it wins and its guardrails pass.**

Teams pick test settings and agent tools before they have measured the tradeoffs. xp runs their existing command with variants assigned by self-hosted Flagsmith, records correctness and time, and rolls out the winner through the same flag. In this demo, the full command for a three-read task took **41% less time** with MCP, and the team test command took **44% less time** with four workers.

**Toggle Wars Track 3** | [Watch the 1:39 demo](https://github.com/rajj28/xp/releases/download/v1.1.0/xp-toggle-wars-demo.mp4) | [Run it locally](#run-it-locally) | [Inspect the evidence](#demo-evidence) | [Connect your team](#connect-your-teams-flagsmith)

At **0:00** xp compares the official Flagsmith CLI with the official MCP server and a local Qwen agent verifies the shipped route. At **0:33** a developer clones xp in VS Code, connects a Flagsmith project and environment, and sees the existing test command run with the winning setting.

## Run it locally

With **Node 20+** and **Docker Compose running**, paste these lines into your terminal.

```sh
git clone https://github.com/rajj28/xp.git
cd xp
node quickstart/start.mjs
```

The command installs dependencies, starts self-hosted Flagsmith, creates the local project, and runs a real gzip experiment. Flagsmith compares compression speed. xp rolls out the winner if all its measured runs succeed and the mean output size stays within the limit. The quickstart verifies six follow-up runs and prints the dashboard URL and experiment name. A fresh database took **2:46** on our Windows test machine with cached container images. Docker may pull the images first.

Stop the local stack with `node quickstart/start.mjs --stop`. To connect an existing project and get a CI step for your own command, use [the guided team setup](#connect-your-teams-flagsmith).

## Demo evidence

| Workflow | Observed result | Evidence |
|---|---|---|
| **Choose how an agent reads Flagsmith** | Official MCP cut the full wrapped command time by **40.76%** and the measured time of the three reads by **49.98%** over 132 tasks. All 396 reads returned the expected value. All six post-rollout tasks used MCP. A separate local Qwen run verified the shipped route. | [Results, raw task logs, and replay](results/toolchain/) |
| **Tune a team's existing test command** | Four workers reduced mean command time by **43.90%** over 130 measured runs. All measured runs passed. The follow-up got the shipped setting and passed all 66 tests. | [Results and raw run logs](results/ci-workers/) |
| **Choose how an agent retries failed CI** | Starting fresh used **35% more tokens** over 120 recoveries, with no measurable improvement in fix rate. | [Raw recovery results](results/fork/) and [integrity check](results/fork/INTEGRITY.md) |

Measurements are from local runs against self-hosted Flagsmith 2.295.2. The CLI and MCP timings cover the tool workload. The separate Qwen check verifies that an agent follows the shipped route.

## Track 3

- **Flagsmith is the experiment engine.** A multivariate flag assigns the variant, Experimentation computes the result, and the flag rolls out the winner. xp wraps the command and sends measured outcomes.
- **Teams can reuse it.** `xp connect` guides project and environment selection by name and generates a CircleCI step. The GitHub Action can write the verdict into a job summary. [CircleCI config](.circleci/config.yml) | [GitHub Action](action.yml)
- **Agents can use it too.** Flagsmith can select a read tool, a retry strategy, or an overlay such as `AGENTS.md`. [Agent toolchain recipe](exp/toolchain/README.md)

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

## Connect your team's Flagsmith

After [installing xp](#install), then run this from the root of the team project:

```sh
xp connect ci_tests --vars workers=1,4 -- node --test '--test-concurrency={{workers|1}}'
```

Enter the Flagsmith URL and a project-capable admin key, then select a project and environment by name. xp saves a local Git-ignored configuration, creates and starts the experiment, and prints a CircleCI step with your command. Copy the environment SDK key to the CI project's `XP_ENV_KEY` secret. The generated test step uses only that key. Use `xp results ci_tests --wait` and `xp ship` locally once enough measurements arrive.

The same workflow was exercised locally with a self-hosted Flagsmith environment key. The [CircleCI config](.circleci/config.yml) is available for hosted use. The recorded verification is local.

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

The [xp demo workflow](.github/workflows/xp-demo.yml) is configured to start self-hosted Flagsmith and use two byte budgets to exercise blocked and successful rollouts. GitHub billing blocked the hosted run for this repository. The local quickstart above is the verified path.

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
