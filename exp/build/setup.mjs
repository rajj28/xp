#!/usr/bin/env node
// exp/build/setup.mjs - Clone ONE small real public repo into XP_EXP_DIR/build-repo
// at a pinned commit SHA and install it. Supports --dry-run (prints planned
// commands, touches neither git nor the network).
// The chosen repo must be MIT/Apache licensed, use Vitest, and finish
// `npm ci` + `npx vitest run` on Windows in under 60 s.
// REPO_URL / REPO_SHA are defaults the operator should confirm against the
// repo's license + vitest setup before running for real.
import { spawn } from 'node:child_process';
import { mkdirSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const SCRIPT_DIR = dirname(fileURLToPath(import.meta.url));
const REPO_URL = 'https://github.com/unjs/ohash';
const REPO_SHA = 'v1.1.4'; // pinned tag/commit to verify
const PARENT_DIR = process.env.XP_EXP_DIR || 'D:\\t3-exp';
const REPO_DIR = resolve(PARENT_DIR, 'build-repo');

function parseArgs(argv) {
  const o = {};
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === '--dry-run') { o.dryRun = true; continue; }
    if (a === '--repo') { o.repo = argv[++i]; continue; }
    if (a === '--sha') { o.sha = argv[++i]; continue; }
    if (a === '--dir') { o.dir = argv[++i]; continue; }
  }
  return o;
}

async function main(argv) {
  const o = parseArgs(argv);
  const dryRun = !!o.dryRun;
  const repo = o.repo || REPO_URL;
  const sha = o.sha || REPO_SHA;
  const dir = o.dir || REPO_DIR;
  const node = process.execPath;

  console.log(`Build-repo setup (dry-run=${dryRun})`);
  console.log(`  repo : ${repo}`);
  console.log(`  sha  : ${sha}`);
  console.log(`  dir  : ${dir}`);

  if (dryRun) {
    console.log('[dry-run] would run:');
    console.log(`    git clone --depth 1 ${repo} ${dir}`);
    console.log(`    git -C ${dir} checkout FETCH_HEAD`);
    console.log(`    (in ${dir}) npm ci`);
    console.log(`    (in ${dir}) npx vitest run`);
    console.log('[dry-run] touched nothing.');
    return 0;
  }

  mkdirSync(PARENT_DIR, { recursive: true });

  function sh(cmd, args, cwd) {
    return new Promise((resolve) => {
      const p = spawn(cmd, args, {
        cwd,
        stdio: 'inherit',
        shell: process.platform === 'win32' && cmd === 'npm', // npm is a .cmd; node and git paths may contain spaces
      });
      p.on('error', () => resolve(127));
      p.on('close', (code) => resolve(code === null ? 1 : code));
    });
  }

  let code = await sh('git', ['clone', '--depth', '1', repo, dir]);
  if (code !== 0) return code;
  code = await sh('git', ['-C', dir, 'fetch', '--depth', '1', 'origin', sha]);
  if (code !== 0) return code;
  code = await sh('git', ['-C', dir, 'checkout', 'FETCH_HEAD']);
  if (code !== 0) return code;
  code = await sh('npm', ['install', '--no-audit', '--no-fund'], dir); // ohash v1.1.4 ships pnpm-lock.yaml only
  if (code !== 0) return code;
  code = await sh(node, ['node_modules/vitest/vitest.mjs', 'run'], dir);
  return code === 0 ? 0 : 1;
}

const IS_MAIN = import.meta.url === pathToFileURL(process.argv[1]).href;
if (IS_MAIN) {
  const code = await main(process.argv.slice(2));
  process.exitCode = code;
}

export { main, parseArgs, REPO_URL, REPO_SHA, REPO_DIR };
