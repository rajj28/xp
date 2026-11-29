#!/usr/bin/env node
// exp/build/run.mjs - Repeat `npx vitest run` with variant knobs via xp run.
// Appends results to --log-json (default out/build.jsonl).
// --dry-run prints the plan and runs nothing.
import { spawn } from 'node:child_process';
import { mkdirSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const SCRIPT_DIR = dirname(fileURLToPath(import.meta.url));
const REPO_ROOT = resolve(SCRIPT_DIR, '..', '..');
const XP_CLI = resolve(REPO_ROOT, 'bin/xp.mjs');
const BUILD_REPO_DIR = process.env.XP_EXP_DIR
  ? resolve(process.env.XP_EXP_DIR, 'build-repo')
  : resolve('D:\\t3-exp', 'build-repo');
const OUT_DIR = resolve(SCRIPT_DIR, 'out');
const BUILD_JSONL = resolve(OUT_DIR, 'build.jsonl');
const DEFAULT_FLAG = 'xp_build_vitest';
const COMMAND = ['npx', 'vitest', 'run', '{{vitest_args}}'];

function parseArgs(argv) {
  const o = {};
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === '--dry-run') { o.dryRun = true; continue; }
    if (a === '--runs') { o.runs = Number(argv[++i]); continue; }
    if (a === '--flag') { o.flag = argv[++i]; continue; }
    if (a === '--log-json') { o.logJson = argv[++i]; continue; }
  }
  return o;
}

async function runXpOnce(flag, logPath) {
  return new Promise((resolve) => {
    const proc = spawn(process.execPath, [
      XP_CLI, 'run', flag, '--unit', 'run', '--log-json', logPath, '--', ...COMMAND,
    ], { cwd: BUILD_REPO_DIR, stdio: 'inherit' });
    proc.on('error', () => resolve(127));
    proc.on('close', (code) => resolve(code === null ? 1 : code));
  });
}

async function main(argv) {
  const o = parseArgs(argv);
  const dryRun = !!o.dryRun;
  const runs = Number.isFinite(o.runs) ? o.runs : 3;
  const flag = o.flag || DEFAULT_FLAG;
  const logPath = o.logJson ? resolve(o.logJson) : BUILD_JSONL;

  if (!dryRun) {
    mkdirSync(dirname(logPath), { recursive: true });
  }

  const cmd = `node ${XP_CLI} run ${flag} --unit run --log-json ${logPath} -- ${COMMAND.join(' ')}`;
  console.log(`Build experiment: flag=${flag} runs=${runs} cwd=${BUILD_REPO_DIR}`);

  if (dryRun) {
    console.log('[dry-run] would run (x' + runs + '): ' + cmd);
    console.log('[dry-run] would append to: ' + logPath);
    console.log('[dry-run] touched nothing.');
    return 0;
  }

  let overall = 0;
  for (let i = 0; i < runs; i++) {
    process.stdout.write(`run ${i + 1}/${runs}: `);
    const code = await runXpOnce(flag, logPath);
    if (code !== 0) overall = code;
    process.stdout.write(`exit=${code}\n`);
  }
  return overall === 0 ? 0 : 1;
}

const IS_MAIN = import.meta.url === pathToFileURL(process.argv[1]).href;
if (IS_MAIN) {
  const code = await main(process.argv.slice(2));
  process.exitCode = code;
}

export { main, parseArgs, XP_CLI, BUILD_JSONL, DEFAULT_FLAG, BUILD_REPO_DIR };
