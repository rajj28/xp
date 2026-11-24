// exp/build/setup.test.mjs
// SIMULATED QA FIXTURE: tests setup.mjs argument parsing and --dry-run without
// touching git or the network. All inputs are synthetic.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { spawn } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { dirname, resolve as resolvePath } from 'node:path';
import { fileURLToPath } from 'node:url';

const TEST_DIR = dirname(fileURLToPath(import.meta.url));

function runSetup(args) {
  return new Promise((fin) => {
    const p = spawn(process.execPath, [resolvePath(TEST_DIR, 'setup.mjs'), ...args], {
      stdio: ['ignore', 'pipe', 'pipe'],
    });
    let out = '';
    let err = '';
    p.stdout.on('data', (d) => (out += d.toString()));
    p.stderr.on('data', (d) => (err += d.toString()));
    p.on('close', (code) => fin({ code: code === null ? 1 : code, out, err }));
  });
}

test('setup --dry-run prints planned commands and exits 0', async () => {
  const r = await runSetup([
    '--dry-run', '--repo', 'https://example.com/foo.git', '--sha', 'abc123', '--dir',
    '/tmp/build-repo',
  ]);
  assert.strictEqual(r.code, 0);
  assert.ok(r.out.includes('git clone'));
  assert.ok(r.out.includes('npm ci'));
  assert.ok(r.out.includes('npx vitest run'));
  assert.ok(r.out.includes('touched nothing'));
});

test('setup default flag-values documents are valid JSON', async () => {
  const fv = JSON.parse(readFileSync(resolvePath(TEST_DIR, 'flag-values.json'), 'utf8'));
  assert.ok(fv.control);
  assert.ok(fv.control.vars);
  assert.ok(fv.variants);
  assert.ok(fv.variants.threads);
});
