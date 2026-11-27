# T5 Round 1 Fix Notes

## Round 1
- Fixed: task fixtures fail on stubs / pass with .solution — child `node --test` inherited `NODE_TEST_*` env, skipping tests; stripped those vars
- Fixed: runTask with fake-fail fails and writes metrics — same root cause (nested test runner returned exit 0 without running tests)
- Fixed: runTask --dry-run ran tests and returned stub failure — dry-run now returns early without executing tests

## Round 2
- Fixed: support.mjs SIGKILL guard now tracks `closed` on close/error instead of `child.killed`
- Fixed: run-task.mjs imports `spawnProcess` so the real-agent path assigns `result` before cleanup
- Fixed: run-task.mjs copies `process.cwd()/AGENTS.md` by default, treating missing file as optional
- Fixed: loop.mjs resolves one metrics path and passes it to both xp and run-task
- Fixed: loop.mjs uses the real agent by default; `--fake-agent` keeps fake agents behind QA option
- Fixed: loop.mjs continues collecting runs after `task_success: 0`, stopping only on execution errors

Acceptance: `node --test exp/agent/loop.test.mjs exp/agent/make-flag-values.test.mjs exp/agent/run-task.test.mjs` — pass (10/10).
