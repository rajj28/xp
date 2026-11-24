// exp/drift/overhead.test.mjs
// SIMULATED QA FIXTURE: tests overhead.mjs argument parsing and --dry-run
// without spawning xp runs. All inputs synthetic.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { spawn } from 'node:child_process';
import { dirname, resolve as resolvePath } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const TEST_DIR = dirname(fileURLToPath(import.meta.url));

function runOverhead(args) {
  return new Promise((fin) => {
    const p = spawn(process.execPath, [resolvePath(TEST_DIR, 'overhead.mjs'), ...args], {
      stdio: ['ignore', 'pipe', 'pipe'],
    });
    let out = '';
    p.stdout.on('data', (d) => (out += d.toString()));
    p.on('close', (code) => fin({ code: code === null ? 1 : code, out }));
  });
}

test('overhead --dry-run prints plan and exits 0', async () => {
  const r = await runOverhead(['--dry-run', '--n', '3', '--flag', 'xp_overhead']);
  assert.strictEqual(r.code, 0);
  assert.ok(r.out.includes('node -e 0'));
  assert.ok(r.out.includes('run xp_overhead'));
  assert.ok(r.out.includes('touched nothing'));
});

test('overhead --offline prints fail-open plan', async () => {
  const r = await runOverhead(['--dry-run', '--offline']);
  assert.strictEqual(r.code, 0);
  assert.ok(r.out.includes('closed port'));
});

test('median and p90 helpers', async () => {
  const { median, p90 } = await import(pathToFileURL(resolvePath(TEST_DIR, 'overhead.mjs')).href);
  assert.strictEqual(median([1, 2, 3]), 2);
  assert.strictEqual(median([1, 2, 3, 4]), 2.5);
  assert.ok(p90([1, 2, 3, 4, 5, 6, 7, 8, 9, 10]) >= 9);
});
