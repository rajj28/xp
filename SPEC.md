# xp: run any command as a Flagsmith experiment (prototype spec v1)

Status: half-day prototype that decides KEEP or KILL. Planner: Claude. Builders: 5 Hermes agents (T1 to T5), each in its own git worktree.

## 0. What it is
`xp run <flag> -- <command>` asks self-hosted Flagsmith which configuration this run gets. It applies that configuration (env vars, extra args, `{{placeholders}}`, files), runs the command, and sends duration, success and custom metrics to Flagsmith Experimentation.
- `xp results <flag>` shows lift, confidence interval and chance to win.
- `xp ship <flag> <variant>` rolls the winner out through the same flag. Every machine that runs `xp run` then gets it, with no repo edits.
- It works for builds, test runs, benchmarks and AI coding-agent runs.

## 1. Rules for every agent (non-negotiable)
1. Node >= 20, ES modules (`.mjs`), plain JavaScript with JSDoc, no build step.
2. No new dependencies. Use only Node built-ins, plus `@flagsmith/flagsmith` (12.6.0) and only inside `src/flagsmith.mjs`. Do NOT edit package.json.
3. Edit only the files your task owns (section 3). If you need another module, code against its interface in section 4; never implement it yourself.
4. Tests use `node:test` and `node:assert/strict`.
   - No network, except 127.0.0.1 servers the test itself starts.
   - They must pass on Windows and Linux and take under 60 s.
   - Run them with `node --test <your test files>`.
5. Stay inside this directory (exception: T4 and T5 may write under the directory in env `XP_EXP_DIR`, default `D:\t3-exp`).
   - Never read files outside it, never print environment variables, never use real credentials.
   - Never run git commands that change history or branches.
6. Child processes must work on Windows. In tests, run node through `process.execPath`. No bash-only syntax.
7. Never fabricate results. Anything simulated or generated must say so in a header comment and in its output.
8. Done = your tests pass AND `NOTES-<task>.md` exists (at most 15 lines: what you built, deviations from this spec, known gaps). End with a one-paragraph summary.

## 2. Concepts
- **Flag:** a Flagsmith multivariate feature. The control value and every variant value are *variant documents* (4.2), stored as JSON strings.
- **Unit** (what gets randomised):
  - `run`: a fresh random id per invocation, so assignment is random and interleaved in time;
  - `machine`, `branch` or `repo`;
  - or an explicit `--unit-id <id>`.
- **Identity:** `xp-<kind>-<sha16>`, where sha16 = the first 16 hex chars of sha256. `run` uses a transient identity; all others are persistent.
- **Events** (names are exact):
  - an exposure when the run starts, only if the identity is in the experiment;
  - after the command, `<flag>.duration_ms` with value = milliseconds;
  - `<flag>.success` (no value), only if the exit code is 0;
  - `<flag>.<name>` with a value, for every custom metric.
- **Fail-open:** this covers three cases: Flagsmith doesn't answer within the timeout, the variant is invalid, or the flag is missing. In each case xp:
  - runs the command unchanged;
  - prints one `[xp]` warning to stderr;
  - sends nothing;
  - still returns the command's exit code.

## 3. File ownership
| Task | Owns |
|---|---|
| T1 | src/units.mjs, src/variant.mjs, src/runner.mjs, test/units.test.mjs, test/variant.test.mjs, test/runner.test.mjs, NOTES-T1.md |
| T2 | src/flagsmith.mjs, src/admin.mjs, test/flagsmith.test.mjs, test/admin.test.mjs, test/helpers/mock-flagsmith.mjs, NOTES-T2.md |
| T3 | bin/xp.mjs, src/cli.mjs, src/config.mjs, src/format.mjs, test/cli.test.mjs, NOTES-T3.md |
| T4 | exp/drift/**, exp/build/**, exp/fleet/**, NOTES-T4.md |
| T5 | exp/agent/**, NOTES-T5.md |

## 4. Interfaces (exact; other tasks code against these)

### 4.1 src/units.mjs (T1)
```js
export function sha16(str) // first 16 hex chars of sha256(str)
/** @param {'run'|'machine'|'branch'|'repo'} kind
 *  @param {{ unitId?: string, cwd?: string, env?: Record<string,string> }} [opts]
 *  @returns {{ identifier: string, transient: boolean, kind: string, source: string }} */
export function resolveUnit(kind, opts = {})
```
- **`unitId` given:** `xp-custom-<sha16(unitId)>`, kind `custom`, transient false.
- **`run`:** `xp-run-<sha16(crypto.randomUUID())>`, transient true.
- **`machine`:** value `os.hostname() + '|' + os.userInfo().username`.
- **`repo`:** first non-empty of env `GITHUB_REPOSITORY`, then `CI_PROJECT_PATH`, then the normalised `git config --get remote.origin.url` (strip `.git`, lowercase), then `path.resolve(cwd)`.
- **`branch`:** repo value + `#` + the first non-empty of `GITHUB_HEAD_REF`, `GITHUB_REF_NAME`, `CI_COMMIT_REF_NAME`, `git rev-parse --abbrev-ref HEAD`, `unknown`.
- `source` names where the value came from (e.g. `git remote`, `GITHUB_REPOSITORY`).
- Git runs via `execFileSync('git', args, { cwd, stdio: ['ignore', 'pipe', 'ignore'], timeout: 2000 })`. On failure, fall back; never throw.

### 4.2 src/variant.mjs (T1)
A variant document has these keys, all optional:
`{"env":{"NAME":"value"},"args":["--extra"],"vars":{"name":"value"},"files":{"relative/path":"content"}}`
```js
export class VariantError extends Error {}
export function parseVariant(value, { cwd = process.cwd() } = {})
//  -> { env: {}, args: [], vars: {}, files: {}, unknownKeys: [] }
export function applyVariant(cmd, variant, { cwd = process.cwd() } = {})
//  -> { cmd: string[], env: Record<string,string>, files: Array<{ path: string, content: string }>, warnings: string[] }
```
**parseVariant**
- `null`, `undefined` or `''` give an empty variant.
- A string is passed to JSON.parse. If that fails, or the result isn't a plain object, return `{ vars: { value: <the string> } }`.
- `env` and `vars` values: numbers and booleans become strings; anything else throws VariantError.
- `args` must be an array of strings or numbers, else VariantError.
- `files` keys must be relative paths that resolve inside `cwd`: no absolute paths, no `..` escape, else VariantError. Values must be strings.
- Unknown top-level keys are listed in `unknownKeys` (not an error).

**applyVariant**
- Every element of `cmd` gets placeholder replacement:
  - `{{name}}` becomes `vars[name]`;
  - `{{name|default}}` becomes `vars[name]`, or `default` if missing;
  - an unknown placeholder with no default stays unchanged and adds a warning.
- `args` are appended after the replaced cmd.
- `env` is returned as-is; the runner merges it.
- `files` paths become absolute.

### 4.3 src/runner.mjs (T1)
```js
export function quoteWindowsArg(arg)            // for cmd.exe; see below
export function resolveWindowsCommand(name, env) // -> absolute path or null (PATH x PATHEXT search)
export async function runCommand({ cmd, env = {}, cwd = process.cwd(), files = [], metricRules = [], metricsFile = null })
//  -> { exitCode: number, signal: string|null, durationMs: number, metrics: Record<string,number>, warnings: string[] }
```
**Spawning**
- If `cmd` has one element containing whitespace, run it with `shell: true`.
- Otherwise, on POSIX, spawn directly (`shell: false`).
- On Windows, use `resolveWindowsCommand(cmd[0])`:
  - `.exe` or `.com`: spawn directly;
  - `.cmd`, `.bat` or not found: `shell: true`, with every arg passed through `quoteWindowsArg`.
- `quoteWindowsArg` quotes the arg if it is empty or contains whitespace or any of `"&|<>^()!`. Inside the quotes, double every `"`. `%` cannot be escaped reliably: document it as a limitation.
- The child env is `{ ...process.env, ...env }`.

**Files overlay**
- Before spawning, record each file's previous content (or that it was absent). Create parent dirs and write the new content.
- After the child exits, restore the originals and delete the files that were created. Also do this if spawn fails, and on SIGINT/SIGTERM.

**Output and metrics**
- With no `metricRules`, use `stdio: 'inherit'`.
- With `metricRules`, pipe stdout and stderr. Write every chunk through to the parent's stdout/stderr immediately, and keep the last 4 MiB of combined output.
- `metricRules` is `[{ name, regex }]`, where regex is a RegExp or a string compiled with flag `m`. The value is `Number(group 1)` of the LAST match. Drop NaN; no match means no metric.
- `metricsFile`: if it exists after exit, parse it as a JSON object. Keep finite numbers and numeric strings, and merge them in (the file wins over regex). Invalid JSON adds a warning.

**Timing and exit code**
- `durationMs` = `performance.now()` from just before spawn to the child's `close` event, rounded to 0.1 ms.
- `exitCode` is the child's code. If the child was killed by a signal: `128 + os.constants.signals[sig]` on POSIX, 1 on Windows. A spawn error (ENOENT) gives 127 plus a warning.
- While the child runs, ignore SIGINT/SIGTERM in this process (the child receives them); restore the handlers afterwards.
- Never throw because the child failed.

### 4.4 src/flagsmith.mjs (T2): runtime client for `xp run`
```js
export async function evaluate({ apiUrl, eventsUrl, envKey, flag, identity, transient, traits = {}, timeoutMs = 2000 })
//  -> { ok: true, found: boolean, enabled: boolean, value: string|null, variant: string, inExperiment: boolean, session }
//   | { ok: false, error: string }            never throws
export function recordExposure(session, flag, variant)              // never throws
export function recordMetrics(session, flag, metrics, { success })  // never throws
export async function flush(session, { timeoutMs = 3000 } = {})     // -> { ok: boolean, error?: string }, never throws
```
- Load the SDK with a dynamic `import('@flagsmith/flagsmith/isomorphic')` inside `evaluate`, so `xp help` stays fast.
- Use the SDK exactly as `docs/FLAGSMITH-FACTS.md` shows.
- `variant` = `flag.variant`, or `'control'` if absent. `inExperiment` = `!!flag.experiment?.inExperiment`.
- `recordMetrics` sends `<flag>.<name>` with value for every entry, plus `<flag>.success` when `success === true`.
- Timeouts use `Promise.race`.

### 4.5 src/admin.mjs (T2): management client for init/results/ship
```js
export class AdminError extends Error { constructor(status, message) }
export function createAdmin({ apiUrl, masterKey, envKey, projectId, fetchImpl = globalThis.fetch })
// async methods, each throws AdminError on non-2xx:
//  createFeature({ name, initialValue, description }) -> feature
//  createMvOption({ featureId, value, key }) -> option
//  createMetric({ name, event, aggregation, direction, description }) -> metric   (aggregation: mean|sum|count|occurrence, direction: up|down)
//  createExperiment({ featureId, name, hypothesis, metrics: [{ metricId, expectedDirection }], controlValue, options: [{ optionId, percentage }] }) -> experiment
//  startExperiment(id); pauseExperiment(id)
//  findExperimentByFlag(flagName) -> experiment|null   (prefer status running, else newest)
//  refreshResults(id); getResults(id); getExposures(id)
//  completeExperiment(id, { decision: 'ship'|'keep_control', variant }) -> experiment
```
- Send `Authorization: Api-Key <masterKey>` with JSON bodies. `apiUrl` ends with `/api/v1/`.
- Exact paths, bodies and enums are in `docs/FLAGSMITH-FACTS.md`.

### 4.6 src/config.mjs (T3)
`export function loadConfig(env = process.env, cwd = process.cwd())` returns `{ apiUrl, eventsUrl, envKey, masterKey, projectId, timeoutMs }`.

| Env var | Meaning |
|---|---|
| `XP_API_URL` | Default `http://localhost:8000/api/v1/`; always ends with `/` |
| `XP_EVENTS_URL` | Default: apiUrl with the trailing `v1/` removed |
| `XP_ENV_KEY` | Environment key |
| `XP_MASTER_KEY` | Master API key |
| `XP_PROJECT_ID` | Project id |
| `XP_TIMEOUT_MS` | Default 2000 |

- An optional `xp.config.json` in cwd can set the same keys in camelCase; env vars win.
- Keys are never printed. Mask them as the first 4 chars plus `…`.

### 4.7 src/cli.mjs + bin/xp.mjs (T3)
`export async function main(argv, deps)` returns the exit code. bin/xp.mjs runs `process.exitCode = await main(process.argv.slice(2))`.
`deps` defaults to the real modules. Tests inject fakes: `{ units, variant, runner, flagsmith, admin, config, stdout, stderr, now }`.
Argument parsing uses `node:util` `parseArgs`. Everything after the first `--` is the command, verbatim.

**1. `xp run`**
```
xp run <flag> [--unit run|machine|branch|repo] [--unit-id ID] [--metric NAME=REGEX]... [--metrics-file PATH] [--trait KEY=VALUE]... [--log-json PATH] [--dry-run] [--verbose] -- <command...>
```
Steps:
1. Load config, resolve the unit (default `run`), then call `evaluate`. Traits always include `xp_os=process.platform` and `xp_ci=String(!!env.CI)`.
2. Fail-open cases (2.3): `ok:false`, flag not found or disabled, or VariantError. Run with the empty variant and send no events. Print `[xp] <flag>: <reason>, running control` to stderr, except when the flag exists but is disabled.
3. Otherwise run `parseVariant(value)`, then `applyVariant(cmd, ...)`.
4. If `inExperiment`, call `recordExposure` BEFORE the command starts.
5. Call `runCommand`. If `inExperiment`, call `recordMetrics(session, flag, { duration_ms, ...metrics }, { success: exitCode === 0 })`, then `flush`.
6. `--log-json PATH` appends one JSON line per run: `{ ts, flag, unitKind, identifier, variant, inExperiment, failOpen, exitCode, durationMs, metrics, overheadMs }`.
7. `--verbose` prints `[xp] <flag> unit=<kind> variant=<key> inExperiment=<bool> exit=<code> duration=<ms>ms overhead=<ms>ms` to stderr. Overhead = total xp wall time minus durationMs.
8. `--dry-run` prints the variant and the final command, runs nothing, and exits 0.
9. The exit code is ALWAYS the command's exit code.

**2. `xp init`**
```
xp init <flag> --control JSON --variant KEY=JSON [--variant ...] [--metric NAME:AGG:DIR]... [--hypothesis TEXT] [--split N,N,...] [--start]
```
- Always creates the metrics `duration_ms:mean:down` and `success:occurrence:up`, plus every `--metric`. Event names are `<flag>.<NAME>`.
- The default split is equal across variants; control gets the remainder.
- Prints the created ids.

**3. `xp results`**
```
xp results <flag> [--refresh] [--json]
```
Refresh if asked, then `getResults`. Print the table from 4.8; `--json` prints the raw JSON instead.

**4. `xp ship`**
```
xp ship <flag> <variantKey|control>
```
Calls `completeExperiment`, then prints which value every unit now gets.

**5. Help and errors.** `xp help` or an unknown command prints usage and exits 2. Bad arguments also exit 2.

### 4.8 src/format.mjs (T3)
`formatResults(results)` returns a string.
- **One row per variant:** key, n, conversions or mean, lift vs control, CI, chance to win.
- **Then one statistics line:** winner, significant, p-value, recommendation, sample_size_warning.
- Tolerate missing fields by printing `-`. The real result shape is in `docs/FLAGSMITH-FACTS.md`.

## 5. Task briefs

### T1: core (units, variants, runner)
Implement 4.1 to 4.3. The tests must cover:
- **Identity:** format, `machine` stable across two calls, two `run` calls different.
- **parseVariant:** every rule in 4.2.
- **Placeholders:** with and without defaults, and the unknown-placeholder warning.
- **Path escape:** rejected.
- **Exit codes:** passthrough for 0 and 3 (`[process.execPath, '-e', 'process.exit(3)']`).
- **Metrics:** regex extraction (last match wins); the metrics file merges and wins.
- **Files overlay:** an existing file is restored and a created file is deleted, including when the child fails.
- **Environment:** env reaches the child.
- **Timing and spawn errors:** durationMs > 0; a missing binary gives 127.
- **Windows helpers:** quoteWindowsArg cases, and resolveWindowsCommand finds `node`.

### T2: Flagsmith runtime client and admin client
Implement 4.4 and 4.5 from `docs/FLAGSMITH-FACTS.md`.

`test/helpers/mock-flagsmith.mjs` exports `startMock({ flags, delayMs })`, which resolves to `{ apiUrl, eventsUrl, requests, close }`:
- It is a 127.0.0.1:0 HTTP server.
- It serves the SDK's flag endpoint with configurable flags (value, variant, inExperiment).
- It accepts SDK event posts and the admin endpoints.
- It records every request as `{ method, path, headers, body }`.
- Importing it must not start anything.
- Find the exact SDK request shapes by logging what the SDK sends to the mock. Don't guess.

The tests must cover:
- `evaluate` returns value, variant and inExperiment.
- With a delayed mock, it returns `ok:false` within `timeoutMs + 300` ms.
- An unreachable port gives `ok:false`.
- After `flush`, the exposure and metric events reach the mock with the exact names and values.
- Every admin method hits the exact path, method, body and `Api-Key` header.
- A 4xx response throws AdminError.

### T3: CLI
Implement 4.6 to 4.8 and bin/xp.mjs, tested with injected fakes only. T1 and T2 code is NOT in your worktree, so import their modules lazily inside the default deps.

The tests must cover:
- **Exit codes:** passthrough.
- **Fail-open:** for each of the three cases, runCommand gets the empty variant, there are no record calls, and the warning is printed.
- **Not in experiment:** inExperiment false sends no events.
- **In experiment:** the exposure comes before runCommand, and the metrics after it include duration_ms, then success.
- **Argument handling:** `--` keeps args with spaces and `{{placeholders}}` intact.
- **`--log-json`:** writes a valid line.
- **`init`:** makes the right admin calls with an equal split.
- **`results`:** the formatter survives missing fields.
- **`ship`:** calls completeExperiment.
- **Usage errors:** exit 2.
- **Secrets:** keys never appear in output.

### T4: drift test, build experiment, fleet runner (scripts the planner will run for real)
Call the CLI as `node <repo>/bin/xp.mjs`, resolving the path from `import.meta.url`.

Every script must support `--dry-run`, which prints the planned commands and touches neither Flagsmith nor hyperfine. Raw data goes to `out/` under the script's folder (git-ignored). Analysis is computed only from raw data.

**(a) `exp/drift/` (K1, A/A drift test)**
- `bench.mjs`: a fixed CPU workload (sha256 loop, fixed iterations, about 300 to 600 ms); prints `work_ms=<n>`.
- `load.mjs`: LABELLED QA background load. It adds one busy worker every `--step-s` seconds up to `--max` (default cpus - 2) and stops after `--duration-s`.
- `run-hyperfine.mjs`: starts load.mjs, then runs `<HYPERFINE> --runs N --export-json out/hf.json -n A "<node> bench.mjs" -n B "<node> bench.mjs"`. `HYPERFINE` comes from env, default `hyperfine`.
- `run-xp.mjs`: starts the same load, then runs `xp run <flag> --unit run --log-json out/xp.jsonl -- <node> bench.mjs` N times, one after another.
- `analyze.mjs`: reads hf.json and/or xp.jsonl. For each, it reports:
  - the difference of means, B vs A (or variant vs control), with a Welch 95% CI;
  - the Spearman correlation between run order and duration (the drift);
  - the output as a markdown table.
  - Its unit tests use synthetic inputs, labelled as such.
- `overhead.mjs`: N interleaved pairs of `node -e 0` vs `xp run <flag> -- node -e 0`; reports the median and p90 overhead. Mode `--offline` points XP_API_URL at a closed port, to measure the fail-open overhead.

**(b) `exp/build/` (a real build/test experiment)**
- `setup.mjs` clones ONE small real public repo into `XP_EXP_DIR/build-repo`, at a pinned commit SHA, and installs it. The repo must:
  - be MIT/Apache licensed;
  - use Vitest;
  - finish `npm ci` + `npx vitest run` on Windows in under 60 s.
- Record the repo URL and SHA in NOTES-T4.md.
- `flag-values.json`: control `{"vars":{"vitest_args":""}}` versus 1 to 2 real variants of Vitest knobs. Examples: `--pool=threads`, `--no-isolate`, `--maxWorkers=50%`. Use `vars` or `args`.
- `run.mjs --runs N --flag F` loops `xp run F --unit run --log-json out/build.jsonl -- npx vitest run`, with the variant knobs applied.

**(c) `exp/fleet/run-docker.mjs` (K3)**
- Runs the same `xp run` inside a throwaway `docker run --rm` node:22 container, with this repo and the build repo mounted.
- In the container: `XP_API_URL=http://host.docker.internal:<port>/api/v1/`, and XP_ENV_KEY is passed through from the parent env (never printed).
- It appends to `out/fleet.jsonl` and must NOT touch any existing container.

Tests: analyze.mjs, plus argument parsing / `--dry-run` for every script.

### T5: AI-agent experiments (what coding agents see)
The question: does the instruction file an agent reads (AGENTS.md) change its task success or token use? xp's `files` overlay swaps AGENTS.md per run.
- `exp/agent/tasks/<id>/`: 8 small coding tasks. They are GENERATED QA FIXTURES and must say so in each `task.md`. Each task has:
  - `task.md`, the agent prompt;
  - `src/` stubs;
  - `test/*.test.mjs` (node:test), which fails on the stubs;
  - `.solution/`, the reference files.

  Requirements:
  - Each must be solvable in a few agent steps.
  - Two or three tasks contain a project convention that is only stated in the conventions AGENTS.md. Examples: "the tests are run with `node --test`; do not install packages"; "all exports are named, never default".
- `variants/control.AGENTS.md` is a minimal file. `variants/conventions.AGENTS.md` adds the conventions plus "run the tests before you finish".
- `make-flag-values.mjs` prints the control and variant documents, which embed the AGENTS.md content under `files.AGENTS.md`, ready for `xp init`.
- **`run-task.mjs <taskId> [--agent hermes|fake-pass|fake-fail] [--model M] [--timeout-s 900]`:**
  1. Copies the task (without `.solution/`) into a fresh `XP_EXP_DIR/agent-runs/<uuid>`.
  2. Copies `./AGENTS.md` from cwd, if present. xp's overlay controls this file.
  3. Runs the agent with cwd = workspace. The default command template is `hermes -z <task.md text> --provider nvidia -m <model> -t file,terminal --usage-file <ws>/usage.json`; env `XP_AGENT_CMD` can override it.
  4. Runs `node --test` in the workspace.
  5. Writes `--metrics-file` (default `.xp-metrics.json` in cwd) with `{ task_success: 1|0, tokens: <total from usage.json if present>, agent_exit, agent_s }`.
  6. Exits 0 if the tests pass, else 1.
- **`loop.mjs --runs N --flag F [--tasks a,b]`:** runs `xp run F --unit run --metrics-file .xp-metrics.json --log-json out/agent.jsonl -- node exp/agent/run-task.mjs <task>` sequentially, round-robin over the tasks.
- **Tests:**
  - every fixture fails on its stubs and passes once `.solution/` is copied over (in a temp dir);
  - run-task works with `fake-pass` and `fake-fail`;
  - make-flag-values outputs valid documents.

## 6. Not in scope for the prototype
No UI, no npm publishing, no auth flows, no retries beyond the timeouts above, no Docker image for xp itself.

## 7. Pre-registered KEEP/KILL rule

Committed before any measurement against a real Flagsmith server; the commit that adds this section is the pre-registration. Runs against the mock server (test/helpers/mock-flagsmith.mjs) are simulated and count toward nothing. The memo reports the outcome whichever way it falls.

| Check | Passes when |
|---|---|
| Overhead | The median of at least 30 interleaved pairs (xp-wrapped minus direct) is at most 300 ms, against the local Flagsmith, with warm-up runs discarded. |
| K1 (A/A drift) | Under the same load ramp, hyperfine's B-A Welch 95% CI excludes 0 while xp's interleaved CI includes 0. |
| K2 (agent context) | Flagsmith records at least 50 exposures per arm, and its inference for `task_success` is non-null. |
| K3 (ship) | After `xp ship`, a Windows run and a Docker run both get the winning variant, and `git status` is clean afterwards. |

**KEEP** = Overhead AND K2 AND K3 AND (K1 OR at least 3 command-backed README rows). Otherwise **KILL**.

A command-backed row names the exact command that produced it and the raw output file it was computed from.
