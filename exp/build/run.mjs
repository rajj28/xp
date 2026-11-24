#!/usr/bin/env node
// exp/build/run.mjs - Loop `xp run <flag> --unit run --log-json out/build.jsonl -- npx vitest run`
// Applies variant knobs via Flagsmith (xp run) and repeats N times. Aggregates exit
// codes; returns the last non-zero code. --dry-run prints the plan and runs nothing.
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
  }
  return o;
}

async function runXpOnce(flag) {
  return new Promise((resolve) => {
    const proc = spawn(process.execPath, [
      XP_CLI, 'run', flag, '--unit', 'run', '--log-json', BUILD_JSONL, '--', ...COMMAND,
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

  if (!dryRun) {
    mkdirSync(OUT_DIR, { recursive: true });
  }

  const cmd = `node ${XP_CLI} run ${flag} --unit run --log-json ${BUILD_JSONL} -- ${COMMAND.join(' ')}`;
  console.log(`Build experiment: flag=${flag} runs=${runs} cwd=${BUILD_REPO_DIR}`);

  if (dryRun) {
    console.log('[dry-run] would run (x' + runs + '): ' + cmd);
    console.log('[dry-run] would append to: ' + BUILD_JSONL);
    console.log('[dry-run] touched nothing.');
    return 0;
  }

  let overall = 0;
  for (let i = 0; i < runs; i++) {
    process.stdout.write(`run ${i + 1}/${runs}: `);
    const code = await runXpOnce(flag);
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
