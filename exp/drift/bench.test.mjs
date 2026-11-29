// exp/drift/bench.test.mjs
// SIMULATED QA FIXTURE: tests bench.mjs argument parsing and --dry-run
// without running the CPU workload. All inputs synthetic.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { spawn } from 'node:child_process';
import { dirname, resolve as resolvePath } from 'node:path';
import { fileURLToPath } from 'node:url';

const TEST_DIR = dirname(fileURLToPath(import.meta.url));

function runBench(args) {
  return new Promise((fin) => {
    const p = spawn(process.execPath, [resolvePath(TEST_DIR, 'bench.mjs'), ...args], {
      stdio: ['ignore', 'pipe', 'pipe'],
    });
    let out = '';
    p.stdout.on('data', (d) => (out += d.toString()));
    p.on('close', (code) => fin({ code: code === null ? 1 : code, out }));
  });
}

test('bench --dry-run prints plan and exits 0', async () => {
  const r = await runBench(['--dry-run']);
  assert.strictEqual(r.code, 0);
  assert.ok(r.out.includes('would run'));
  assert.ok(r.out.includes('bench.mjs'));
});
