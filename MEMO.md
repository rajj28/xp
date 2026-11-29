# KEEP/KILL memo: xp

**Decision: KEEP.** All four gates of the rule we wrote down before any experiment ran (SPEC.md section 7) passed on real runs against a self-hosted Flagsmith 2.295.2.

## The rule (pre-registered, unchanged)

KEEP = Overhead AND K2 AND K3 AND (K1 OR at least 3 command-backed README rows). Otherwise KILL.

| Gate | Pass condition (SPEC.md 7) | Result | Raw data |
|---|---|---|---|
| Overhead | median of at least 30 interleaved pairs (xp minus direct) at most 300 ms, warm-ups discarded | **PASS**: 200.7 ms under load and 204.2 ms quiet (n = 60 each; p90 225.4 / 223.5 ms) | `results/overhead/`, `results/overhead-real-underload-*.json` |
| K1 (A/A drift) | under the same load ramp, hyperfine's B-A 95% CI excludes 0 while xp's interleaved CI includes 0 | **PASS**: hyperfine +108.9 ms [79.9, 137.9]; xp -2.7 ms [-53.4, 48] | `results/k1/` |
| K2 (agent context) | at least 50 exposures per arm and a non-null Flagsmith inference for `task_success` | **PASS**: n = 61 control / 79 conventions; inference non-null (lift 0, both arms solved every task) | `results/k2/` |
| K3 (ship) | after `xp ship`, a Windows run and a Docker run both get the winner and `git status` is clean | **PASS**: 10/10 Windows and 10/10 Docker runs got `conventions`; repo clean | `results/k3/` |

The machine-readable verdict is `results/verdict.json`; the run log is `results/SUMMARY.txt`, written by `exp/finish/finish.sh`.

## What we learned beyond the gates

- **Back-to-back benchmarks lie under drifting load; interleaving fixes it.** Two identical commands looked 109 ms apart with hyperfine and identical with xp. This is the core reason to run benchmarks through a flag.
- **Real knob decisions on a real repo:** on unjs/ohash, `--pool=threads` is 1.5% faster (CI [-2.9%, -0.16%]) and `--no-isolate` is 4.3% slower (CI [+3.1%, +5.5%]), from 210 runs.
- **Agent context can be A/B tested like a feature.** Adding a "Project conventions" section to `AGENTS.md` did not change task success (100% in both arms, a ceiling on these tasks) but cut time per task by 12.7% (CI [-24.9%, -0.5%], chance to win 97.9%) and tokens by about 12.5%. Eight small generated tasks and one model: a demonstration of the method, not a general claim.
- **Overhead is about 200 ms per run** against a local Flagsmith, dominated by the identity request. Fine for builds, test suites and agent runs; too much for sub-second inner loops.

## What went wrong, and what we did

- **K2 attempt 1 discarded** (8 runs, flag `xp_agent_ctx`): Hermes ignores the spawn directory, so it never edited the task workspace. Fixed by setting `TERMINAL_CWD`; restarted on a fresh flag with the same parameters. Raw rows kept.
- **Cold Flagsmith cache:** the first identity request after idle took about 2.2 s, beyond xp's 2000 ms default, so a few early runs failed open (logged, dropped from analysis). The agent and ship runs used `XP_TIMEOUT_MS=5000`; the overhead runs used the default.
- **K3 rehearsal** on a scratch flag found that Docker could not load the Flagsmith SDK (not mounted). Fixed before the real K3 run.
- **One build inference line reads FAIL** in the log: our script could not name metric ids. The same data passed after the fix.

None of these changed the rule, a threshold or a metric.

## What KEEP means next

1. Make the cold-start fail-open less likely: a longer first-request timeout, or a cached last-known variant.
2. Harder agent tasks, so `task_success` can move off the ceiling, and more than one model.
3. A published package under a free name (`xp` and `xp-cli` are taken on npm).
