# STATE: read this first (updated 2026-11-24)

Where the xp prototype stands. Interfaces: SPEC.md. Reasons: docs/DECISIONS.md. Flagsmith behaviour: docs/FLAGSMITH-FACTS.md.

## Tasks
| Task | State | Evidence |
|---|---|---|
| T1 units/variant/runner | GREEN, merged to main | 62/62 tests; review (minimax via Hermes) 0 findings |
| T2 Flagsmith client/admin | GREEN, merged to main | 18/18 tests; review (nemotron-ultra via Hermes) 0 findings |
| T3 CLI | needs review | 32/32 tests against the real T1/T2 modules; its out-of-scope stand-in copies of T1/T2 files were deleted; last Hermes review timed out (25 min) |
| T4 drift/build/fleet | RED | review r0: 7 major, 1 minor; fix round 1 stopped by a low-memory kill, partial edits committed (4abd769); 16/16 tests |
| T5 agent experiment | not reviewed | last gate: own tests 8/10; fixture tests in exp/agent/tasks/ fail by design and are excluded |

## Main branch
- main = scaffold + T1 + T2. `node --test test/*.test.mjs` gives 80/80.
- Needs `@flagsmith/flagsmith` 12.6.0 (package.json). Locally, proto/node_modules is a junction to D:/t3-wt/node_modules (C: is short on space).

## Workflow (lives in D:/t3-wt, not in this repo)
- swarm.sh (finished) wrote T1-T5 in worktrees D:/t3-wt/T1..T5 (branches agent/T1..T5).
- pipeline.sh [T...]: per task, review, then up to 2 rounds of fix and re-review, then gate. Summary: logs/pipeline-summary.txt. MAXJ=2 tasks at a time.
- review.sh: CodeRabbit CLI first (context = task brief + SPEC section 4, at most 11 KB, because CodeRabbit caps context at 16 KiB); falls back to a Hermes reviewer on a different model than the author.
- gate.sh: GREEN only with all tests passing, files inside the task's ownership, no skipped tests, review ok with 0 critical/major, and no unexplained test edits.
- Claude Code stops background shells when RAM runs low; this has stopped the pipeline twice. Restart only when the user says so.

## Next
1. Pipeline for T3 T4 T5; merge GREEN branches.
2. e2e test (real modules + mock Flagsmith): exit-code passthrough, exposure and duration events, fail-open, overhead.
3. Real Flagsmith runs: overhead, K1, K2 (at least 50 runs per arm), K3, then the KEEP/KILL memo under the pre-registered rule.
