#!/usr/bin/env node
// exp/drift/overhead.mjs - Measure xp run overhead vs bare node
// SIMULATED QA FIXTURE: runs N interleaved pairs of `node -e 0` vs
// `xp run <flag> -- node -e 0`, then reports median and p90 overhead.
// Mode --offline points XP_API_URL at a closed port to measure fail-open overhead.
// Supports --dry-run. No network unless running for real.
import { spawn } from 'node:child_process';
import { mkdirSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const SCRIPT_DIR = dirname(fileURLToPath(import.meta.url));
const REPO_ROOT = resolve(SCRIPT_DIR, '..', '..');
const XP_CLI = resolve(REPO_ROOT, 'bin/xp.mjs');
const DEFAULT_FLAG = 'xp_overhead';
const OUT_DIR = resolve(SCRIPT_DIR, 'out');

function parseArgs(argv) {
  const o = {};
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === '--dry-run') { o.dryRun = true; continue; }
    if (a === '--n') { o.n = Number(argv[++i]); continue; }
    if (a === '--flag') { o.flag = argv[++i]; continue; }
    if (a === '--offline') { o.offline = true; continue; }
  }
  return o;
}

function median(xs) {
  const s = [...xs].sort((a, b) => a - b);
  const mid = Math.floor(s.length / 2);
  return s.length % 2 ? s[mid] : (s[mid - 1] + s[mid]) / 2;
}

function p90(xs) {
  const s = [...xs].sort((a, b) => a - b);
  const idx = Math.ceil(0.9 * s.length) - 1;
  return s[Math.max(0, idx)];
}

function timedNode() {
  return new Promise((resolve) => {
    const start = performance.now();
    const p = spawn(process.execPath, ['-e', '0'], { stdio: 'ignore' });
    p.on('error', () => resolve(0));
    p.on('close', () => resolve(performance.now() - start));
  });
}

function timedXp(flag, offline) {
  return new Promise((resolve) => {
    const env = { ...process.env };
    if (offline) env.XP_API_URL = 'http://127.0.0.1:1/'; // closed port -> fail-open
    const start = performance.now();
    const p = spawn(process.execPath, [XP_CLI, 'run', flag, '--', process.execPath, '-e', '0'], {
      stdio: 'ignore', env,
    });
    p.on('error', () => resolve(0));
    p.on('close', () => resolve(performance.now() - start));
  });
}

async function main(argv) {
  const o = parseArgs(argv);
  const dryRun = !!o.dryRun;
  const n = Number.isFinite(o.n) ? o.n : 20;
  const flag = o.flag || DEFAULT_FLAG;
  const offline = !!o.offline;

  if (!dryRun) {
    mkdirSync(OUT_DIR, { recursive: true });
  }

  console.log(`Overhead: ${n} interleaved pairs (dry-run=${dryRun}, offline=${offline}, flag=${flag})`);

  if (dryRun) {
    console.log('[dry-run] would run (x' + n + '): node -e 0');
    console.log(`[dry-run] would run (x` + n + `): node ${XP_CLI} run ${flag} -- node -e 0`);
    if (offline) console.log('[dry-run] would set XP_API_URL to a closed port (fail-open)');
    console.log('[dry-run] would report median and p90 overhead (ms)');
    console.log('[dry-run] touched nothing.');
    return 0;
  }

  const overheads = [];
  for (let i = 0; i < n; i++) {
    const base = await timedNode();
    const xp = await timedXp(flag, offline);
    overheads.push(Math.max(0, xp - base));
    process.stdout.write(`pair ${i + 1}/${n} base=${base.toFixed(1)}ms xp=${xp.toFixed(1)}ms overhead=${overheads[i].toFixed(1)}ms\n`);
  }

  const med = median(overheads);
  const p = p90(overheads);
  console.log(`median overhead: ${med.toFixed(1)} ms`);
  console.log(`p90 overhead:    ${p.toFixed(1)} ms`);
  return 0;
}

const IS_MAIN = import.meta.url === pathToFileURL(process.argv[1]).href;
if (IS_MAIN) {
  const code = await main(process.argv.slice(2));
  process.exitCode = code;
}

export { main, parseArgs, median, p90, timedNode, timedXp };
