/**
 * test/cli.test.mjs - Tests for CLI (T3)
 * Uses injected fakes for all dependencies
 */

import { test, describe, beforeEach, afterEach } from 'node:test';
import { strict as assert } from 'node:assert';
import { main } from '../src/cli.mjs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { writeFileSync, unlinkSync, existsSync, readFileSync } from 'node:fs';

/**
 * Create fake dependencies for testing
 */
function createFakes() {
  const logs = { stdout: '', stderr: '' };
  let nowCounter = 1000000;

  const fakeUnits = {
    resolveUnit: (kind, opts = {}) => ({
      identifier: `xp-${kind}-${kind === 'run' ? 'transient' : 'stable'}`,
      transient: kind === 'run',
      kind,
      source: 'test',
    }),
    sha16: (str) => '0'.repeat(16),
  };

  // Using mutable objects so tests can override
  const fakeVariant = {
    VariantError: class VariantError extends Error {
      constructor(message) {
        super(message);
        this.name = 'VariantError';
      }
    },
    parseVariant: (value) => ({ env: {}, args: [], vars: {}, files: {}, unknownKeys: [] }),
    applyVariant: (cmd, variant) => ({ cmd, env: variant.env || {}, files: [], warnings: [] }),
  };

  const fakeRunner = {
    runCommand: async ({ cmd, env, cwd, files, metricRules, metricsFile }) => ({
      exitCode: 0,
      signal: null,
      durationMs: 42.5,
      metrics: {},
      warnings: [],
    }),
  };

  let evaluateCalls = [];
  let recordExposureCalls = [];
  let recordMetricsCalls = [];
  let flushCalls = [];

  const fakeFlagsmith = {
    evaluate: async (params) => {
      evaluateCalls.push(params);
      return {
        ok: true,
        found: true,
        enabled: true,
        value: '{"env":{"MODE":"test"}}',
        variant: 'test_variant',
        inExperiment: true,
        session: { id: 'session-1' },
      };
    },
    recordExposure: (session, flag, variant) => {
      recordExposureCalls.push({ session, flag, variant });
    },
    recordMetrics: (session, flag, metrics, { success }) => {
      recordMetricsCalls.push({ session, flag, metrics, success });
    },
    flush: async (session, options) => {
      flushCalls.push({ session, options });
      return { ok: true };
    },
    _reset: () => {
      evaluateCalls = [];
      recordExposureCalls = [];
      recordMetricsCalls = [];
      flushCalls = [];
    },
    _getCalls: () => ({ evaluateCalls, recordExposureCalls, recordMetricsCalls, flushCalls }),
  };

  let createdExperiment = null;
  let refreshed = false;
  let completed = null;
  let nextMetricId = 30;

  const fakeAdmin = {
    createAdmin: () => ({
      createFeature: async ({ name, initialValue, description }) => ({
        id: 10,
        name,
        initial_value: initialValue,
        description,
      }),
      createMvOption: async ({ featureId, value, key }) => ({
        id: 20 + featureId,
        feature: featureId,
        string_value: value,
        key,
      }),
      createMetric: async ({ name, event, aggregation, direction, description }) => ({
        id: nextMetricId++,
        name,
        event,
        aggregation,
        direction,
        description,
      }),
      createExperiment: async ({ featureId, name, hypothesis, metrics, controlValue, options }) => {
        createdExperiment = { featureId, name, hypothesis, metrics, controlValue, options };
        return {
          id: 40,
          feature: {
            id: featureId,
            name,
            type: 'MULTIVARIATE',
            initial_value: controlValue,
            multivariate_options: options.map((o, i) => ({ id: 100 + i, key: o.key || `opt${i}`, string_value: '{}' })),
          },
          name,
          hypothesis,
          metrics,
          experiment_rollout: { controlValue, options },
        };
      },
      startExperiment: async (id) => {},
      findExperimentByFlag: async (flag) => ({
        id: 40,
        name: flag,
        feature: {
          id: 10,
          name: flag,
          type: 'MULTIVARIATE',
          initial_value: '{}',
          multivariate_options: [{ id: 100, key: 'test_variant', string_value: '{"env":{"MODE":"test"}}' }],
        },
        metrics: [
          { id: 30, metric: 30, metric_name: 'duration_ms', aggregation: 'mean', direction: 'down', expected_direction: 'decrease' },
          { id: 31, metric: 31, metric_name: 'success', aggregation: 'occurrence', direction: 'up', expected_direction: 'increase' },
        ],
      }),
      refreshResults: async (id) => { refreshed = true; },
      getResults: async (id) => ({
        results: {
          payload: {
            metrics: [
              {
                metric_id: 30,
                variants: {
                  control: { n: 100, sum: 5000, sum_squares: 300000 },
                  test_variant: { n: 100, sum: 4500, sum_squares: 250000 },
                },
                inference: {
                  test_variant: { lift: -0.1, ci_low: -0.15, ci_high: -0.05, chance_to_win: 0.99 },
                },
              },
              {
                metric_id: 31,
                variants: {
                  control: { n: 100, sum: 80, sum_squares: 80 },
                  test_variant: { n: 100, sum: 90, sum_squares: 90 },
                },
                inference: {
                  test_variant: { lift: 0.125, ci_low: -0.05, ci_high: 0.3, chance_to_win: 0.85 },
                },
              },
            ],
            exposures_timeseries: {
              points: [{ bucket: '2026-01-01T00:00:00Z', new_identities: { control: 100, test_variant: 100 } }],
            },
          },
          metrics: [
            { id: 30, metric: 30, metric_name: 'duration_ms', aggregation: 'mean', direction: 'down', expected_direction: 'decrease' },
            { id: 31, metric: 31, metric_name: 'success', aggregation: 'occurrence', direction: 'up', expected_direction: 'increase' },
          ],
        },
      }),
      getExposures: async (id) => ({ exposures: null }),
      completeExperiment: async (id, { decision, variant }) => {
        completed = { decision, variant };
        return { id, status: 'completed' };
      },
    }),
    _getCreatedExperiment: () => createdExperiment,
    _getRefreshed: () => refreshed,
    _getCompleted: () => completed,
    _resetAdmin: () => { createdExperiment = null; refreshed = false; completed = null; },
  };

  const fakeConfig = {
    loadConfig: () => ({
      apiUrl: 'http://localhost:8000/api/v1/',
      eventsUrl: 'http://localhost:8000/api/',
      envKey: 'test-env-key',
      masterKey: 'test-master-key',
      projectId: 'test-project',
      timeoutMs: 2000,
    }),
    getMaskedConfig: (cfg) => ({
      apiUrl: cfg.apiUrl,
      eventsUrl: cfg.eventsUrl,
      envKey: 'test-env-k…',
      masterKey: 'test-mast…',
      projectId: 'test-proj…',
      timeoutMs: String(cfg.timeoutMs),
    }),
  };

  // Create a mutable deps object
  const deps = {
    units: fakeUnits,
    variant: fakeVariant,
    runner: fakeRunner,
    flagsmith: fakeFlagsmith,
    admin: fakeAdmin,
    config: fakeConfig,
    stdout: { write: (s) => (logs.stdout += s) },
    stderr: { write: (s) => (logs.stderr += s) },
    now: () => nowCounter++,
  };

  return { 
    deps, 
    logs, 
    fakeFlagsmith, 
    fakeRunner, 
    fakeVariant,
    fakeAdmin,
    fakeUnits,
    fakeConfig,
    nowCounter: () => nowCounter++ 
  };
}

describe('CLI - xp run', () => {
  test('exit code passthrough', async () => {
    const { deps, fakeRunner } = createFakes();
    fakeRunner.runCommand = async () => ({
      exitCode: 3,
      signal: null,
      durationMs: 10,
      metrics: {},
      warnings: [],
    });

    const code = await main(['run', 'test_flag', '--', 'node', '-e', 'process.exit(3)'], deps);
    assert.strictEqual(code, 3);
  });

  test('fail-open: Flagsmith error (ok:false)', async () => {
    const { deps, logs, fakeFlagsmith, fakeRunner } = createFakes();
    fakeFlagsmith.evaluate = async () => ({ ok: false, error: 'timeout' });
    let runCalled = false;
    fakeRunner.runCommand = async ({ cmd }) => {
      runCalled = true;
      assert.deepStrictEqual(cmd, ['echo', 'hello']);
      return { exitCode: 0, signal: null, durationMs: 10, metrics: {}, warnings: [] };
    };

    const code = await main(['run', 'test_flag', '--', 'echo', 'hello'], deps);
    assert.strictEqual(code, 0);
    assert.ok(runCalled);
    assert.ok(logs.stderr.includes('[xp] test_flag: Flagsmith error: timeout, running control'));
    const { recordExposureCalls, recordMetricsCalls } = fakeFlagsmith._getCalls();
    assert.strictEqual(recordExposureCalls.length, 0);
    assert.strictEqual(recordMetricsCalls.length, 0);
  });

  test('fail-open: flag not found', async () => {
    const { deps, logs, fakeFlagsmith, fakeRunner } = createFakes();
    fakeFlagsmith.evaluate = async () => ({ ok: true, found: false, enabled: false, value: null, variant: 'control', inExperiment: false, session: null });
    let runCalled = false;
    fakeRunner.runCommand = async ({ cmd }) => {
      runCalled = true;
      assert.deepStrictEqual(cmd, ['echo', 'hello']);
      return { exitCode: 0, signal: null, durationMs: 10, metrics: {}, warnings: [] };
    };

    const code = await main(['run', 'missing_flag', '--', 'echo', 'hello'], deps);
    assert.strictEqual(code, 0);
    assert.ok(runCalled);
    assert.ok(logs.stderr.includes('[xp] missing_flag: flag \'missing_flag\' not found, running control'));
  });

  test('fail-open: flag disabled (no warning)', async () => {
    const { deps, logs, fakeFlagsmith, fakeRunner } = createFakes();
    fakeFlagsmith.evaluate = async () => ({ ok: true, found: true, enabled: false, value: '{}', variant: 'control', inExperiment: false, session: null });
    let runCalled = false;
    fakeRunner.runCommand = async ({ cmd }) => {
      runCalled = true;
      return { exitCode: 0, signal: null, durationMs: 10, metrics: {}, warnings: [] };
    };

    const code = await main(['run', 'disabled_flag', '--', 'echo', 'hello'], deps);
    assert.strictEqual(code, 0);
    assert.ok(runCalled);
    // No warning for disabled flag per spec
    assert.ok(!logs.stderr.includes('running control'));
  });

  test('fail-open: variant parse error (VariantError)', async () => {
    const { deps, logs, fakeFlagsmith, fakeRunner, fakeVariant } = createFakes();
    fakeFlagsmith.evaluate = async () => ({ ok: true, found: true, enabled: true, value: 'invalid json', variant: 'bad', inExperiment: true, session: { id: 's1' } });
    fakeVariant.parseVariant = (value) => {
      if (value === 'invalid json') throw new fakeVariant.VariantError('not a valid variant');
      return { env: {}, args: [], vars: {}, files: {}, unknownKeys: [] };
    };
    let runCalled = false;
    fakeRunner.runCommand = async ({ cmd }) => {
      runCalled = true;
      return { exitCode: 0, signal: null, durationMs: 10, metrics: {}, warnings: [] };
    };

    const code = await main(['run', 'test_flag', '--', 'echo', 'hello'], deps);
    assert.strictEqual(code, 0);
    assert.ok(runCalled);
    assert.ok(logs.stderr.includes('[xp] test_flag: invalid variant: not a valid variant, running control'));
    const { recordExposureCalls, recordMetricsCalls } = fakeFlagsmith._getCalls();
    assert.strictEqual(recordExposureCalls.length, 0);
    assert.strictEqual(recordMetricsCalls.length, 0);
  });

  test('not in experiment: no events sent', async () => {
    const { deps, fakeFlagsmith, fakeRunner } = createFakes();
    fakeFlagsmith.evaluate = async () => ({ ok: true, found: true, enabled: true, value: '{}', variant: 'control', inExperiment: false, session: { id: 's1' } });
    fakeRunner.runCommand = async () => ({ exitCode: 0, signal: null, durationMs: 10, metrics: {}, warnings: [] });

    await main(['run', 'test_flag', '--', 'echo', 'hello'], deps);

    const { recordExposureCalls, recordMetricsCalls, flushCalls } = fakeFlagsmith._getCalls();
    assert.strictEqual(recordExposureCalls.length, 0);
    assert.strictEqual(recordMetricsCalls.length, 0);
    assert.strictEqual(flushCalls.length, 0);
  });

  test('in experiment: exposure before runCommand, metrics after', async () => {
    const { deps, fakeFlagsmith, fakeRunner } = createFakes();
    const order = [];
    fakeFlagsmith.evaluate = async () => {
      order.push('evaluate');
      return { ok: true, found: true, enabled: true, value: '{}', variant: 'test_var', inExperiment: true, session: { id: 's1' } };
    };
    fakeFlagsmith.recordExposure = (session, flag, variant) => {
      order.push('recordExposure');
      assert.strictEqual(variant, 'test_var');
    };
    fakeFlagsmith.recordMetrics = (session, flag, metrics, { success }) => {
      order.push('recordMetrics');
      assert.ok(metrics.duration_ms > 0);
      assert.strictEqual(success, true);
    };
    fakeFlagsmith.flush = async () => {
      order.push('flush');
      return { ok: true };
    };
    fakeRunner.runCommand = async () => {
      order.push('runCommand');
      return { exitCode: 0, signal: null, durationMs: 42.5, metrics: {}, warnings: [] };
    };

    await main(['run', 'test_flag', '--', 'echo', 'hello'], deps);

    // Verify order: evaluate -> recordExposure -> runCommand -> recordMetrics -> flush
    assert.deepStrictEqual(order, ['evaluate', 'recordExposure', 'runCommand', 'recordMetrics', 'flush']);
  });

  test('argument handling: -- keeps args with spaces and placeholders', async () => {
    const { deps, fakeRunner } = createFakes();
    let receivedCmd = null;
    fakeRunner.runCommand = async ({ cmd }) => {
      receivedCmd = cmd;
      return { exitCode: 0, signal: null, durationMs: 10, metrics: {}, warnings: [] };
    };

    await main(['run', 'test_flag', '--', 'node', '-e', 'console.log("hello world")', '{{placeholder}}'], deps);

    assert.deepStrictEqual(receivedCmd, ['node', '-e', 'console.log("hello world")', '{{placeholder}}']);
  });

  test('--log-json writes valid JSON line', async () => {
    const { deps, logs, fakeRunner, fakeFlagsmith } = createFakes();
    const logFile = join(tmpdir(), `xp-test-${Date.now()}.jsonl`);
    let runCalled = false;
    fakeRunner.runCommand = async () => { runCalled = true; return { exitCode: 0, signal: null, durationMs: 42.5, metrics: { custom_metric: 123 }, warnings: [] }; };
    fakeFlagsmith.evaluate = async () => ({ ok: true, found: true, enabled: true, value: '{}', variant: 'test_var', inExperiment: true, session: { id: 's1' } });

    await main(['run', 'test_flag', '--log-json', logFile, '--', 'echo', 'hello'], deps);

    assert.ok(existsSync(logFile));
    const content = readFileSync(logFile, 'utf8').trim();
    const entry = JSON.parse(content);
    assert.strictEqual(entry.flag, 'test_flag');
    assert.strictEqual(entry.variant, 'test_var');
    assert.strictEqual(entry.inExperiment, true);
    assert.strictEqual(entry.failOpen, false);
    assert.strictEqual(entry.exitCode, 0);
    assert.strictEqual(entry.durationMs, 42.5);
    assert.strictEqual(entry.metrics.custom_metric, 123);
    assert.ok(typeof entry.overheadMs === 'number');
    unlinkSync(logFile);
  });

  test('--dry-run prints variant and command, runs nothing', async () => {
    const { deps, logs, fakeRunner, fakeFlagsmith } = createFakes();
    fakeFlagsmith.evaluate = async () => ({ ok: true, found: true, enabled: true, value: '{"env":{"MODE":"test"}}', variant: 'test_var', inExperiment: true, session: { id: 's1' } });
    let runCalled = false;
    fakeRunner.runCommand = async () => { runCalled = true; return { exitCode: 0, signal: null, durationMs: 10, metrics: {}, warnings: [] }; };

    const code = await main(['run', 'test_flag', '--dry-run', '--', 'echo', 'hello'], deps);

    assert.strictEqual(code, 0);
    assert.ok(!runCalled);
    assert.ok(logs.stdout.includes('Variant:'));
    assert.ok(logs.stdout.includes('Command:'));
  });

  test('verbose output includes overhead', async () => {
    const { deps, logs, fakeRunner, fakeFlagsmith } = createFakes();
    fakeFlagsmith.evaluate = async () => ({ ok: true, found: true, enabled: true, value: '{}', variant: 'test_var', inExperiment: true, session: { id: 's1' } });
    fakeRunner.runCommand = async () => ({ exitCode: 0, signal: null, durationMs: 42.5, metrics: {}, warnings: [] });

    await main(['run', 'test_flag', '--verbose', '--', 'echo', 'hello'], deps);

    assert.ok(logs.stderr.includes('[xp] test_flag unit=run variant=test_var inExperiment=true exit=0 duration=42.5ms overhead='));
  });

  test('traits are passed to evaluate', async () => {
    const { deps, fakeRunner, fakeFlagsmith } = createFakes();
    let receivedTraits = null;
    fakeFlagsmith.evaluate = async (params) => {
      receivedTraits = params.traits;
      return { ok: true, found: true, enabled: true, value: '{}', variant: 'control', inExperiment: false, session: null };
    };
    fakeRunner.runCommand = async () => ({ exitCode: 0, signal: null, durationMs: 10, metrics: {}, warnings: [] });

    await main(['run', 'test_flag', '--trait', 'custom=value', '--', 'echo', 'hello'], deps);

    assert.ok(receivedTraits.xp_os);
    assert.ok(receivedTraits.xp_ci);
    assert.strictEqual(receivedTraits.custom, 'value');
  });

  test('--metric and --metrics-file passed to runner', async () => {
    const { deps, fakeRunner } = createFakes();
    let receivedRules = null;
    let receivedMetricsFile = null;
    fakeRunner.runCommand = async ({ metricRules, metricsFile }) => {
      receivedRules = metricRules;
      receivedMetricsFile = metricsFile;
      return { exitCode: 0, signal: null, durationMs: 10, metrics: {}, warnings: [] };
    };

    await main(['run', 'test_flag', '--metric', 'time=(\\d+)ms', '--metrics-file', '/tmp/metrics.json', '--', 'echo', 'hello'], deps);

    assert.strictEqual(receivedRules.length, 1);
    assert.strictEqual(receivedRules[0].name, 'time');
    assert.ok(receivedRules[0].regex instanceof RegExp);
    assert.strictEqual(receivedMetricsFile, '/tmp/metrics.json');
  });
});

describe('CLI - xp init', () => {
  test('creates feature, variants, metrics, experiment with equal split', async () => {
    const { deps, logs, fakeAdmin } = createFakes();
    const adminClient = fakeAdmin.createAdmin();

    const code = await main([
      'init', 'test_flag',
      '--control', '{"env":{"MODE":"control"}}',
      '--variant', 'a={"env":{"MODE":"a"}}',
      '--variant', 'b={"env":{"MODE":"b"}}',
      '--hypothesis', 'Test hypothesis',
    ], deps);

    assert.strictEqual(code, 0);
    assert.ok(logs.stdout.includes('feature: 10'));
    assert.ok(logs.stdout.includes('experiment: 40'));
    assert.ok(logs.stdout.includes('variant: a -> option'));
    assert.ok(logs.stdout.includes('variant: b -> option'));
    assert.ok(logs.stdout.includes('metric: duration_ms'));
    assert.ok(logs.stdout.includes('metric: success'));
  });

  test('custom split percentages', async () => {
    const { deps, fakeAdmin } = createFakes();

    await main([
      'init', 'test_flag',
      '--control', '{}',
      '--variant', 'a={}',
      '--split', '30',
    ], deps);

    const created = fakeAdmin._getCreatedExperiment();
    assert.ok(created);
    // One variant should get first percentage (30), control gets remainder
    assert.deepStrictEqual(created.options.map(o => o.percentage), [30]);
  });

  test('missing --control fails', async () => {
    const { deps, logs } = createFakes();
    const code = await main(['init', 'test_flag', '--variant', 'a={}'], deps);
    assert.strictEqual(code, 2);
    assert.ok(logs.stderr.includes('--control is required'));
  });

  test('invalid variant format fails', async () => {
    const { deps, logs } = createFakes();
    const code = await main(['init', 'test_flag', '--control', '{}', '--variant', 'invalid'], deps);
    assert.strictEqual(code, 2);
    assert.ok(logs.stderr.includes('invalid variant format'));
  });

  test('invalid metric format fails', async () => {
    const { deps, logs } = createFakes();
    const code = await main(['init', 'test_flag', '--control', '{}', '--variant', 'a={}', '--metric', 'bad'], deps);
    assert.strictEqual(code, 2);
    assert.ok(logs.stderr.includes('invalid metric format'));
  });
});

describe('CLI - xp results', () => {
  test('prints formatted table', async () => {
    const { deps, logs } = createFakes();

    const code = await main(['results', 'test_flag'], deps);

    assert.strictEqual(code, 0);
    assert.ok(logs.stdout.includes('Variant'));
    assert.ok(logs.stdout.includes('control'));
    assert.ok(logs.stdout.includes('test_variant'));
    assert.ok(logs.stdout.includes('Statistics:'));
    assert.ok(logs.stdout.includes('winner:'));
  });

  test('--json prints raw JSON', async () => {
    const { deps, logs } = createFakes();

    const code = await main(['results', 'test_flag', '--json'], deps);

    assert.strictEqual(code, 0);
    assert.ok(logs.stdout.includes('"results"'));
    assert.ok(logs.stdout.includes('"payload"'));
  });

  test('--primary uses the experiment definitions with a payload-only results response', async () => {
    const { deps, fakeAdmin, logs } = createFakes();
    const client = fakeAdmin.createAdmin();
    fakeAdmin.createAdmin = () => client;
    const response = await client.getResults();
    delete response.results.metrics;
    client.getResults = async () => response;

    assert.equal(await main(['results', 'test_flag', '--primary', 'success'], deps), 0);
    assert.match(logs.stdout, /^duration_ms \(lower is better\)$/m);
    assert.match(logs.stdout, /^success \(higher is better\) \[primary\]$/m);
    assert.match(logs.stdout, /winner: -\n  significant: no/);
    assert.match(logs.stdout, /recommendation: keep control/);

    logs.stdout = '';
    assert.equal(await main(['results', 'test_flag', '--primary', 'success', '--json'], deps), 0);
    assert.equal(logs.stdout, JSON.stringify(response, null, 2) + '\n');
  });

  test('unknown --primary exits 2 and lists the experiment metric names', async () => {
    const { deps, fakeAdmin, logs } = createFakes();

    assert.equal(await main(['results', 'test_flag', '--refresh', '--primary', 'bytes'], deps), 2);
    assert.match(logs.stderr, /unknown --primary .*bytes.*duration_ms, success/);
    assert.equal(logs.stdout, '');
    assert.equal(fakeAdmin._getRefreshed(), false);
  });

  test('--refresh calls refreshResults', async () => {
    const { deps, fakeAdmin } = createFakes();

    await main(['results', 'test_flag', '--refresh'], deps);

    assert.ok(fakeAdmin._getRefreshed());
  });

  test('missing flag fails', async () => {
    const { deps, logs } = createFakes();
    const code = await main(['results'], deps);
    assert.strictEqual(code, 2);
    assert.ok(logs.stderr.includes('missing <flag>'));
  });

  test('experiment not found fails', async () => {
    const { deps, logs, fakeAdmin } = createFakes();
    // Override the createAdmin method to return a mock that returns null for findExperimentByFlag
    deps.admin = {
      createAdmin: () => ({
        findExperimentByFlag: async () => null,
      }),
    };

    const code = await main(['results', 'nonexistent'], deps);
    assert.strictEqual(code, 1);
    assert.ok(logs.stderr.includes('no experiment found'));
  });
});

describe('CLI - xp ship', () => {
  test('calls completeExperiment with ship decision', async () => {
    const { deps, logs, fakeAdmin } = createFakes();

    const code = await main(['ship', 'test_flag', 'test_variant'], deps);

    assert.strictEqual(code, 0);
    assert.deepStrictEqual(fakeAdmin._getCompleted(), { decision: 'ship', variant: 'test_variant' });
    assert.ok(logs.stdout.includes('Rollout decision: ship'));
  });

  test('control variant calls keep_control', async () => {
    const { deps, fakeAdmin } = createFakes();

    await main(['ship', 'test_flag', 'control'], deps);

    assert.deepStrictEqual(fakeAdmin._getCompleted(), { decision: 'keep_control', variant: 'control' });
  });

  test('missing args fails', async () => {
    const { deps, logs } = createFakes();
    const code = await main(['ship', 'test_flag'], deps);
    assert.strictEqual(code, 2);
    assert.ok(logs.stderr.includes('missing <flag> <variantKey|control>'));
  });

  test('experiment not found fails', async () => {
    const { deps, logs } = createFakes();
    // Override the createAdmin method to return a mock that returns null for findExperimentByFlag
    deps.admin = {
      createAdmin: () => ({
        findExperimentByFlag: async () => null,
      }),
    };

    const code = await main(['ship', 'nonexistent', 'control'], deps);
    assert.strictEqual(code, 1);
    assert.ok(logs.stderr.includes('no experiment found'));
  });
});

describe('CLI - usage errors', () => {
  test('unknown command exits 2', async () => {
    const { deps, logs } = createFakes();
    const code = await main(['unknown'], deps);
    assert.strictEqual(code, 2);
    assert.ok(logs.stderr.includes('unknown command'));
  });

  test('no command exits 2 with usage', async () => {
    const { deps, logs } = createFakes();
    const code = await main([], deps);
    assert.strictEqual(code, 2);
    assert.ok(logs.stderr.includes('Usage:'));
  });

  test('run missing -- separator exits 2', async () => {
    const { deps, logs } = createFakes();
    const code = await main(['run', 'test_flag', 'echo', 'hello'], deps);
    assert.strictEqual(code, 2);
    assert.ok(logs.stderr.includes('missing -- separator'));
  });

  test('run no command exits 2', async () => {
    const { deps, logs } = createFakes();
    const code = await main(['run', 'test_flag', '--'], deps);
    assert.strictEqual(code, 2);
    assert.ok(logs.stderr.includes('no command provided'));
  });
});

describe('CLI - secrets not in output', () => {
  test('config keys masked in verbose output', async () => {
    const { deps, logs } = createFakes();
    // The config is loaded but not printed in normal operation
    // Only masked config would be printed if explicitly logged
    const code = await main(['run', 'test_flag', '--verbose', '--', 'echo', 'hello'], deps);
    assert.strictEqual(code, 0);
    // Verify no raw keys appear in stderr
    assert.ok(!logs.stderr.includes('test-env-key'));
    assert.ok(!logs.stderr.includes('test-master-key'));
    assert.ok(!logs.stderr.includes('test-project'));
  });
});

describe('CLI - vars shorthand', () => {
  test('creates string-valued documents, sanitized keys, and an equal split', async () => {
    const { deps, fakeAdmin } = createFakes();
    const client = fakeAdmin.createAdmin();
    const original = client.createMvOption;
    const variants = [];
    client.createMvOption = async input => {
      variants.push(input);
      return original(input);
    };
    fakeAdmin.createAdmin = () => client;

    const code = await main(['init', 'gzip', '--vars', 'level.name=06,1,fit+🌟'], deps);

    assert.equal(code, 0);
    const created = fakeAdmin._getCreatedExperiment();
    assert.deepEqual(JSON.parse(created.controlValue), { vars: { 'level.name': '06' } });
    assert.deepEqual(variants.map(({ key, value }) => [key, JSON.parse(value)]), [
      ['level_name_1', { vars: { 'level.name': '1' } }],
      ['level_name_fit__', { vars: { 'level.name': 'fit+🌟' } }],
    ]);
    assert.deepEqual(created.options.map(({ percentage }) => percentage), [100 / 3, 100 / 3]);
  });

  test('rejects malformed or mixed shorthand before contacting admin', async () => {
    for (const [args, message] of [
      [['--vars', 'level=6,1', '--control', '{}'], /cannot be combined/],
      [['--vars', 'level=6,1', '--variant', 'one={}'], /cannot be combined/],
      [['--vars', '=6,1'], /non-empty name/],
      [['--vars', 'level=6'], /at least two values/],
      [['--vars', 'level=6,6'], /values must be unique/],
      [['--vars', 'level=6,fast+a,fast/a'], /sanitized keys must be unique/],
    ]) {
      const { deps, fakeAdmin, logs } = createFakes();
      fakeAdmin.createAdmin = () => assert.fail('admin was called');
      assert.equal(await main(['init', 'gzip', ...args], deps), 2);
      assert.match(logs.stderr, message);
    }
  });
});

describe('CLI - repeated runs', () => {
  test('uses fresh units and a bounded pool, logs each result, and summarizes failed runs', async t => {
    const { deps, logs, fakeFlagsmith, fakeRunner, fakeUnits } = createFakes();
    const logPath = join(tmpdir(), `xp-repeat-${process.pid}.jsonl`);
    t.after(() => { if (existsSync(logPath)) unlinkSync(logPath); });

    let units = 0;
    const resolveUnit = fakeUnits.resolveUnit;
    fakeUnits.resolveUnit = (kind, options) => ({ ...resolveUnit(kind, options), identifier: `unit-${++units}` });
    const evaluate = fakeFlagsmith.evaluate;
    fakeFlagsmith.evaluate = async options => {
      const result = await evaluate(options);
      if (options.identity === 'unit-3') return { ok: true, found: true, enabled: false };
      if (options.identity === 'unit-4') return { ...result, variant: 'control' };
      return result;
    };

    let active = 0;
    let peak = 0;
    let started = 0;
    fakeRunner.runCommand = () => assert.fail('repeat used the terminal runner');
    fakeRunner.runQuietly = async ({ cmd, metricRules }) => {
      assert.deepEqual(cmd, ['echo', 'bytes=72']);
      const match = metricRules[0].regex.exec(cmd[1]);
      const index = ++started;
      peak = Math.max(peak, ++active);
      await new Promise(setImmediate);
      active--;
      return { exitCode: index === 2 ? 7 : 0, durationMs: index * 10, metrics: { bytes: Number(match?.[1]) }, warnings: [] };
    };

    const code = await main([
      'run', 'gzip', '--repeat', '4', '--jobs', '2', '--unit', 'run', '--metric', 'bytes=(\\d+)',
      '--trait', 'pool=repeat', '--log-json', logPath, '--', 'echo', 'bytes=72',
    ], deps);

    assert.equal(code, 1);
    assert.equal(peak, 2);
    const calls = fakeFlagsmith._getCalls();
    assert.deepEqual(calls.evaluateCalls.map(({ identity }) => identity), ['unit-1', 'unit-2', 'unit-3', 'unit-4']);
    assert.ok(calls.evaluateCalls.every(({ transient, traits }) => transient && traits.pool === 'repeat'));
    assert.deepEqual(calls.recordMetricsCalls.map(({ metrics, success }) => [metrics.bytes, success]), [[72, true], [72, false], [72, true]]);
    assert.equal(calls.recordExposureCalls.length, 3);
    assert.equal(calls.flushCalls.length, 3);
    const rows = readFileSync(logPath, 'utf8').trim().split('\n').map(line => JSON.parse(line));
    assert.deepEqual(rows.map(({ identifier, failOpen, exitCode }) => [identifier, failOpen, exitCode]), [
      ['unit-1', false, 0], ['unit-2', false, 7], ['unit-3', true, 0], ['unit-4', false, 0],
    ]);
    assert.match(logs.stdout, /^test_variant: n=2 ok=1 mean duration_ms=15\.0$/m);
    assert.match(logs.stdout, /^control: n=2 ok=2 mean duration_ms=35\.0$/m);
    assert.match(logs.stdout, /^xp: 4 runs, 1 non-zero exits, 1 failed open$/m);
    assert.match(logs.stderr, /^xp: 4\/4 runs finished$/m);
  });

  test('defaults to one job, passes the metrics file, and reports every tenth of a batch', async () => {
    const { deps, fakeRunner, logs } = createFakes();
    let active = 0;
    fakeRunner.runCommand = async ({ metricsFile }) => {
      assert.equal(metricsFile, 'metrics.json');
      assert.equal(++active, 1);
      await new Promise(setImmediate);
      active--;
      return { exitCode: 0, durationMs: 10, metrics: {}, warnings: [] };
    };

    assert.equal(await main(['run', 'gzip', '--repeat', '21', '--metrics-file', 'metrics.json', '--', 'echo', 'ok'], deps), 0);
    assert.deepEqual(logs.stderr.trim().split('\n'), Array.from({ length: 10 }, (_, i) => `xp: ${(i + 1) * 2}/21 runs finished`));
    assert.match(logs.stdout, /^xp: 21 runs, 0 non-zero exits, 0 failed open$/m);
  });

  test('real runner captures both streams for metrics without echoing them', async t => {
    const { deps, logs, fakeFlagsmith } = createFakes();
    delete deps.runner;
    const echoed = [];
    for (const stream of [process.stdout, process.stderr]) {
      const write = stream.write;
      t.mock.method(stream, 'write', function (chunk, ...args) {
        if (String(chunk).includes('xp-quiet-probe')) echoed.push(String(chunk));
        return write.call(this, chunk, ...args);
      });
    }

    const code = await main([
      'run', 'gzip', '--repeat', '2', '--jobs', '2',
      '--metric', 'bytes=xp-quiet-probe-stdout=(\\d+)', '--metric', 'size=xp-quiet-probe-stderr=(\\d+)',
      '--', process.execPath, '-e', 'console.log("xp-quiet-probe-stdout=67"); console.error("xp-quiet-probe-stderr=43")',
    ], deps);

    assert.equal(code, 0, logs.stderr);
    assert.deepEqual(echoed, []);
    assert.deepEqual(fakeFlagsmith._getCalls().recordMetricsCalls.map(({ metrics }) => [metrics.bytes, metrics.size]), [[67, 43], [67, 43]]);
  });

  test('file overlays run alone even when other jobs are available', async () => {
    const { deps, fakeRunner, fakeVariant } = createFakes();
    let assignments = 0;
    fakeVariant.applyVariant = cmd => ({
      cmd,
      env: {},
      files: ++assignments === 2 ? [{ path: 'overlay.txt', content: 'variant' }] : [],
      warnings: [],
    });
    let active = 0;
    const order = [];
    fakeRunner.runCommand = async ({ files }) => {
      const kind = files.length ? 'overlay' : 'plain';
      order.push(`start ${kind}`);
      if (files.length) assert.equal(active, 0);
      active++;
      await new Promise(setImmediate);
      active--;
      order.push(`end ${kind}`);
      return { exitCode: 0, durationMs: 10, metrics: {}, warnings: [] };
    };

    assert.equal(await main(['run', 'gzip', '--repeat', '3', '--jobs', '3', '--', 'echo', 'ok'], deps), 0);
    assert.deepEqual(order, ['start plain', 'end plain', 'start overlay', 'end overlay', 'start plain', 'end plain']);
  });

  test('rejects invalid counts, stable units, and shared metrics files before evaluating', async () => {
    for (const [args, message] of [
      [['--repeat', '0'], /--repeat must be a positive integer/],
      [['--jobs', '1.5'], /--jobs must be a positive integer/],
      [['--repeat', '2', '--unit', 'machine'], /the same unit always gets the same variant/],
      [['--repeat', '2', '--unit-id', 'custom'], /the same unit always gets the same variant/],
      [['--repeat', '2', '--jobs', '2', '--metrics-file', 'metrics.json'], /runs would share the file/],
    ]) {
      const { deps, fakeFlagsmith, logs } = createFakes();
      assert.equal(await main(['run', 'gzip', ...args, '--', 'echo', 'ok'], deps), 2);
      assert.match(logs.stderr, message);
      assert.equal(fakeFlagsmith._getCalls().evaluateCalls.length, 0);
    }
  });

  test('explicit --repeat 1 preserves stable units and the exact exit code', async () => {
    const { deps, logs, fakeRunner, fakeFlagsmith } = createFakes();
    fakeRunner.runQuietly = () => assert.fail('single run should have terminal output');
    fakeRunner.runCommand = async () => ({ exitCode: 7, durationMs: 10, metrics: {}, warnings: [] });
    assert.equal(await main(['run', 'gzip', '--repeat', '1', '--unit', 'machine', '--', 'echo', 'ok'], deps), 7);
    assert.equal(fakeFlagsmith._getCalls().evaluateCalls[0].transient, false);
    assert.equal(logs.stdout, '');
    assert.equal(logs.stderr, '');
  });
});

function injectClock(deps) {
  const sleeps = [];
  let now = 0;
  deps.now = () => now;
  deps.sleep = async ms => { sleeps.push(ms); now += ms; };
  return sleeps;
}

describe('CLI - waiting for results', () => {
  test('refreshes once then polls stale and missing timestamps, prints fresh JSON', async () => {
    const { deps, fakeAdmin, logs } = createFakes();
    const sleeps = injectClock(deps);
    const order = [];
    const client = fakeAdmin.createAdmin();
    fakeAdmin.createAdmin = () => client;
    client.refreshResults = async id => order.push(['refresh', id]);
    const requested = '2026-11-24T12:50:33.072307Z';
    const responses = [
      { results: { as_of: requested, refresh_requested_at: null } },
      { results: { as_of: '2026-11-24T12:50:33.072306Z', refresh_requested_at: requested } },
      { results: { as_of: requested, refresh_requested_at: requested } },
    ];
    let reads = 0;
    client.getResults = async id => {
      order.push(['get', id]);
      return responses[reads++];
    };

    assert.equal(await main(['results', 'gzip', '--refresh', '--wait', '--json'], deps), 0);
    assert.deepEqual(order, [['refresh', 40], ['get', 40], ['get', 40], ['get', 40]]);
    assert.deepEqual(sleeps, [5000, 5000]);
    assert.deepEqual(JSON.parse(logs.stdout), responses[2]);
    assert.equal(logs.stderr, '');
  });

  test('times out at the deadline and prints the last fetched response', async () => {
    const { deps, fakeAdmin, logs } = createFakes();
    const sleeps = injectClock(deps);
    const client = fakeAdmin.createAdmin();
    fakeAdmin.createAdmin = () => client;
    let reads = 0;
    client.getResults = async () => ({ results: { payload: { poll: ++reads } } });

    const code = await main(['results', 'gzip', '--wait', '--wait-timeout', '6', '--json'], deps);

    assert.equal(code, 1);
    assert.ok(fakeAdmin._getRefreshed());
    assert.deepEqual(sleeps, [5000, 1000]);
    assert.equal(reads, 2);
    assert.deepEqual(JSON.parse(logs.stdout), { results: { payload: { poll: 2 } } });
    assert.match(logs.stderr, /timed out after 6s/);
  });
});

// Simulated Flagsmith result, with every arm above the inference floor.
function experimentResults(key, srmPValue = 0.5) {
  return {
    results: {
      as_of: '2026-11-24T12:50:33.368642Z',
      refresh_requested_at: '2026-11-24T12:50:33.072307Z',
      payload: {
        srm_p_value: srmPValue,
        metrics: [{
          metric_id: 30,
          variants: { control: { n: 60, sum: 5000 }, [key]: { n: 60, sum: 4100 } },
          inference: { [key]: { ci_low: -0.2, ci_high: -0.05, chance_to_win: 0.99 } },
        }],
      },
    },
  };
}

describe('CLI - xp ab', () => {
  for (const [bound, n, sum, blocked] of [
    ['max=100', 60, 6000, false],
    ['max=99', 60, 6000, true],
    ['min=0.8', 60, 36, true],
    ['min=0.8', 60, 51, false],
    ['min=0.8', 59, 59, true],
  ]) {
    test(`--guardrail checks ${bound} with n=${n} and sum=${sum}`, async () => {
      const { deps, fakeAdmin, logs } = createFakes();
      const client = fakeAdmin.createAdmin();
      fakeAdmin.createAdmin = () => client;
      const response = experimentResults('level_1');
      response.results.payload.metrics.push({ metric_id: 32, variants: { level_1: { n, sum } } });
      client.getResults = async () => response;
      const code = await main([
        'ab', 'gzip', '--vars', 'level=6,1', '--runs', '1', '--max-runs', '1',
        '--metric', 'score=score=(\\d+):up', '--guardrail', `score:${bound}`, '--ship', '--', 'echo', 'score=9',
      ], deps);
      assert.equal(code, 0, logs.stderr);
      assert.match(logs.stdout, blocked ? /guardrail BLOCK/ : /guardrail PASS/);
      if (blocked) {
        assert.equal(fakeAdmin._getCompleted(), null);
        assert.match(logs.stdout, /Experiment remains running/);
      } else {
        assert.deepEqual(fakeAdmin._getCompleted(), { decision: 'ship', variant: 'level_1' });
      }
    });
  }

  test('--ship uses the selected custom primary metric', async () => {
    const { deps, fakeAdmin, logs } = createFakes();
    const client = fakeAdmin.createAdmin();
    fakeAdmin.createAdmin = () => client;
    const response = experimentResults('level_1');
    const [duration] = response.results.payload.metrics;
    response.results.payload.metrics.push({
      metric_id: 32,
      variants: { control: { n: 60, sum: 5000 }, level_1: { n: 60, sum: 5500 } },
      inference: { level_1: { chance_to_win: 0.97 } },
    });
    duration.inference.level_1.chance_to_win = 0.0097;
    client.getResults = async () => response;

    const code = await main([
      'ab', 'gzip', '--vars', 'level=6,1', '--runs', '1', '--max-runs', '1',
      '--metric', 'score=score=(\\d+):up', '--primary', 'score', '--ship', '--', 'echo', 'score=9',
    ], deps);

    assert.equal(code, 0, logs.stderr);
    assert.match(logs.stdout, /^score \(higher is better\) \[primary\]$/m);
    assert.match(logs.stdout, /recommendation: ship level_1/);
    assert.deepEqual(fakeAdmin._getCompleted(), { decision: 'ship', variant: 'level_1' });
  });

  test('rejects an unknown --primary before creating an experiment', async () => {
    const { deps, fakeAdmin, logs } = createFakes();
    fakeAdmin.createAdmin = () => assert.fail('admin was called');

    const code = await main([
      'ab', 'gzip', '--vars', 'level=6,1', '--metric', 'score=score=(\\d+):up',
      '--primary', 'bytes', '--', 'echo', 'score=9',
    ], deps);

    assert.equal(code, 2);
    assert.match(logs.stderr, /unknown --primary .*bytes.*duration_ms, success, score/);
  });

  test('starts, measures, waits for fresh results, then ships the recommended key', async () => {
    const { deps, fakeAdmin, fakeRunner, fakeFlagsmith, logs } = createFakes();
    const sleeps = injectClock(deps);
    const client = fakeAdmin.createAdmin();
    fakeAdmin.createAdmin = () => client;
    const order = [];
    const metrics = [];
    const originalCreateMetric = client.createMetric;
    client.createMetric = async input => {
      metrics.push(input);
      return originalCreateMetric(input);
    };
    const originalComplete = client.completeExperiment;
    client.startExperiment = async id => order.push(['start', id]);
    client.refreshResults = async id => order.push(['refresh', id]);
    client.getResults = async id => {
      order.push(['get', id]);
      const response = experimentResults('level_1');
      if (!sleeps.length) response.results.as_of = '2026-11-24T12:50:32Z';
      return response;
    };
    client.completeExperiment = async (id, options) => {
      order.push(['complete', id]);
      return originalComplete(id, options);
    };
    let active = 0;
    let peak = 0;
    fakeRunner.runCommand = async ({ cmd, metricRules }) => {
      order.push(['run']);
      assert.deepEqual(cmd, ['echo', 'bytes:total=70 level:up:20 score=9']);
      assert.deepEqual(metricRules.map(({ name, regex }) => [name, regex.exec(cmd[1])?.[1]]), [
        ['bytes', '70'], ['level', '20'], ['score', '9'],
      ]);
      peak = Math.max(peak, ++active);
      await new Promise(setImmediate);
      active--;
      return { exitCode: 4, durationMs: 10, metrics: { bytes: 70, level: 20, score: 9 }, warnings: [] };
    };

    const code = await main([
      'ab', 'gzip', '--vars', 'level=6,1', '--runs', '2', '--jobs', '2', '--max-runs', '2', '--ship',
      '--metric', 'bytes=bytes:total=(\\d+)', '--metric', 'level=level:up:(\\d+):down',
      '--metric', 'score=score=(\\d+):up', '--', 'echo', 'bytes:total=70 level:up:20 score=9',
    ], deps);

    assert.equal(code, 0, logs.stderr);
    assert.equal(peak, 2);
    assert.deepEqual(order, [['start', 40], ['run'], ['run'], ['refresh', 40], ['get', 40], ['get', 40], ['complete', 40]]);
    assert.deepEqual(sleeps, [5000]);
    assert.equal(fakeAdmin._getCreatedExperiment().hypothesis, 'gzip: does the variant beat control?');
    assert.deepEqual(metrics.map(({ name, event, aggregation, direction }) => [name, event, aggregation, direction]), [
      ['duration_ms', 'gzip.duration_ms', 'mean', 'down'], ['success', 'gzip.success', 'occurrence', 'up'],
      ['bytes', 'gzip.bytes', 'mean', 'down'], ['level', 'gzip.level', 'mean', 'down'], ['score', 'gzip.score', 'mean', 'up'],
    ]);
    assert.deepEqual(fakeFlagsmith._getCalls().recordMetricsCalls.map(({ metrics, success }) => [metrics.bytes, success]), [[70, false], [70, false]]);
    assert.deepEqual(fakeAdmin._getCompleted(), { decision: 'ship', variant: 'level_1' });
    assert.match(logs.stdout, /recommendation: ship level_1/);
    assert.match(logs.stdout, /Variant 'level_1' \(option 30\) will be served to all units/);
    assert.match(logs.stderr, /50 runs per arm/);
  });

  test('defaults to 120 serial runs and prints the exact ship command for JSON variants', async () => {
    const { deps, fakeAdmin, fakeRunner, fakeFlagsmith, logs } = createFakes();
    const client = fakeAdmin.createAdmin();
    fakeAdmin.createAdmin = () => client;
    client.getResults = async () => experimentResults('test_variant');
    let assigned = 0;
    const evaluate = fakeFlagsmith.evaluate;
    fakeFlagsmith.evaluate = async options => ({
      ...await evaluate(options), variant: assigned++ % 2 === 0 ? 'control' : 'test_variant',
    });
    let runs = 0;
    let active = 0;
    fakeRunner.runCommand = async () => {
      runs++;
      assert.equal(++active, 1);
      await new Promise(setImmediate);
      active--;
      return { exitCode: 0, durationMs: 10, metrics: {}, warnings: [] };
    };

    const code = await main([
      'ab', 'gzip', '--control', '{}', '--variant', 'test_variant={}', '--hypothesis', 'Reduce compressed size', '--', 'echo', 'ok',
    ], deps);

    assert.equal(code, 0);
    assert.equal(runs, 120);
    assert.equal(fakeAdmin._getCreatedExperiment().hypothesis, 'Reduce compressed size');
    assert.equal(fakeAdmin._getCompleted(), null);
    assert.match(logs.stdout, /^xp ship gzip test_variant$/m);
    assert.doesNotMatch(logs.stderr, /50 runs per arm/);
  });

  test('tops up a skewed split in batches with the same jobs before refreshing results', async () => {
    const { deps, fakeAdmin, fakeFlagsmith, fakeRunner, logs } = createFakes();
    // Simulate a 72/48 split, then a 4/1 split, then a 2/1 split.
    const assignments = [
      ...Array(72).fill('control'), ...Array(48).fill('level_1'),
      'control', 'level_1', 'control', 'control', 'control',
      'level_1', 'control', 'control',
    ];
    let assigned = 0;
    const evaluate = fakeFlagsmith.evaluate;
    fakeFlagsmith.evaluate = async options => {
      const variant = assignments[assigned++];
      assert.ok(variant, 'unexpected extra assignment');
      return { ...await evaluate(options), variant };
    };

    let started = 0;
    let finished = 0;
    const active = [0, 0, 0];
    const peak = [0, 0, 0];
    const run = fakeRunner.runCommand;
    fakeRunner.runCommand = async options => {
      const index = ++started;
      const batch = index <= 120 ? 0 : index <= 125 ? 1 : 2;
      peak[batch] = Math.max(peak[batch], ++active[batch]);
      await new Promise(setImmediate);
      active[batch]--;
      finished++;
      return run(options);
    };
    const client = fakeAdmin.createAdmin();
    fakeAdmin.createAdmin = () => client;
    client.refreshResults = async id => {
      assert.equal(id, 40);
      assert.equal(finished, 128);
    };
    client.getResults = async () => experimentResults('level_1');

    const code = await main(['ab', 'gzip', '--vars', 'level=6,1', '--jobs', '2', '--', 'echo', 'ok'], deps);

    assert.equal(code, 0, logs.stderr);
    assert.equal(started, 128);
    assert.deepEqual(peak, [2, 2, 2]);
    assert.deepEqual(logs.stderr.match(/^xp: .*; running \d+ more$/gm), [
      'xp: level_1 has 48 runs (< 50); running 5 more',
      'xp: level_1 has 49 runs (< 50); running 3 more',
    ]);
    assert.doesNotMatch(logs.stderr, /reached --max-runs/);
  });

  test('caps attempts and warns before results when failed runs leave an arm short', async () => {
    const { deps, fakeAdmin, fakeFlagsmith, fakeRunner, logs } = createFakes();
    // Simulated assignments: null fails open to control. The fourth command fails.
    const assignments = ['control', null, 'level_1', 'level_1', 'control'];
    let assigned = 0;
    const evaluate = fakeFlagsmith.evaluate;
    fakeFlagsmith.evaluate = async options => {
      const variant = assignments[assigned++];
      assert.notEqual(variant, undefined, 'exceeded --max-runs');
      if (variant === null) return { ok: false, error: 'simulated timeout' };
      return { ...await evaluate(options), variant };
    };
    let runs = 0;
    const run = fakeRunner.runCommand;
    fakeRunner.runCommand = async options => ({ ...await run(options), exitCode: ++runs === 4 ? 7 : 0 });
    const client = fakeAdmin.createAdmin();
    fakeAdmin.createAdmin = () => client;
    client.getResults = async () => {
      assert.equal(runs, 5);
      assert.match(logs.stderr, /^xp: warning: reached --max-runs 5; level_1 has 1 runs \(< 2\)$/m);
      return experimentResults('level_1');
    };

    const code = await main([
      'ab', 'gzip', '--vars', 'level=6,1', '--runs', '4', '--min-per-arm', '2', '--max-runs', '5', '--', 'echo', 'ok',
    ], deps);

    assert.equal(code, 0, logs.stderr);
    assert.equal(runs, 5);
    assert.deepEqual(logs.stderr.match(/^xp: .*; running \d+ more$/gm), [
      'xp: control has 1 runs (< 2); running 1 more',
    ]);
    assert.match(logs.stdout, /recommendation: ship level_1/);
  });

  test('runs no extra batch when all arms meet --min-per-arm', async () => {
    const { deps, fakeAdmin, fakeFlagsmith, logs } = createFakes();
    const assignments = ['control', 'level_1', 'level_9', 'control', 'level_1', 'level_9'];
    let assigned = 0;
    const evaluate = fakeFlagsmith.evaluate;
    fakeFlagsmith.evaluate = async options => {
      const variant = assignments[assigned++];
      assert.ok(variant, 'unexpected extra assignment');
      return { ...await evaluate(options), variant };
    };
    const client = fakeAdmin.createAdmin();
    fakeAdmin.createAdmin = () => client;
    client.getResults = async () => experimentResults('level_1');

    const code = await main(['ab', 'gzip', '--vars', 'level=6,1,9', '--runs', '6', '--min-per-arm', '2', '--', 'echo', 'ok'], deps);

    assert.equal(code, 0, logs.stderr);
    assert.equal(assigned, 6);
    assert.doesNotMatch(logs.stderr, /; running \d+ more|reached --max-runs/);
  });

  test('rejects invalid top-up limits before creating an experiment', async () => {
    for (const [options, message] of [
      [['--min-per-arm', '0'], /--min-per-arm must be a positive integer/],
      [['--max-runs', '3.5'], /--max-runs must be a positive integer/],
      [['--max-runs', '3'], /--max-runs must be at least --runs/],
    ]) {
      const { deps, fakeAdmin, logs } = createFakes();
      fakeAdmin.createAdmin = () => assert.fail('admin was called');
      assert.equal(await main(['ab', 'gzip', '--vars', 'level=6,1', '--runs', '4', ...options, '--', 'echo', 'ok'], deps), 2);
      assert.match(logs.stderr, message);
    }
  });

  test('keeps control when the results table recommends it, even with --ship', async () => {
    const { deps, fakeAdmin, logs } = createFakes();
    const client = fakeAdmin.createAdmin();
    fakeAdmin.createAdmin = () => client;
    client.getResults = async () => experimentResults('level_1', 0.001);

    const code = await main(['ab', 'gzip', '--vars', 'level=6,1', '--runs', '1', '--ship', '--', 'echo', 'ok'], deps);

    assert.equal(code, 0);
    assert.equal(fakeAdmin._getCompleted(), null);
    assert.match(logs.stdout, /recommendation: keep control/);
    assert.match(logs.stdout, /No variant won\. Nothing was shipped\./);
    assert.match(logs.stderr, /reached --max-runs 3/);
  });

  test('does not ship when fresh results time out', async () => {
    const { deps, fakeAdmin, logs } = createFakes();
    const sleeps = injectClock(deps);
    const client = fakeAdmin.createAdmin();
    fakeAdmin.createAdmin = () => client;
    client.getResults = async () => {
      const response = experimentResults('level_1');
      response.results.as_of = '2026-11-24T12:50:32Z';
      return response;
    };

    const code = await main(['ab', 'gzip', '--vars', 'level=6,1', '--runs', '1', '--ship', '--', 'echo', 'ok'], deps);

    assert.equal(code, 1);
    assert.equal(sleeps.reduce((total, duration) => total + duration, 0), 180_000);
    assert.match(logs.stdout, /recommendation: ship level_1/);
    assert.match(logs.stderr, /timed out after 180s/);
    assert.equal(fakeAdmin._getCompleted(), null);
  });

  test('fails for invalid regexes before setup and propagates setup and rollout failures', async () => {
    const args = ['ab', 'gzip', '--vars', 'level=6,1', '--runs', '1', '--max-runs', '1', '--ship'];
    for (const stage of ['validation', 'startExperiment', 'completeExperiment']) {
      const { deps, fakeAdmin, fakeFlagsmith, logs } = createFakes();
      const client = fakeAdmin.createAdmin();
      fakeAdmin.createAdmin = () => client;
      client.getResults = async () => experimentResults('level_1');
      if (stage === 'validation') {
        fakeAdmin.createAdmin = () => assert.fail('admin was called');
        assert.equal(await main([...args, '--metric', 'bytes=[', '--', 'echo', 'ok'], deps), 2);
        assert.match(logs.stderr, /invalid metric regex/);
      } else {
        client[stage] = async () => { throw new Error(`${stage} failed`); };
        assert.equal(await main([...args, '--', 'echo', 'ok'], deps), 1);
        assert.ok(logs.stderr.includes(`${stage} failed`));
      }
      assert.equal(fakeFlagsmith._getCalls().evaluateCalls.length, stage === 'completeExperiment' ? 1 : 0);
    }
  });

  test('help includes the runnable ab example', async () => {
    const { deps, logs } = createFakes();
    assert.equal(await main(['help'], deps), 2);
    assert.match(logs.stderr, /--min-per-arm N.*default 50/);
    assert.match(logs.stderr, /--max-runs N.*default 3 times --runs/);
    assert.ok(logs.stderr.includes("xp ab gzip --vars level=6,1 --runs 120 --jobs 4 --metric bytes='bytes=(\\d+)' --ship -- node quickstart/work.mjs {{level}}"));
  });
});

describe('CLI - output for people and for CI', () => {
  const strip = text => text.replace(/\x1b\[[\d;]*m/g, '');

  test('results --markdown prints a Markdown report', async () => {
    const { deps, logs } = createFakes();
    deps.env = {};
    assert.equal(await main(['results', 'test_flag', '--markdown'], deps), 0);
    assert.match(logs.stdout, /^### xp · `test_flag`: /m);
    assert.match(logs.stdout, /^\| metric \| variant \| n \| mean \| lift \| 95% CI \| chance to win \|$/m);
    assert.ok(!logs.stdout.includes('Statistics:'));
  });

  test('in GitHub Actions the report is appended to the job summary', async () => {
    const { deps, logs } = createFakes();
    const file = join(tmpdir(), `xp-summary-${process.pid}-${Date.now()}.md`);
    writeFileSync(file, '# earlier step\n');
    deps.env = { GITHUB_STEP_SUMMARY: file };
    try {
      assert.equal(await main(['results', 'test_flag'], deps), 0);
      assert.ok(logs.stdout.includes('Statistics:'), 'the terminal still gets the table');
      const summary = readFileSync(file, 'utf8');
      assert.ok(summary.startsWith('# earlier step\n'), 'appends, never overwrites');
      assert.match(summary, /^### xp · `test_flag`: /m);
    } finally {
      unlinkSync(file);
    }
  });

  test('a terminal gets colour and a one-line verdict; a pipe gets neither', async () => {
    const piped = createFakes();
    piped.deps.env = {};
    await main(['results', 'test_flag'], piped.deps);
    assert.ok(!piped.logs.stdout.includes('\x1b['));
    assert.ok(!/^ (SHIP|KEEP control|NO VERDICT YET) /m.test(piped.logs.stdout));

    const { deps, logs } = createFakes();
    deps.stdout.isTTY = true;
    deps.env = {};
    await main(['results', 'test_flag'], deps);
    assert.ok(logs.stdout.includes('\x1b['));
    assert.match(strip(logs.stdout), /^ (SHIP \S+|KEEP control|NO VERDICT YET) {2}/m);
    assert.equal(strip(logs.stdout).split('\n')[0], piped.logs.stdout.split('\n')[0]);
  });

  test('a terminal gets one live progress bar instead of milestone lines', async () => {
    const { deps, fakeRunner, logs } = createFakes();
    fakeRunner.runCommand = async () => ({ exitCode: 0, durationMs: 10, metrics: {}, warnings: [] });
    deps.stderr.isTTY = true;
    deps.env = {};
    assert.equal(await main(['run', 'gzip', '--repeat', '20', '--jobs', '2', '--', 'echo', 'ok'], deps), 0);
    const err = strip(logs.stderr);
    assert.ok(!err.includes('runs finished'));
    assert.equal(err.split('\r').length - 1, 20, 'one redraw per finished run');
    assert.match(err, /▕█{24}▏ 20\/20 {2}\S+ \d+/);
    assert.ok(err.endsWith('\n'));
  });
});
