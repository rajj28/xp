#!/usr/bin/env node
// exp/drift/overhead.mjs - Measure xp run overhead vs bare node
// SIMULATED QA FIXTURE: runs N interleaved pairs of `node -e 0` vs
// `xp run <flag> -- node -e 0`, then reports median and p90 overhead.
// Mode --offline points XP_API_URL at a closed port to measure fail-open overhead.
// Supports --dry-run. No network unless running for real.
import { spawn } from 'node:child_process';
import { mkdirSync, writeFileSync } from 'node:fs';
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
    let failed = false;
    p.on('error', () => { failed = true; resolve({ duration: 0, ok: false }); });
    p.on('close', (code) => {
      const duration = performance.now() - start;
      resolve({ duration, ok: !failed && code === 0 });
    });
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
    let failed = false;
    p.on('error', () => { failed = true; resolve({ duration: 0, ok: false }); });
    p.on('close', (code) => {
      const duration = performance.now() - start;
      resolve({ duration, ok: !failed && code === 0 });
    });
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
  const pairs = [];
  for (let i = 0; i < n; i++) {
    const base = await timedNode();
    const xp = await timedXp(flag, offline);
    pairs.push({ i: i + 1, base, xp });
    if (!base.ok || !xp.ok) {
      process.stdout.write(`pair ${i + 1}/${n} failed (base.ok=${base.ok} xp.ok=${xp.ok}), skipped\\n`);
      continue;
    }
    const overhead = Math.max(0, xp.duration - base.duration);
    overheads.push(overhead);
    process.stdout.write(`pair ${i + 1}/${n} base=${base.duration.toFixed(1)}ms xp=${xp.duration.toFixed(1)}ms overhead=${overhead.toFixed(1)}ms\\n`);
  }

  // Persist raw pair measurements before reporting statistics.
  const pairsPath = resolve(OUT_DIR, 'overhead-pairs.json');
  try {
    writeFileSync(pairsPath, JSON.stringify(pairs, null, 2), 'utf8');
  } catch { /* best effort */ }

  if (overheads.length === 0) {
    console.log('no successful pairs to report');
    return 0;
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
