#!/usr/bin/env node
// exp/drift/run-hyperfine.mjs - Start load, then run hyperfine A vs B
// Compares two bench invocations under load. Exports to --export-json (default
// out/hf.json). --dry-run prints the plan and runs nothing.
import { spawn } from 'node:child_process';
import { cpus } from 'node:os';
import { mkdirSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const SCRIPT_DIR = dirname(fileURLToPath(import.meta.url));
const LOAD = resolve(SCRIPT_DIR, 'load.mjs');
const BENCH = resolve(SCRIPT_DIR, 'bench.mjs');
const OUT_DIR = resolve(SCRIPT_DIR, 'out');
const HF_JSON = resolve(OUT_DIR, 'hf.json');

function parseArgs(argv) {
  const o = {};
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === '--dry-run') { o.dryRun = true; continue; }
    if (a === '--runs') { o.runs = Number(argv[++i]); continue; }
    if (a === '--export-json') { o.exportJson = argv[++i]; continue; }
    if (a === '--step-s') { o.stepS = Number(argv[++i]); continue; }
    if (a === '--max') { o.max = Number(argv[++i]); continue; }
    if (a === '--duration-s') { o.durationS = Number(argv[++i]); continue; }
  }
  return o;
}

async function main(argv) {
  const o = parseArgs(argv);
  const dryRun = !!o.dryRun;
  const runs = Number.isFinite(o.runs) ? o.runs : 10;
  const hyperfine = process.env.HYPERFINE || 'hyperfine';
  const node = process.execPath;
  const benchCmd = `"${node}" "${BENCH}"`;
  const exportPath = o.exportJson ? resolve(o.exportJson) : HF_JSON;

  if (!dryRun) {
    mkdirSync(dirname(exportPath), { recursive: true });
  }

  const hfArgs = [
    '--runs', String(runs),
    '--export-json', exportPath,
    '-n', 'A', benchCmd,
    '-n', 'B', benchCmd,
  ];

  if (dryRun) {
    console.log('[dry-run] would start: node load.mjs (background load)');
    console.log(`[dry-run] would run: ${hyperfine} ${hfArgs.join(' ')}`);
    console.log(`[dry-run] would export: ${exportPath}`);
    return 0;
  }

  const loadProc = spawn(process.execPath, [
    LOAD, '--step-s', String(o.stepS ?? 1),
    '--max', String(o.max ?? Math.max(1, cpus().length - 2)),
    '--duration-s', String(o.durationS ?? 60),
  ], { stdio: 'inherit' });

  const loadClose = new Promise((r) => loadProc.on('close', r));

  let hfCode = 0;
  try {
    const hf = spawn(hyperfine, hfArgs, { stdio: 'inherit' });
    hf.on('error', () => { hfCode = 127; });
    hfCode = await new Promise((r) => hf.on('close', r));
    await loadClose;
  } finally {
    try { loadProc.kill(); } catch {}
  }

  return hfCode === 0 ? 0 : 1;
}

const IS_MAIN = import.meta.url === pathToFileURL(process.argv[1]).href;
if (IS_MAIN) {
  const code = await main(process.argv.slice(2));
  process.exitCode = code;
}

export { main, parseArgs, HF_JSON, BENCH };
