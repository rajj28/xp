// exp/build/run.test.mjs
// SIMULATED QA FIXTURE: tests run.mjs argument parsing and --dry-run without
// running vitest or touching Flagsmith.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { spawn } from 'node:child_process';
import { dirname, resolve as resolvePath } from 'node:path';
import { fileURLToPath } from 'node:url';

const TEST_DIR = dirname(fileURLToPath(import.meta.url));

function runBuild(args) {
  return new Promise((fin) => {
    const p = spawn(process.execPath, [resolvePath(TEST_DIR, 'run.mjs'), ...args], {
      stdio: ['ignore', 'pipe', 'pipe'],
    });
    let out = '';
    p.stdout.on('data', (d) => (out += d.toString()));
    p.on('close', (code) => fin({ code: code === null ? 1 : code, out }));
  });
}

test('run --dry-run prints planned command and exits 0', async () => {
  const r = await runBuild(['--dry-run', '--runs', '2', '--flag', 'xp_build_vitest']);
  assert.strictEqual(r.code, 0);
  assert.ok(r.out.includes('run xp_build_vitest'));
  assert.ok(r.out.includes('npx vitest run'));
  assert.ok(r.out.includes('touched nothing'));
});

test('run missing flag uses default', async () => {
  const r = await runBuild(['--dry-run', '--runs', '1']);
  assert.strictEqual(r.code, 0);
  assert.ok(r.out.includes('flag=xp_build_vitest'));
});

test('run --log-json resolves the dry-run output path from cwd', async () => {
  const logPath = 'custom output/build.jsonl';
  const expected = resolvePath(logPath);
  const r = await runBuild(['--dry-run', '--log-json', logPath]);
  assert.strictEqual(r.code, 0);
  assert.ok(r.out.includes(`--log-json ${expected} --`));
  assert.ok(r.out.includes(`would append to: ${expected}\n`));
});
