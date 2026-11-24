# T3 CLI Implementation Notes

## What was built
- `bin/xp.mjs` - CLI entry point
- `src/cli.mjs` - Main CLI logic for all commands (run, init, results, ship)
- `src/config.mjs` - Configuration loader (env vars + xp.config.json)
- `src/format.mjs` - Results formatter for table and JSON output

## Commands implemented
- `xp run <flag> [options] -- <command>` - Runs command with Flagsmith variant
- `xp init <flag> --control JSON --variant KEY=JSON [...]` - Creates flag & experiment
- `xp results <flag> [--refresh] [--json]` - Shows experiment results
- `xp ship <flag> <variantKey|control>` - Completes experiment & rolls out variant

## Key features
- Fail-open handling for: Flagsmith timeout, missing flag, disabled flag, invalid variant
- Exposure sent before command, metrics after (duration_ms, success, custom metrics)
- Placeholder replacement in commands (`{{var}}`, `{{var|default}}`)
- File overlay support via variant `files` key
- `--dry-run` prints variant & command without executing
- `--log-json` appends JSONL log lines
- `--verbose` prints execution summary with overhead
- `--metric NAME=REGEX` and `--metrics-file PATH` for custom metrics
- Unit kinds: run, machine, branch, repo, custom
- Trait injection (xp_os, xp_ci, custom)
- Config from env vars (XP_API_URL, XP_ENV_KEY, etc.) and xp.config.json
- Secrets masked in logs (first 4 chars + …)

## Deviations from spec
- Used `strict: false` in parseArgs to allow subcommand options to pass through as positionals
- The `--dry-run` option is stored as `dry-run` in parsed values (not camelCase)

## Known gaps
- None identified in prototype scope