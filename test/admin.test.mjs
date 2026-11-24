import test from 'node:test';
import assert from 'node:assert/strict';

import { AdminError, createAdmin } from '../src/admin.mjs';
import { startMock } from './helpers/mock-flagsmith.mjs';

/**
 * Find a recorded request by method and path.
 *
 * @param {{requests: Array<{method: string, path: string, headers: Record<string, any>, body: any}>}} mock
 * @param {string} method
 * @param {RegExp|string} path
 */
function requestFor(mock, method, path) {
  const match = mock.requests.find(
    (request) =>
      request.method === method &&
      (typeof path === 'string' ? request.path === path : path.test(request.path)),
  );
  assert.ok(match, `missing ${method} ${path}`);
  return match;
}

test('createFeature and createMvOption use the documented paths and bodies', async (t) => {
  const mock = await startMock();
  t.after(() => mock.close());
  const admin = createAdmin({
    apiUrl: mock.apiUrl,
    masterKey: 'master-test-key',
    envKey: 'test-env-key',
    projectId: 7,
  });

  const feature = await admin.createFeature({
    name: 'probe',
    initialValue: '{"env":{"MODE":"control"}}',
    description: 'simulated QA feature',
  });
  assert.equal(feature.name, 'probe');

  const option = await admin.createMvOption({
    featureId: feature.id,
    value: '{"env":{"MODE":"b"}}',
    key: 'b',
  });
  assert.equal(option.key, 'b');

  const featureRequest = requestFor(mock, 'POST', '/api/v1/projects/7/features/');
  assert.equal(featureRequest.headers.authorization, 'Api-Key master-test-key');
  assert.equal(
    featureRequest.headers['content-type'],
    'application/json',
  );
  assert.deepEqual(featureRequest.body, {
    name: 'probe',
    initial_value: '{"env":{"MODE":"control"}}',
    default_enabled: true,
    description: 'simulated QA feature',
  });

  const optionRequest = requestFor(
    mock,
    'POST',
    /\/api\/v1\/projects\/7\/features\/\d+\/mv-options\/$/,
  );
  assert.deepEqual(optionRequest.body, {
    feature: feature.id,
    type: 'unicode',
    string_value: '{"env":{"MODE":"b"}}',
    default_percentage_allocation: 0,
    key: 'b',
  });
});

test('createMetric uses the documented definition body', async (t) => {
  const mock = await startMock();
  t.after(() => mock.close());
  const admin = createAdmin({
    apiUrl: mock.apiUrl,
    masterKey: 'master-test-key',
    envKey: 'test-env-key',
    projectId: 7,
  });

  await admin.createMetric({
    name: 'duration_ms',
    event: 'probe.duration_ms',
    aggregation: 'mean',
    direction: 'down',
    description: 'simulated duration',
  });

  const request = requestFor(
    mock,
    'POST',
    '/api/v1/environments/test-env-key/experiment-metrics/',
  );
  assert.deepEqual(request.body, {
    name: 'duration_ms',
    description: 'simulated duration',
    aggregation: 'mean',
    direction: 'down',
    definition: { version: 1, event: 'probe.duration_ms' },
  });
});

test('createExperiment maps directions and sends the rollout body', async (t) => {
  const mock = await startMock();
  t.after(() => mock.close());
  const admin = createAdmin({
    apiUrl: mock.apiUrl,
    masterKey: 'master-test-key',
    envKey: 'test-env-key',
    projectId: 7,
  });

  const feature = await admin.createFeature({
    name: 'probe',
    initialValue: '{}',
    description: '',
  });
  const option = await admin.createMvOption({
    featureId: feature.id,
    value: '{"env":{}}',
    key: 'b',
  });
  const duration = await admin.createMetric({
    name: 'duration_ms',
    event: 'probe.duration_ms',
    aggregation: 'mean',
    direction: 'down',
    description: '',
  });
  const success = await admin.createMetric({
    name: 'success',
    event: 'probe.success',
    aggregation: 'occurrence',
    direction: 'up',
    description: '',
  });

  await admin.createExperiment({
    featureId: feature.id,
    name: 'probe experiment',
    hypothesis: 'simulated hypothesis',
    metrics: [
      { metricId: duration.id, expectedDirection: 'down' },
      { metricId: success.id, expectedDirection: 'up' },
    ],
    controlValue: '{}',
    options: [{ optionId: option.id, percentage: 50 }],
  });

  const request = requestFor(
    mock,
    'POST',
    '/api/v1/environments/test-env-key/experiments/',
  );
  assert.equal(request.body.feature, feature.id);
  assert.equal(request.body.name, 'probe experiment');
  assert.equal(request.body.hypothesis, 'simulated hypothesis');
  assert.deepEqual(request.body.metrics, [
    { metric: duration.id, expected_direction: 'decrease' },
    { metric: success.id, expected_direction: 'increase' },
  ]);
  assert.deepEqual(request.body.experiment_rollout, {
    enabled: false,
    rollout_percentage: 100,
    feature_state_value: { type: 'string', value: '{}' },
    multivariate_feature_state_values: [
      { multivariate_feature_option: option.id, percentage_allocation: 50 },
    ],
  });
});

test('start, pause, refresh, results and exposures use exact paths', async (t) => {
  const mock = await startMock();
  t.after(() => mock.close());
  const admin = createAdmin({
    apiUrl: mock.apiUrl,
    masterKey: 'master-test-key',
    envKey: 'test-env-key',
    projectId: 7,
  });

  await admin.startExperiment(11);
  await admin.pauseExperiment(11);
  await admin.refreshResults(11);
  await admin.getResults(11);
  await admin.getExposures(11);

  requestFor(
    mock,
    'POST',
    '/api/v1/environments/test-env-key/experiments/11/start/',
  );
  requestFor(
    mock,
    'POST',
    '/api/v1/environments/test-env-key/experiments/11/pause/',
  );
  requestFor(
    mock,
    'POST',
    '/api/v1/environments/test-env-key/experiments/11/results/refresh/',
  );
  requestFor(
    mock,
    'GET',
    '/api/v1/environments/test-env-key/experiments/11/results/',
  );
  requestFor(
    mock,
    'GET',
    '/api/v1/environments/test-env-key/experiments/11/exposures/',
  );

  for (const request of mock.requests) {
    assert.equal(request.headers.authorization, 'Api-Key master-test-key');
    assert.equal(request.headers['content-type'], 'application/json');
  }
  for (const path of [
    '/api/v1/environments/test-env-key/experiments/11/start/',
    '/api/v1/environments/test-env-key/experiments/11/pause/',
    '/api/v1/environments/test-env-key/experiments/11/results/refresh/',
  ]) {
    assert.deepEqual(requestFor(mock, 'POST', path).body, {});
  }
});

test('findExperimentByFlag prefers a running experiment', async (t) => {
  const mock = await startMock();
  t.after(() => mock.close());
  const admin = createAdmin({
    apiUrl: mock.apiUrl,
    masterKey: 'master-test-key',
    envKey: 'test-env-key',
    projectId: 7,
  });

  const feature = await admin.createFeature({
    name: 'probe',
    initialValue: '{}',
    description: '',
  });
  const older = await admin.createExperiment({
    featureId: feature.id,
    name: 'older',
    hypothesis: '',
    metrics: [],
    controlValue: '{}',
    options: [],
  });
  await admin.createExperiment({
    featureId: feature.id,
    name: 'newer',
    hypothesis: '',
    metrics: [],
    controlValue: '{}',
    options: [],
  });
  await admin.startExperiment(older.id);

  const found = await admin.findExperimentByFlag('probe');
  assert.equal(found.feature.name, 'probe');
  assert.equal(found.name, 'older');
  assert.equal(found.status, 'running');

  const missing = await admin.findExperimentByFlag('not-a-flag');
  assert.equal(missing, null);

  const listRequest = requestFor(
    mock,
    'GET',
    '/api/v1/environments/test-env-key/experiments/',
  );
  assert.equal(listRequest.headers.authorization, 'Api-Key master-test-key');
  assert.equal(listRequest.body, null);
});

test('findExperimentByFlag follows pagination and picks the newest match', async () => {
  const pages = [
    {
      count: 1,
      next: 'http://127.0.0.1:1/api/v1/environments/test-env-key/experiments/?page=2',
      previous: null,
      results: [
        {
          id: 1,
          name: 'old',
          status: 'completed',
          created_at: '2026-01-01T00:00:00Z',
          feature: { id: 5, name: 'probe' },
        },
      ],
    },
    {
      count: 1,
      next: null,
      previous: null,
      results: [
        {
          id: 2,
          name: 'new',
          status: 'paused',
          created_at: '2026-02-01T00:00:00Z',
          feature: { id: 5, name: 'probe' },
        },
      ],
    },
  ];
  const urls = [];
  const fetchImpl = async (url) => {
    urls.push(String(url));
    const page = urls.length === 1 ? pages[0] : pages[1];
    return new Response(JSON.stringify(page), {
      status: 200,
      headers: { 'content-type': 'application/json' },
    });
  };
  const admin = createAdmin({
    apiUrl: 'http://127.0.0.1:1/api/v1/',
    masterKey: 'master-test-key',
    envKey: 'test-env-key',
    projectId: 7,
    fetchImpl,
  });

  const found = await admin.findExperimentByFlag('probe');
  assert.equal(found.id, 2);
  assert.equal(urls.length, 2);
  assert.equal(
    urls[0],
    'http://127.0.0.1:1/api/v1/environments/test-env-key/experiments/',
  );
  assert.equal(
    urls[1],
    'http://127.0.0.1:1/api/v1/environments/test-env-key/experiments/?page=2',
  );
});

test('completeExperiment ships a variant by key and keeps control', async (t) => {
  const mock = await startMock();
  t.after(() => mock.close());
  const admin = createAdmin({
    apiUrl: mock.apiUrl,
    masterKey: 'master-test-key',
    envKey: 'test-env-key',
    projectId: 7,
  });

  const feature = await admin.createFeature({
    name: 'probe',
    initialValue: '{}',
    description: '',
  });
  const option = await admin.createMvOption({
    featureId: feature.id,
    value: '{"env":{}}',
    key: 'b',
  });
  await admin.createExperiment({
    featureId: feature.id,
    name: 'probe experiment',
    hypothesis: '',
    metrics: [],
    controlValue: '{}',
    options: [{ optionId: option.id, percentage: 100 }],
  });

  const experiment = await admin.findExperimentByFlag('probe');
  await admin.completeExperiment(experiment.id, { decision: 'ship', variant: 'b' });
  await admin.completeExperiment(experiment.id, { decision: 'keep_control' });

  const completions = mock.requests.filter((request) =>
    request.path.endsWith('/complete/'),
  );
  assert.equal(completions.length, 2);
  assert.deepEqual(completions[0].body, {
    rollout_decision: 'variant',
    rollout_variant: option.id,
  });
  assert.deepEqual(completions[1].body, { rollout_decision: 'control' });
});

test('completeExperiment rejects an unknown variant key', async (t) => {
  const mock = await startMock();
  t.after(() => mock.close());
  const admin = createAdmin({
    apiUrl: mock.apiUrl,
    masterKey: 'master-test-key',
    envKey: 'test-env-key',
    projectId: 7,
  });

  const feature = await admin.createFeature({
    name: 'probe',
    initialValue: '{}',
    description: '',
  });
  await admin.createExperiment({
    featureId: feature.id,
    name: 'probe experiment',
    hypothesis: '',
    metrics: [],
    controlValue: '{}',
    options: [],
  });
  const experiment = await admin.findExperimentByFlag('probe');

  await assert.rejects(
    () => admin.completeExperiment(experiment.id, { decision: 'ship', variant: 'zz' }),
    (error) => {
      assert.ok(error instanceof AdminError);
      assert.equal(error.status, 0);
      assert.match(error.message, /unknown variant zz/);
      return true;
    },
  );
});

test('a 4xx response throws AdminError with the response status', async () => {
  const calls = [];
  const fetchImpl = async (url, options) => {
    calls.push({ url, options });
    return new Response(JSON.stringify({ detail: 'simulated not found' }), {
      status: 404,
      headers: { 'content-type': 'application/json' },
    });
  };
  const admin = createAdmin({
    apiUrl: 'http://127.0.0.1:1/api/v1/',
    masterKey: 'master-test-key',
    envKey: 'test-env-key',
    projectId: 7,
    fetchImpl,
  });

  await assert.rejects(
    () => admin.getResults(99),
    (error) => {
      assert.ok(error instanceof AdminError);
      assert.equal(error.status, 404);
      assert.match(error.message, /simulated not found/);
      return true;
    },
  );
  assert.equal(calls.length, 1);
  assert.equal(
    calls[0].options.headers.Authorization,
    'Api-Key master-test-key',
  );
});

test('a transport failure throws AdminError with status 0', async () => {
  const admin = createAdmin({
    apiUrl: 'http://127.0.0.1:1/api/v1/',
    masterKey: 'master-test-key',
    envKey: 'test-env-key',
    projectId: 7,
    fetchImpl: async () => {
      throw new Error('simulated network failure');
    },
  });

  await assert.rejects(
    () => admin.startExperiment(1),
    (error) => {
      assert.ok(error instanceof AdminError);
      assert.equal(error.status, 0);
      assert.match(error.message, /simulated network failure/);
      return true;
    },
  );
});
