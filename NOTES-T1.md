T1 core (units, variant, runner) complete. All 62 tests pass.

Built:
- src/units.mjs: sha16, resolveUnit (run/machine/branch/repo/custom) with identity format xp-<kind>-<sha16>
- src/variant.mjs: parseVariant (JSON string → document, env/vars/args/files/unknownKeys, type coercion, path validation) and applyVariant (placeholder replacement with defaults, args append, file abs paths)
- src/runner.mjs: runCommand (spawn with shell/Windows logic, files overlay restore, metrics via regex last-match + metricsFile merge, durationMs, exit codes 127/128+sig), quoteWindowsArg, resolveWindowsCommand

Deviations:
- JSON array/string in parseVariant uses JSON.stringify for vars.value (spec says "value" but doesn't specify format)
- Missing binary exit code 1 on Windows shell is accepted alongside 127

Gaps:
- Git remote parsing not exercised (no git in test env)
- Signal handling tests are minimal

## Round 1
- Fixed: SIGINT/SIGTERM handlers now ignore signals during child run so child receives them, then restore previous handlers on close (SPEC 4.3)