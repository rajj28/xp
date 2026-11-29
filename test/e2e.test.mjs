// End-to-end: spawns the real `bin/xp.mjs` as a child process against the
// mock Flagsmith (test/helpers/mock-flagsmith.mjs). SIMULATED server, real CLI.
// XP_ROOT=<dir> runs another checkout's bin/xp.mjs (used before merging T3).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { startMock } from './helpers/mock-flagsmith.mjs';

const ROOT = process.env.XP_ROOT
  ? path.resolve(process.env.XP_ROOT)
  : path.resolve(fileURLToPath(new URL('..', import.meta.url)));
const XP_BIN = path.join(ROOT, 'bin', 'xp.mjs');
const NODE = process.execPath;

function baseEnv(extra) {
  const env = {};
  for (const [k, v] of Object.entries(process.env)) {
    if (!k.startsWith('XP_') && k !== 'CI') env[k] = v;
  }
  return { ...env, XP_ENV_KEY: 'e2e-env-key', XP_TIMEOUT_MS: '2000', ...extra };
}

function spawnTimed(argv, { env, cwd }) {
  return new Promise((resolve) => {
    const t0 = performance.now();
    const child = spawn(argv[0], argv.slice(1), { env, cwd, stdio: ['ignore', 'pipe', 'pipe'] });
    let stdout = '';
    let stderr = '';
    child.stdout.on('data', (c) => { stdout += c; });
    child.stderr.on('data', (c) => { stderr += c; });
    child.on('close', (code) => resolve({ code, stdout, stderr, ms: performance.now() - t0 }));
  });
}

async function xp(args, { env = {}, mock } = {}) {
  const cwd = await mkdtemp(path.join(tmpdir(), 'xp-e2e-'));
  try {
    const urls = mock ? { XP_API_URL: mock.apiUrl, XP_EVENTS_URL: mock.eventsUrl } : {};
    return await spawnTimed([NODE, XP_BIN, ...args], { env: baseEnv({ ...urls, ...env }), cwd });
  } finally {
    await rm(cwd, { recursive: true, force: true });
  }
}

const PRINT_MODE = "process.stdout.write(process.env.XP_E2E_MODE || 'none')";
const xpLines = (stderr) => stderr.split(/\r?\n/).filter((l) => l.startsWith('[xp]'));
const names = (mock) => mock.events.map((e) => e.event);

test('in experiment: variant applied, exposure before metrics, success sent', async (t) => {
  const mock = await startMock({
    flags: { probe: { value: '{"env":{"XP_E2E_MODE":"b"}}', variant: 'b', inExperiment: true } },
  });
  t.after(() => mock.close());
  const r = await xp(['run', 'probe', '--', NODE, '-e', PRINT_MODE], { mock });
  assert.equal(r.code, 0, r.stderr);
  assert.equal(r.stdout, 'b');
  const n = names(mock);
  assert.equal(n.filter((x) => x === '$flag_exposure').length, 1, n.join(','));
  assert.ok(n.indexOf('$flag_exposure') < n.indexOf('probe.duration_ms'), n.join(','));
  assert.ok(n.includes('probe.success'), n.join(','));
  const exposure = mock.events.find((e) => e.event === '$flag_exposure');
  assert.equal(exposure.value, 'b');
  const dur = Number(mock.events.find((e) => e.event === 'probe.duration_ms').value);
  assert.ok(Number.isFinite(dur) && dur > 0, `duration_ms=${dur}`);
});

test('exit code passes through; no success event on failure', async (t) => {
  const mock = await startMock({ flags: { probe: { value: '{}', variant: 'b', inExperiment: true } } });
  t.after(() => mock.close());
  const r = await xp(['run', 'probe', '--', NODE, '-e', 'process.exit(3)'], { mock });
  assert.equal(r.code, 3);
  const n = names(mock);
  assert.ok(n.includes('probe.duration_ms'), n.join(','));
  assert.ok(!n.includes('probe.success'), n.join(','));
});

test('not in experiment: value still applied, nothing sent', async (t) => {
  const mock = await startMock({ flags: { probe: { value: '{"env":{"XP_E2E_MODE":"ctl"}}' } } });
  t.after(() => mock.close());
  const r = await xp(['run', 'probe', '--', NODE, '-e', `${PRINT_MODE}; process.exit(4)`], { mock });
  assert.equal(r.code, 4);
  assert.equal(r.stdout, 'ctl');
  assert.deepEqual(mock.events, []);
});

test('custom regex metric reaches Flagsmith', async (t) => {
  const mock = await startMock({ flags: { probe: { value: '{}', variant: 'b', inExperiment: true } } });
  t.after(() => mock.close());
  const r = await xp(
    ['run', 'probe', '--metric', 'score=score=(\\d+)', '--', NODE, '-e', "console.log('score=42')"],
    { mock },
  );
  assert.equal(r.code, 0, r.stderr);
  assert.match(r.stdout, /score=42/);
  assert.equal(mock.events.find((e) => e.event === 'probe.score')?.value, '42');
});

test('fail-open: Flagsmith unreachable', async () => {
  const r = await xp(['run', 'probe', '--', NODE, '-e', `${PRINT_MODE}; process.exit(5)`], {
    env: { XP_API_URL: 'http://127.0.0.1:1/api/v1/', XP_EVENTS_URL: 'http://127.0.0.1:1/api/', XP_TIMEOUT_MS: '500' },
  });
  assert.equal(r.code, 5);
  assert.equal(r.stdout, 'none');
  assert.equal(xpLines(r.stderr).length, 1, r.stderr);
  assert.ok(r.ms < 5000, `took ${r.ms} ms`);
});

test('fail-open: Flagsmith slower than the timeout', async (t) => {
  const mock = await startMock({
    flags: { probe: { value: '{"env":{"XP_E2E_MODE":"b"}}', variant: 'b', inExperiment: true } },
    delayMs: 4000,
  });
  t.after(() => mock.close());
  const r = await xp(['run', 'probe', '--', NODE, '-e', PRINT_MODE], { mock, env: { XP_TIMEOUT_MS: '300' } });
  assert.equal(r.code, 0);
  assert.equal(r.stdout, 'none');
  assert.equal(xpLines(r.stderr).length, 1, r.stderr);
  assert.ok(r.ms < 3500, `took ${r.ms} ms; the timeout did not cut the wait`);
  assert.deepEqual(mock.events, []);
});

test('fail-open: flag missing', async (t) => {
  const mock = await startMock({ flags: {} });
  t.after(() => mock.close());
  const r = await xp(['run', 'probe', '--', NODE, '-e', `${PRINT_MODE}; process.exit(6)`], { mock });
  assert.equal(r.code, 6);
  assert.equal(r.stdout, 'none');
  assert.equal(xpLines(r.stderr).length, 1, r.stderr);
  assert.deepEqual(mock.events, []);
});

test('fail-open: invalid variant document', async (t) => {
  const mock = await startMock({
    flags: { probe: { value: '{"env":{"XP_E2E_MODE":{"nested":1}}}', variant: 'b', inExperiment: true } },
  });
  t.after(() => mock.close());
  const r = await xp(['run', 'probe', '--', NODE, '-e', PRINT_MODE], { mock });
  assert.equal(r.code, 0);
  assert.equal(r.stdout, 'none');
  assert.equal(xpLines(r.stderr).length, 1, r.stderr);
  assert.deepEqual(mock.events, []);
});

test('disabled flag: runs control silently, sends nothing', async (t) => {
  const mock = await startMock({ flags: { probe: { value: '{"env":{"XP_E2E_MODE":"b"}}', enabled: false } } });
  t.after(() => mock.close());
  const r = await xp(['run', 'probe', '--', NODE, '-e', PRINT_MODE], { mock });
  assert.equal(r.code, 0);
  assert.equal(r.stdout, 'none');
  assert.equal(xpLines(r.stderr).length, 0, r.stderr);
  assert.deepEqual(mock.events, []);
});

test('--verbose and --log-json report the run', async (t) => {
  const mock = await startMock({ flags: { probe: { value: '{}', variant: 'b', inExperiment: true } } });
  t.after(() => mock.close());
  const dir = await mkdtemp(path.join(tmpdir(), 'xp-e2e-log-'));
  t.after(() => rm(dir, { recursive: true, force: true }));
  const log = path.join(dir, 'runs.jsonl');
  const r = await xp(['run', 'probe', '--verbose', '--log-json', log, '--', NODE, '-e', 'process.exit(2)'], { mock });
  assert.equal(r.code, 2);
  assert.match(
    r.stderr,
    /\[xp\] probe unit=run variant=b inExperiment=true exit=2 duration=[\d.]+ms overhead=[\d.]+ms/,
  );
  const lines = (await readFile(log, 'utf8')).trim().split('\n');
  assert.equal(lines.length, 1);
  const row = JSON.parse(lines[0]);
  for (const k of ['ts', 'flag', 'unitKind', 'identifier', 'variant', 'inExperiment', 'failOpen', 'exitCode', 'durationMs', 'metrics', 'overheadMs']) {
    assert.ok(k in row, `log row lacks ${k}`);
  }
  assert.equal(row.exitCode, 2);
  assert.equal(row.failOpen, false);
  assert.match(row.identifier, /^xp-run-[0-9a-f]{16}$/);
});

test('overhead vs running the command directly (mock server, sanity bound)', async (t) => {
  const mock = await startMock({ flags: { probe: { value: '{}', variant: 'b', inExperiment: true } } });
  t.after(() => mock.close());
  const direct = [];
  const wrapped = [];
  for (let i = 0; i < 7; i += 1) {
    const cwd = tmpdir();
    direct.push((await spawnTimed([NODE, '-e', '0'], { env: baseEnv(), cwd })).ms);
    wrapped.push((await xp(['run', 'probe', '--', NODE, '-e', '0'], { mock })).ms);
  }
  const med = (a) => [...a].sort((x, y) => x - y)[Math.floor(a.length / 2)];
  const overhead = med(wrapped) - med(direct);
  t.diagnostic(`median direct=${med(direct).toFixed(0)}ms wrapped=${med(wrapped).toFixed(0)}ms overhead=${overhead.toFixed(0)}ms`);
  assert.ok(overhead < 1000, `overhead ${overhead.toFixed(0)} ms`);
});

test('the wrapped command never sees the Flagsmith keys', async (t) => {
  const mock = await startMock({ flags: { probe: { value: '{}', variant: 'b', inExperiment: true } } });
  t.after(() => mock.close());
  const show = "process.stdout.write(String(process.env.XP_ENV_KEY) + ',' + String(process.env.XP_MASTER_KEY))";
  const r = await xp(['run', 'probe', '--', NODE, '-e', show], { mock, env: { XP_MASTER_KEY: 'e2e-master-key' } });
  assert.equal(r.code, 0, r.stderr);
  assert.equal(r.stdout, 'undefined,undefined');
});
