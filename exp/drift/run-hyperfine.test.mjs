// exp/drift/run-hyperfine.test.mjs
// SIMULATED QA FIXTURE: tests run-hyperfine.mjs argument parsing and --dry-run
// without running hyperfine or spawning load. All inputs synthetic.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { spawn } from 'node:child_process';
import { dirname, resolve as resolvePath } from 'node:path';
import { fileURLToPath } from 'node:url';

const TEST_DIR = dirname(fileURLToPath(import.meta.url));

function runHyperfine(args) {
  return new Promise((fin) => {
    const p = spawn(process.execPath, [resolvePath(TEST_DIR, 'run-hyperfine.mjs'), ...args], {
      stdio: ['ignore', 'pipe', 'pipe'],
    });
    let out = '';
    p.stdout.on('data', (d) => (out += d.toString()));
    p.on('close', (code) => fin({ code: code === null ? 1 : code, out }));
  });
}

test('run-hyperfine --dry-run prints plan and exits 0', async () => {
  const r = await runHyperfine(['--dry-run', '--runs', '3']);
  assert.strictEqual(r.code, 0);
  assert.ok(r.out.includes('would start: node load.mjs'));
  assert.ok(r.out.includes('would run: hyperfine'));
  assert.ok(r.out.includes('would export:'));
});

test('run-hyperfine --export-json resolves the dry-run output path from cwd', async () => {
  const exportPath = 'custom output/hyperfine.json';
  const expected = resolvePath(exportPath);
  const r = await runHyperfine(['--dry-run', '--export-json', exportPath]);
  assert.strictEqual(r.code, 0);
  assert.ok(r.out.includes(`--export-json ${expected} -n A`));
  assert.ok(r.out.includes(`would export: ${expected}\n`));
});
