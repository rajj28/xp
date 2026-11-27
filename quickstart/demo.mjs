#!/usr/bin/env node
// quickstart/demo.mjs - a real xp experiment in one command, on the Flagsmith that setup.mjs prepared.
// Question: does gzip level 1 beat Node's default level 6 on wall time, and what does it cost in size?
// It runs `xp ab`: create the experiment, 120 runs (Flagsmith assigns each run's arm), wait for Flagsmith's
// verdict, ship the winner. Run from the directory holding xp.config.json. Extra args go to xp ab (e.g. --runs 200).
import { spawnSync } from 'node:child_process';
import { existsSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
if (!existsSync(path.resolve('xp.config.json'))) {
  console.error('[demo] No ./xp.config.json here. Run "node quickstart/setup.mjs" first, from the repo root.');
  process.exit(1);
}
const flag = `gzip_${Date.now().toString(36)}`;
const work = path.relative(process.cwd(), path.join(ROOT, 'quickstart', 'work.mjs')) || 'quickstart/work.mjs';
const workArg = work.split(path.sep).join('/');
const args = ['ab', flag, '--vars', 'level=6,1', '--runs', '120', '--jobs', '4', '--metric', 'bytes=bytes=(\\d+)',
  '--hypothesis', 'gzip level 1 cuts wall time vs level 6, at some cost in output size', ...process.argv.slice(2), '--ship',
  '--', 'node', workArg, '{{level}}'];
console.log(`One command, from question to shipped answer:\n  xp ${args.map((a) => (/[\s(){}\\]/.test(a) ? `'${a}'` : a)).join(' ')}\n`);
const r = spawnSync(process.execPath, [path.join(ROOT, 'bin', 'xp.mjs'), ...args], { stdio: 'inherit' });
if (r.status === 0) console.log(`\nOpen the Flagsmith dashboard (login in .xp-admin.json) to see experiment "${flag}", including the bytes trade-off.`);
process.exit(r.status ?? 1);
