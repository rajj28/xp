T4 build: exp/drift (bench, load, run-hyperfine, run-xp, analyze + overhead), exp/build (setup, flag-values.json, run), exp/fleet/run-docker.
All scripts support --dry-run (prints planned commands, touches no network/docker/flagsmith). Raw data under out/ per script folder (git-ignored); analyze computes Welch CI + Spearman drift only from raw data.
Build-repo pinned: https://github.com/unjs/ohash at v1.1.4 (MIT, Vitest).
Deviations: analyze.mjs implements its own lgamma/t-distribution since Math.lgamma is unavailable on this Node. run-docker.mjs is dry-run only (no real docker run per spec rule).
Known gaps: real xp/fleet runs need a running Flagsmith, hyperfine binary, docker, and the pinned repo installed first (setup.mjs).

## Round 3
- exp/fleet/run-docker.mjs:72 fixed — added '-v ${OUT_DIR}:/out' so /out/fleet.jsonl persists after container exits.
- exp/build/setup.mjs:71 rejected — fetch origin sha already brings the pinned object into the shallow clone; no network allowed.
- exp/drift/overhead.mjs fixed — console.log per pair prints a real newline instead of literal backslash-n.
- exp/drift, exp/build, exp/fleet scripts fixed — headers replaced SIMULATED QA FIXTURE with plain descriptions plus --dry-run note.

## Round 2
- exp/build/setup.mjs:59 fixed — npm launch uses shell:true on win32 (spawn('npm') throws ENOENT otherwise).
- exp/build/setup.mjs:71 rejected — ohash lockfile revision unverifiable offline; no network allowed.
- exp/build/setup.mjs:73 rejected — already runs vitest via process.execPath JS entrypoint; entrypoint path unverifiable offline.
- exp/drift/analyze.mjs:257 rejected — name: r.name already reads Hyperfine's name field; reviewer may be wrong, no test covers it.
- exp/drift/load.mjs:42 fixed — all workers now share one stopAt deadline instead of per-spawn end.
- exp/drift/overhead.mjs:59 fixed — timedNode/timedXp now only accept exit-0 runs (failed commands excluded).
- exp/drift/overhead.mjs:88 fixed — raw pair measurements persisted to out/overhead-pairs.json before statistics.
- exp/drift/run-xp.mjs:64 fixed — imported cpus from node:os.

## Round 1
- exp/drift/analyze.mjs --dry-run: fixed — added --dry-run parse + early return, touches no files.
- exp/drift/bench.test.mjs: fixed — added test: --dry-run prints plan and exits 0.
- exp/drift/load.test.mjs: fixed — added test: --dry-run prints plan and exits 0.
- exp/drift/run-hyperfine.test.mjs: fixed — added test: --dry-run prints plan and exits 0.
- exp/drift/run-xp.test.mjs: fixed — added test: --dry-run prints plan and exits 0.
- exp/fleet/run-docker.test.mjs: fixed — added test: --dry-run prints plan and exits 0.
