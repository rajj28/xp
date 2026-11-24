T4 build: exp/drift (bench, load, run-hyperfine, run-xp, analyze + overhead), exp/build (setup, flag-values.json, run), exp/fleet/run-docker.
All scripts support --dry-run (prints planned commands, touches no network/docker/flagsmith). Raw data under out/ per script folder (git-ignored); analyze computes Welch CI + Spearman drift only from raw data.
Build-repo pinned: https://github.com/unjs/ohash at v1.1.4 (MIT, Vitest).
Deviations: analyze.mjs implements its own lgamma/t-distribution since Math.lgamma is unavailable on this Node. run-docker.mjs is dry-run only (no real docker run per spec rule).
Known gaps: real xp/fleet runs need a running Flagsmith, hyperfine binary, docker, and the pinned repo installed first (setup.mjs).

## Round 1
- exp/drift/analyze.mjs --dry-run: fixed — added --dry-run parse + early return, touches no files.
- exp/drift/bench.test.mjs: fixed — added test: --dry-run prints plan and exits 0.
- exp/drift/load.test.mjs: fixed — added test: --dry-run prints plan and exits 0.
- exp/drift/run-hyperfine.test.mjs: fixed — added test: --dry-run prints plan and exits 0.
- exp/drift/run-xp.test.mjs: fixed — added test: --dry-run prints plan and exits 0.
- exp/fleet/run-docker.test.mjs: fixed — added test: --dry-run prints plan and exits 0.
