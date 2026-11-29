#!/usr/bin/env node
// exp/drift/run-xp.mjs - Run `xp run <flag>` N times sequentially under load
// Starts load.mjs, then runs xp run <flag> N times, one after another, appending
// to --log-json (default out/xp.jsonl). --dry-run prints the plan and runs nothing.
import { spawn } from 'node:child_process';
import { mkdirSync } from 'node:fs';
import { cpus } from 'node:os';
import { dirname, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const SCRIPT_DIR = dirname(fileURLToPath(import.meta.url));
const REPO_ROOT = resolve(SCRIPT_DIR, '..', '..');
const XP_CLI = resolve(REPO_ROOT, 'bin/xp.mjs');
const LOAD = resolve(SCRIPT_DIR, 'load.mjs');
const BENCH = resolve(SCRIPT_DIR, 'bench.mjs');
const OUT_DIR = resolve(SCRIPT_DIR, 'out');
const XP_JSONL = resolve(OUT_DIR, 'xp.jsonl');

function parseArgs(argv) {
  const o = {};
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === '--dry-run') { o.dryRun = true; continue; }
    if (a === '--runs') { o.runs = Number(argv[++i]); continue; }
    if (a === '--flag') { o.flag = argv[++i]; continue; }
    if (a === '--log-json') { o.logJson = argv[++i]; continue; }
    if (a === '--step-s') { o.stepS = Number(argv[++i]); continue; }
    if (a === '--max') { o.max = Number(argv[++i]); continue; }
    if (a === '--duration-s') { o.durationS = Number(argv[++i]); continue; }
  }
  return o;
}

async function runXpOnce(flag, node, logPath) {
  return new Promise((resolve) => {
    const proc = spawn(process.execPath, [
      XP_CLI, 'run', flag, '--unit', 'run', '--log-json', logPath, '--', node, BENCH,
    ], { stdio: 'inherit' });
    proc.on('error', () => resolve(127));
    proc.on('close', (code) => resolve(code === null ? 1 : code));
  });
}

async function main(argv) {
  const o = parseArgs(argv);
  const dryRun = !!o.dryRun;
  const runs = Number.isFinite(o.runs) ? o.runs : 5;
  const flag = o.flag || 'xp_drift';
  const node = process.execPath;
  const logPath = o.logJson ? resolve(o.logJson) : XP_JSONL;

  if (!dryRun) {
    mkdirSync(dirname(logPath), { recursive: true });
  }

  const xpCmd = `node ${XP_CLI} run ${flag} --unit run --log-json ${logPath} -- ${node} ${BENCH}`;

  if (dryRun) {
    console.log('[dry-run] would start: node load.mjs (background load)');
    console.log(`[dry-run] would run (x${runs}): ${xpCmd}`);
    console.log(`[dry-run] would append to: ${logPath}`);
    return 0;
  }

  const loadProc = spawn(process.execPath, [
    LOAD, '--step-s', String(o.stepS ?? 1),
    '--max', String(o.max ?? Math.max(1, cpus().length - 2)),
    '--duration-s', String(o.durationS ?? 60),
  ], { stdio: 'inherit' });
  const loadDone = new Promise((r) => loadProc.on('close', r)); // listen before the runs: load may end first

  let overall = 0;
  try {
    for (let i = 0; i < runs; i++) {
      const code = await runXpOnce(flag, node, logPath);
      if (code !== 0) overall = code;
    }
    await loadDone;
  } finally {
    try { loadProc.kill(); } catch {}
  }

  return overall === 0 ? 0 : 1;
}

const IS_MAIN = import.meta.url === pathToFileURL(process.argv[1]).href;
if (IS_MAIN) {
  const code = await main(process.argv.slice(2));
  process.exitCode = code;
}

export { main, parseArgs, XP_CLI, XP_JSONL, BENCH };
