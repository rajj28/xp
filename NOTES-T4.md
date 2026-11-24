T4 build: exp/drift (bench, load, run-hyperfine, run-xp, analyze + overhead), exp/build (setup, flag-values.json, run), exp/fleet/run-docker.
All scripts support --dry-run (prints planned commands, touches no network/docker/flagsmith). Raw data under out/ per script folder (git-ignored); analyze computes Welch CI + Spearman drift only from raw data.
Build-repo pinned: https://github.com/unjs/ohash at v1.1.4 (MIT, Vitest).
Deviations: analyze.mjs implements its own lgamma/t-distribution since Math.lgamma is unavailable on this Node. run-docker.mjs is dry-run only (no real docker run per spec rule).
Known gaps: real xp/fleet runs need a running Flagsmith, hyperfine binary, docker, and the pinned repo installed first (setup.mjs).

## Round 1
- analyze.mjs:257 command labels: rejected — r.name set by -n flags; r.command breaks byName.A/B lookup.
- setup.mjs:69 cwd to sh: fixed — pass dir string, not {cwd: dir} object.
- analyze.mjs:309/56: fixed — added hfDrift; log-space Lanczos formula avoids overflow.
- setup.mjs:59/71/15: rejected — spawn resolves .cmd; already uses JS entrypoint; REPO_SHA default not a code defect.
- setup.mjs:65 fetch before checkout: fixed — added git fetch origin <sha> before checkout.
