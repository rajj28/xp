// exp/drift/run-xp.test.mjs
// SIMULATED QA FIXTURE: tests run-xp.mjs argument parsing and --dry-run
// without running xp or spawning load. All inputs synthetic.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { spawn } from 'node:child_process';
import { dirname, resolve as resolvePath } from 'node:path';
import { fileURLToPath } from 'node:url';

const TEST_DIR = dirname(fileURLToPath(import.meta.url));

function runXp(args) {
  return new Promise((fin) => {
    const p = spawn(process.execPath, [resolvePath(TEST_DIR, 'run-xp.mjs'), ...args], {
      stdio: ['ignore', 'pipe', 'pipe'],
    });
    let out = '';
    p.stdout.on('data', (d) => (out += d.toString()));
    p.on('close', (code) => fin({ code: code === null ? 1 : code, out }));
  });
}

test('run-xp --dry-run prints plan and exits 0', async () => {
  const r = await runXp(['--dry-run', '--runs', '3', '--flag', 'xp_drift']);
  assert.strictEqual(r.code, 0);
  assert.ok(r.out.includes('would start: node load.mjs'));
  assert.ok(r.out.includes('would run (x3):'));
  assert.ok(r.out.includes('would append to:'));
});

test('run-xp --log-json resolves the dry-run output path from cwd', async () => {
  const logPath = 'custom output/drift.jsonl';
  const expected = resolvePath(logPath);
  const r = await runXp(['--dry-run', '--log-json', logPath]);
  assert.strictEqual(r.code, 0);
  assert.ok(r.out.includes(`--log-json ${expected} --`));
  assert.ok(r.out.includes(`would append to: ${expected}\n`));
});
