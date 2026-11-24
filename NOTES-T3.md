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

## Round 1
- Fixed: Send metricId in experiment payload (cli.mjs) - changed `id` to `metricId` in metric objects
- Fixed: Validate complete init request before creating resources (cli.mjs) - added validation for variants, metrics, and split percentages before any resource creation
- Fixed: Keep valid results visible when metric has no variants (format.mjs) - guard against undefined metric.variants
- Fixed: Reject missing or invalid variant percentages (cli.mjs) - validated percentages earlier in the flow with proper checks
- Fixed: Preserve /api/ when deriving events URL (config.mjs) - updated regex to only strip version suffix (/vN/), preserving /api/
- Fixed: Validate metric regexes before recording exposure (cli.mjs) - added try/catch for regex compilation in run command
- Fixed: Pass full variant JSON to createMvOption - split at first = only (cli.mjs) - use indexOf to split only on first =
- Fixed: Reject unknown run options - strict parsing (cli.mjs) - enabled strict mode and check for unknown positionals
- Fixed: init variant validation splits at first = only (cli.mjs:425) - changed from split('=',2) to indexOf('=') to handle JSON values containing =