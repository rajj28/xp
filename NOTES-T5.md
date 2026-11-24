# T5 Round 1 Fix Notes

## Round 1
- Fixed: task fixtures fail on stubs / pass with .solution — child `node --test` inherited `NODE_TEST_*` env, skipping tests; stripped those vars
- Fixed: runTask with fake-fail fails and writes metrics — same root cause (nested test runner returned exit 0 without running tests)
- Fixed: runTask --dry-run ran tests and returned stub failure — dry-run now returns early without executing tests

Acceptance: `node --test exp/agent/loop.test.mjs exp/agent/make-flag-values.test.mjs exp/agent/run-task.test.mjs` — pass (10/10).
