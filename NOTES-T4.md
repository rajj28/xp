T4 build: exp/drift (bench, load, run-hyperfine, run-xp, analyze + overhead), exp/build (setup, flag-values.json, run), exp/fleet/run-docker.
All scripts support --dry-run (prints planned commands, touches no network/docker/flagsmith). Raw data under out/ per script folder (git-ignored); analyze computes Welch CI + Spearman drift only from raw data.
Build-repo pinned: https://github.com/unjs/ohash at v1.1.4 (MIT, Vitest).
Deviations: analyze.mjs implements its own lgamma/t-distribution since Math.lgamma is unavailable on this Node. run-docker.mjs is dry-run only (no real docker run per spec rule).
Known gaps: real xp/fleet runs need a running Flagsmith, hyperfine binary, docker, and the pinned repo installed first (setup.mjs).

## Round 1
- bin/xp.mjs missing (run/run-xp/overhead/run-docker): rejected — T3-owned CLI not in T4 worktree, 'xp' not installed, dry-run tests don't spawn it.
- flag-values.json vitest_args vs run.mjs placeholder: fixed — added '{{vitest_args}}' to COMMAND so variant knobs are applied.
- run-hyperfine single-string arg: rejected — hfArgs already builds separate args; reviewer finding not real.
- analyze.mjs hyperfine seconds labelled ms: fixed — multiply hyperfine times by 1000 in toMarkdown.
