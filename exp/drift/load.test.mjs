// exp/drift/load.test.mjs
// SIMULATED QA FIXTURE: tests load.mjs argument parsing and --dry-run
// without spawning workers. All inputs synthetic.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { spawn } from 'node:child_process';
import { dirname, resolve as resolvePath } from 'node:path';
import { fileURLToPath } from 'node:url';

const TEST_DIR = dirname(fileURLToPath(import.meta.url));

function runLoad(args) {
  return new Promise((fin) => {
    const p = spawn(process.execPath, [resolvePath(TEST_DIR, 'load.mjs'), ...args], {
      stdio: ['ignore', 'pipe', 'pipe'],
    });
    let out = '';
    p.stdout.on('data', (d) => (out += d.toString()));
    p.on('close', (code) => fin({ code: code === null ? 1 : code, out }));
  });
}

test('load --dry-run prints plan and exits 0', async () => {
  const r = await runLoad(['--dry-run', '--step-s', '1', '--max', '2', '--duration-s', '5']);
  assert.strictEqual(r.code, 0);
  assert.ok(r.out.includes('would start load'));
  assert.ok(r.out.includes('max 2 workers'));
  assert.ok(r.out.includes('for 5s'));
});
