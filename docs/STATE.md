# xp prototype: state

Updated 24 Nov 2026, evening, by the planner. This file is the restart point; keep it under 60 lines.

## Goal
- Toggle Wars Track 3 entry: `xp run <flag> -- <cmd>` runs any command as a Flagsmith experiment.
- The KEEP/KILL rule was pre-registered in SPEC.md before any data. Do not change it after seeing results.

## Status
| Part | Owner | State | Evidence |
|---|---|---|---|
| T1 units, variant, runner | Hermes, nemotron-3-ultra | agent finished in 12.5 min | planner re-ran its tests: 62/62 pass; review pending |
| T2 Flagsmith client, admin client, mock server | Hermes, minimax-m3.1-flash | agent finished in 20.4 min | gate pending |
| T3 CLI | Hermes, nemotron-3-ultra | running | - |
| T4 drift, build and fleet scripts | Hermes, nemotron-3.5-super-vl | running | - |
| T5 agent experiments | Hermes, minimax-m3.1-flash | running | - |
| Integration: merge, end-to-end test on the mock server | planner | not started | - |
| Real runs: overhead, K1, K2, K3 | planner only (holds the credentials) | not started | - |

## Verified facts (details in docs/FLAGSMITH-FACTS.md)
- Flagsmith reports inference only at 50 or more identities per arm, so K2 needs at least 50 agent runs per arm.
- SDK 12.6.0: `trackEvent(name, { value })`. Passing an object first throws.

## Workflow (free tools; scripts in D:\t3-wt)
1. Small tasks only: one function or one fix, at most 2 files, with a stated acceptance command. Rules: AGENTS.md.
2. `pipeline.sh`: for each task, review.sh (a different model than the author reviews) -> fix.sh (the author fixes confirmed defects only) -> gate.sh. At most 2 fix rounds.
3. `gate.sh` prints one line per task: tests re-run by the script, file ownership, skipped tests, review status and findings. GREEN or RED.
4. The planner reads only gate lines and the findings of RED tasks, then merges GREEN branches.
5. `review.sh` switches to the CodeRabbit CLI automatically once it is installed and signed in. The agent was not allowed to install it.

## Next
1. Bring T1-T5 to GREEN through the pipeline.
2. Merge into main, write test/e2e.test.mjs (real modules against the mock server), generate docs/CODEMAP.md.
3. Small tasks for any integration gaps.
4. Real runs with labelled QA data, then the KEEP/KILL memo.
