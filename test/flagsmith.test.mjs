import test from 'node:test';
import assert from 'node:assert/strict';

import { evaluate, recordExposure, recordMetrics, flush } from '../src/flagsmith.mjs';
import { startMock } from './helpers/mock-flagsmith.mjs';

/**
 * Poll until a predicate is true or the deadline expires.
 *
 * @param {() => boolean} predicate
 * @param {number} [timeoutMs]
 */
async function waitFor(predicate, timeoutMs = 2000) {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    if (predicate()) return true;
    await new Promise((resolve) => setTimeout(resolve, 20));
  }
  return predicate();
}

test('evaluate returns the flag value, variant and experiment membership', async (t) => {
  const mock = await startMock({
    flags: {
      probe: {
        value: '{"env":{"MODE":"b"}}',
        variant: 'b',
        inExperiment: true,
      },
      quiet: { value: '{"env":{}}', variant: 'control' },
    },
  });
  t.after(() => mock.close());

  const result = await evaluate({
    apiUrl: mock.apiUrl,
    eventsUrl: mock.eventsUrl,
    envKey: 'test-env-key',
    flag: 'probe',
    identity: 'xp-run-0123456789abcdef',
    transient: true,
    traits: { xp_os: 'win32', xp_ci: 'false' },
    timeoutMs: 2000,
  });

  assert.equal(result.ok, true);
  assert.equal(result.found, true);
  assert.equal(result.enabled, true);
  assert.equal(result.value, '{"env":{"MODE":"b"}}');
  assert.equal(result.variant, 'b');
  assert.equal(result.inExperiment, true);

  const identityRequest = mock.requests.find((request) =>
    request.path.includes('/identities/'),
  );
  assert.ok(identityRequest, 'the SDK must call the identities endpoint');
  assert.equal(identityRequest.method, 'POST');
  assert.equal(identityRequest.body.identifier, 'xp-run-0123456789abcdef');
  assert.equal(identityRequest.body.transient, true);
  assert.deepEqual(identityRequest.body.traits, [
    { trait_key: 'xp_os', trait_value: 'win32' },
    { trait_key: 'xp_ci', trait_value: 'false' },
  ]);
});

test('evaluate reports a disabled flag as found but disabled', async (t) => {
  const mock = await startMock({
    flags: { off: { value: '{}', enabled: false } },
  });
  t.after(() => mock.close());

  const result = await evaluate({
    apiUrl: mock.apiUrl,
    eventsUrl: mock.eventsUrl,
    envKey: 'test-env-key',
    flag: 'off',
    identity: 'xp-run-5555555555555555',
    transient: true,
    timeoutMs: 2000,
  });

  assert.equal(result.ok, true);
  assert.equal(result.found, true);
  assert.equal(result.enabled, false);
});

test('evaluate reports a missing flag without throwing', async (t) => {
  const mock = await startMock({ flags: { probe: { value: '{}' } } });
  t.after(() => mock.close());

  const result = await evaluate({
    apiUrl: mock.apiUrl,
    eventsUrl: mock.eventsUrl,
    envKey: 'test-env-key',
    flag: 'absent',
    identity: 'xp-run-0000000000000000',
    transient: true,
    timeoutMs: 2000,
  });

  assert.equal(result.ok, true);
  assert.equal(result.found, false);
  assert.equal(result.enabled, false);
  assert.equal(result.value, null);
  assert.equal(result.variant, 'control');
  assert.equal(result.inExperiment, false);
});

test('evaluate fails open within the timeout when the mock is delayed', async (t) => {
  const mock = await startMock({
    flags: { probe: { value: '{}', variant: 'control' } },
    delayMs: 400,
  });
  t.after(() => mock.close());

  const started = Date.now();
  const result = await evaluate({
    apiUrl: mock.apiUrl,
    eventsUrl: mock.eventsUrl,
    envKey: 'test-env-key',
    flag: 'probe',
    identity: 'xp-run-1111111111111111',
    transient: true,
    timeoutMs: 50,
  });
  const elapsed = Date.now() - started;

  assert.equal(result.ok, false);
  assert.equal(typeof result.error, 'string');
  assert.ok(result.error.length > 0);
  assert.ok(elapsed < 50 + 300, `evaluate took ${elapsed}ms`);
});

test('evaluate fails open for an unreachable Flagsmith port', async () => {
  const result = await evaluate({
    apiUrl: 'http://127.0.0.1:1/api/v1/',
    eventsUrl: 'http://127.0.0.1:1/api/',
    envKey: 'test-env-key',
    flag: 'probe',
    identity: 'xp-run-2222222222222222',
    transient: true,
    timeoutMs: 500,
  });

  assert.equal(result.ok, false);
  assert.equal(typeof result.error, 'string');
});

test('flush delivers the exposure and metric events with exact names and values', async (t) => {
  const mock = await startMock({
    flags: {
      probe: { value: '{}', variant: 'b', inExperiment: true },
    },
  });
  t.after(() => mock.close());

  const result = await evaluate({
    apiUrl: mock.apiUrl,
    eventsUrl: mock.eventsUrl,
    envKey: 'test-env-key',
    flag: 'probe',
    identity: 'xp-run-3333333333333333',
    transient: true,
    timeoutMs: 2000,
  });
  assert.equal(result.ok, true);

  recordExposure(result.session, 'probe', result.variant);
  recordMetrics(
    result.session,
    'probe',
    { duration_ms: 1234.5, custom: 7 },
    { success: true },
  );
  const flushed = await flush(result.session);
  assert.equal(flushed.ok, true);

  assert.ok(await waitFor(() => mock.events.length >= 4), 'events must reach the mock');

  const byName = new Map(mock.events.map((event) => [event.event, event]));
  assert.ok(byName.has('$flag_exposure'));
  assert.equal(byName.get('$flag_exposure').feature_name, 'probe');
  assert.equal(byName.get('$flag_exposure').value, 'b');
  assert.equal(byName.get('probe.duration_ms').value, '1234.5');
  assert.equal(byName.get('probe.custom').value, '7');
  assert.equal(byName.get('probe.success').value, null);
});

test('recordMetrics omits the success event when the command failed', async (t) => {
  const mock = await startMock({
    flags: { probe: { value: '{}', variant: 'b', inExperiment: true } },
  });
  t.after(() => mock.close());

  const result = await evaluate({
    apiUrl: mock.apiUrl,
    eventsUrl: mock.eventsUrl,
    envKey: 'test-env-key',
    flag: 'probe',
    identity: 'xp-run-4444444444444444',
    transient: true,
    timeoutMs: 2000,
  });

  recordMetrics(result.session, 'probe', { duration_ms: 5 }, { success: false });
  await flush(result.session);
  assert.ok(await waitFor(() => mock.events.length >= 1));

  assert.ok(!mock.events.some((event) => event.event === 'probe.success'));
});

test('recordExposure, recordMetrics and flush never throw on a broken session', async () => {
  const broken = { instance: null };
  assert.doesNotThrow(() => recordExposure(broken, 'probe', 'control'));
  assert.doesNotThrow(() =>
    recordMetrics(broken, 'probe', { duration_ms: 1 }, { success: true }),
  );
  const flushed = await flush(broken);
  assert.equal(flushed.ok, false);
});
