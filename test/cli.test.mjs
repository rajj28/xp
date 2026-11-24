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
        id: 30,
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