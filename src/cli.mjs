/**
 * CLI parsing and experiment workflows, exported as main(argv, deps).
 * SPEC 4.7.
 */

import { parseArgs } from 'node:util';
import { fork } from 'node:child_process';
import { setTimeout as sleep } from 'node:timers/promises';
import { fileURLToPath } from 'node:url';
import { loadConfig, getMaskedConfig } from './config.mjs';
import { renderResults, formatResultsJson, formatVerdict, renderMarkdown } from './format.mjs';
import { styler, bar } from './style.mjs';
import { appendFileSync } from 'node:fs';

class UsageError extends Error {}

const experimentOptions = {
  control: { type: 'string' },
  variant: { type: 'string', multiple: true },
  vars: { type: 'string' },
  metric: { type: 'string', multiple: true },
  hypothesis: { type: 'string' },
};

/**
 * Default dependencies - loaded lazily so xp help stays fast
 * @returns {Object}
 */
async function getDefaultDeps() {
  const [units, variant, flagsmith, admin] = await Promise.all([
    import('./units.mjs'),
    import('./variant.mjs'),
    import('./flagsmith.mjs'),
    import('./admin.mjs'),
  ]);
  return {
    units: units.default || units,
    variant: variant.default || variant,
    flagsmith: flagsmith.default || flagsmith,
    admin: admin.default || admin,
    config: { loadConfig, getMaskedConfig },
    stdout: process.stdout,
    stderr: process.stderr,
    now: () => Date.now(),
    sleep,
  };
}

/**
 * Main CLI entry point
 * @param {string[]} argv - Command line arguments (without node and script path)
 * @param {Object} [deps] - Dependency injection for testing
 * @returns {Promise<number>} Exit code
 */
export async function main(argv, deps = null) {
  const d = deps || await getDefaultDeps();
  const { stdout, stderr } = d;

  // First pass: find the command (first positional that's not a global option)
  // Global options are --help/-h, --version/-v
  let command = null;
  let commandArgs = [];
  let i = 0;
  while (i < argv.length) {
    const arg = argv[i];
    if (arg === '--help' || arg === '-h' || arg === '--version' || arg === '-v') {
      i++;
      continue;
    }
    // This is the command
    command = arg;
    commandArgs = argv.slice(i + 1);
    break;
  }

  // Handle global options
  const globalArgs = parseArgs({
    args: argv,
    options: {
      help: { type: 'boolean', short: 'h' },
      version: { type: 'boolean', short: 'v' },
    },
    allowPositionals: true,
    strict: false,
  });
  const globalValues = globalArgs.values;

  if (!globalValues.version && (globalValues.help || !command)) {
    printUsage(stderr);
    return 2;
  }

  if (globalValues.version) {
    stdout.write('xp 0.0.1\n');
    return 0;
  }

  try {
    switch (command) {
      case 'run':
        return await runCommand(commandArgs, d);
      case 'connect':
        return await connectCommand(commandArgs, d);
      case 'init':
        return await initCommand(commandArgs, d);
      case 'results':
        return await resultsCommand(commandArgs, d);
      case 'ship':
        return await shipCommand(commandArgs, d);
      case 'ab':
        return await abCommand(commandArgs, d);
      case 'help':
        printUsage(stderr);
        return 2;
      default:
        stderr.write(`[xp] unknown command: ${command}\n`);
        printUsage(stderr);
        return 2;
    }
  } catch (error) {
    if (error instanceof Error) {
      stderr.write(`[xp] ${error.message}\n`);
    } else {
      stderr.write(`[xp] ${String(error)}\n`);
    }
    const parseError = typeof error?.code === 'string' && error.code.startsWith('ERR_PARSE_ARGS');
    return error instanceof UsageError || parseError ? 2 : 1;
  }
}

function printUsage(stderr) {
  stderr.write(`Usage: xp <command> [options]

Commands:
  xp connect <flag> --vars NAME=A,B [--url URL] [--project NAME] [--environment NAME] -- <command...>
    Connect to Flagsmith, create an experiment, and print a CircleCI step.

  xp run <flag> [--repeat N] [--jobs J] [options] -- <command...>
    Run a command as a Flagsmith experiment.

  xp init <flag> (--vars NAME=A,B | --control JSON --variant KEY=JSON [...]) [options]
    Create a multivariate flag and experiment in Flagsmith.

  xp results <flag> [--refresh] [--wait [--wait-timeout S]] [--primary NAME] [--json]
    Show experiment results.
    --primary NAME  Metric used to decide the winner (default duration_ms).

  xp ship <flag> <variantKey|control>
    Complete an experiment and roll out a variant.

  xp ab <flag> (--vars NAME=A,B | --control JSON --variant KEY=JSON [...]) [options] -- <command...>
    Create and start an experiment, run the command, and wait for results.
    Options: --runs N, --jobs J, --metric NAME=REGEX[:up|:down], --primary NAME, --hypothesis TEXT, --ship
    --guardrail NAME:min=VALUE or NAME:max=VALUE checks the candidate before rollout
    --min-per-arm N  Successful runs without fallback required per arm (default 50).
    --max-runs N     Cap on total attempts (default 3 times --runs).
    xp ab gzip --vars level=6,1 --runs 120 --jobs 4 --metric bytes='bytes=(\\d+)' --ship -- node quickstart/work.mjs {{level}}

  xp help
    Show this help.

Run 'xp <command> --help' for command-specific options.
`);
}

function splitCommandArgs(args, action) {
  const separatorIndex = args.indexOf('--');
  if (separatorIndex === -1) {
    throw new UsageError(`${action}: missing -- separator before command`);
  }
  const [flag, ...options] = args.slice(0, separatorIndex);
  const command = args.slice(separatorIndex + 1);
  if (command.length === 0) {
    throw new UsageError(`${action}: no command provided`);
  }
  if (!flag || flag.startsWith('-')) {
    throw new UsageError(`${action}: missing <flag>`);
  }
  return { flag, command, options };
}

function positiveInteger(value, option) {
  const number = Number(value);
  if (!Number.isSafeInteger(number) || number < 1) {
    throw new UsageError(`${option} must be a positive integer`);
  }
  return number;
}

function parseMetricRules(entries = [], action) {
  const metricRules = [];
  const initMetrics = [];
  for (const entry of entries) {
    const eq = entry.indexOf('=');
    const name = eq > 0 ? entry.slice(0, eq) : '';
    const rawRegex = entry.slice(eq + 1);
    const suffix = action === 'ab' ? /:(up|down)$/.exec(rawRegex) : null;
    const regex = suffix ? rawRegex.slice(0, suffix.index) : rawRegex;
    if (!name || !regex || (action === 'ab' && name.includes(':'))) {
      throw new UsageError(`${action}: invalid metric format: ${entry} (expected NAME=REGEX)`);
    }
    try {
      metricRules.push({ name, regex: new RegExp(regex, 'm') });
    } catch (e) {
      throw new UsageError(`${action}: invalid metric regex: ${regex} (${e.message})`);
    }
    initMetrics.push(`${name}:mean:${suffix?.[1] ?? 'down'}`);
  }
  return { metricRules, initMetrics };
}

function validatePrimary(primary, metricNames, action) {
  if (primary !== undefined && !metricNames.includes(primary)) {
    throw new UsageError(`${action}: unknown --primary '${primary}'. Available metrics: ${metricNames.join(', ') || '(none)'}`);
  }
}

function parseGuardrails(entries, metricNames) {
  return (entries ?? []).map(entry => {
    const match = /^([^:=]+):(min|max)=(-?(?:\d+(?:\.\d+)?|\.\d+))$/.exec(entry);
    if (!match || !Number.isFinite(Number(match[3]))) {
      throw new UsageError('ab: --guardrail expects NAME:min=VALUE or NAME:max=VALUE');
    }
    const [, name, bound, limit] = match;
    if (!metricNames.includes(name)) throw new UsageError(`ab: unknown --guardrail metric '${name}'`);
    return { name, bound, limit: Number(limit) };
  });
}

function checkGuardrails(results, definitions, guardrails, key, minSamples) {
  const metrics = results?.results?.payload?.metrics ?? [];
  const arm = name => metrics.find(metric =>
    metric.metric_id === definitions.find(definition => definition.metric_name === name)?.metric
  )?.variants?.[key];
  const runCount = arm('duration_ms')?.n;
  const required = Math.max(minSamples, Number.isSafeInteger(runCount) ? runCount : 0);
  return guardrails.map(({ name, bound, limit }) => {
    const data = arm(name);
    const rule = `${name} ${bound === 'min' ? '>=' : '<='} ${limit}`;
    if (!Number.isSafeInteger(runCount) || !Number.isSafeInteger(data?.n) || data.n < required || !Number.isFinite(data.sum)) {
      return { pass: false, detail: `${rule}: insufficient measurements (need ${required})` };
    }
    const mean = data.sum / data.n;
    const pass = bound === 'min' ? mean >= limit : mean <= limit;
    return { pass, detail: `${rule}: observed mean ${mean.toPrecision(8)} (n=${data.n})` };
  });
}

async function runCommand(args, deps) {
  const { flag, command, options } = splitCommandArgs(args, 'run');
  const runOptions = parseRunOptions(options);
  const count = positiveInteger(runOptions.repeat ?? '1', '--repeat');
  const jobs = positiveInteger(runOptions.jobs ?? '1', '--jobs');
  if (count > 1 && ((runOptions.unit ?? 'run') !== 'run' || runOptions['unit-id'] !== undefined)) {
    throw new UsageError('run: --repeat requires fresh run units because the same unit always gets the same variant');
  }
  if (jobs > 1 && runOptions['metrics-file'] !== undefined) {
    throw new UsageError('run: --metrics-file cannot be used with --jobs > 1 because runs would share the file');
  }

  const { metricRules } = parseMetricRules(runOptions.metric, 'run');
  const userTraits = {};
  for (const t of runOptions.trait || []) {
    const eq = t.indexOf('=');
    if (eq < 1) {
      throw new UsageError(`run: invalid trait: ${t} (expected KEY=VALUE)`);
    }
    userTraits[t.slice(0, eq)] = t.slice(eq + 1);
  }
  const { exitCode } = await runBatch({ flag, command, runOptions, metricRules, userTraits }, { count, jobs }, deps);
  return exitCode;
}

async function runBatch(options, { count, jobs }, deps) {
  const { stdout, stderr } = deps;
  const runner = deps.runner ?? { runCommand: (await import('./runner.mjs')).runCommand, runQuietly };
  const arms = new Map();
  let failures = 0;
  let failedOpen = 0;
  function tally({ variantKey, exitCode, durationMs, failOpen }) {
    const arm = arms.get(variantKey) ?? { n: 0, ok: 0, duration: 0, eligible: 0 };
    arm.n++;
    arm.ok += Number(exitCode === 0);
    arm.duration += durationMs;
    arm.eligible += Number(exitCode === 0 && !failOpen);
    arms.set(variantKey, arm);
    failures += Number(exitCode !== 0);
    failedOpen += Number(failOpen);
  }

  if (count === 1 || options.runOptions['dry-run']) {
    const result = await runSingle(options, runner.runCommand, deps);
    if (!options.runOptions['dry-run']) tally(result);
    return { exitCode: result.exitCode, arms };
  }

  const runQuiet = runner.runQuietly ?? runner.runCommand;
  const active = new Set();
  let overlayDone = Promise.resolve();
  function execute(options) {
    // File overlays must be restored before another child can use the same working tree.
    const hasOverlay = options.files.length > 0;
    const ready = hasOverlay ? Promise.all(active) : overlayDone;
    const running = ready.then(() => runQuiet(options));
    const done = running.then(() => active.delete(done), () => active.delete(done));
    active.add(done);
    if (hasOverlay) overlayDone = done;
    return running;
  }

  const interval = Math.max(1, Math.floor(count / 10));
  const style = styler(stderr, deps.env ?? process.env);
  const live = style.on && Boolean(stderr.isTTY);
  function progress() {
    const perArm = [...arms].map(([key, arm]) => `${style.bold(key)} ${arm.n}`).join(style.dim(' · '));
    const failed = failures ? style.red(`  ${failures} failed`) : '';
    stderr.write(`\r\x1b[2K  ${style.green(bar(finished, count))} ${String(finished).padStart(String(count).length)}/${count}  ${perArm}${failed}`);
  }
  let started = 0;
  let finished = 0;
  let interrupted = false;
  async function worker() {
    while (!interrupted && started < count) {
      started++;
      let result;
      try {
        result = await runSingle(options, execute, deps);
      } catch (error) {
        interrupted = true;
        throw error;
      }
      tally(result);
      ++finished;
      if (live) progress();
      else if (finished % interval === 0) stderr.write(`xp: ${finished}/${count} runs finished\n`);
    }
  }
  const workers = await Promise.allSettled(Array.from({ length: Math.min(count, jobs) }, worker));
  if (live) stderr.write('\n');
  const rejected = workers.find(worker => worker.status === 'rejected');
  if (rejected) throw rejected.reason;

  const out = styler(stdout, deps.env ?? process.env);
  for (const [key, { n, ok, duration }] of arms) {
    stdout.write(`${out.bold(key)}: n=${n} ok=${ok} mean duration_ms=${(duration / n).toFixed(1)}\n`);
  }
  stdout.write(`xp: ${count} runs, ${failures} non-zero exits, ${failedOpen} failed open\n`);
  return { exitCode: failures === 0 ? 0 : 1, arms };
}

async function runSingle({ flag, command, runOptions, metricRules, userTraits }, execute, deps) {
  const { units, variant, flagsmith, config, stdout, stderr, now } = deps;

  // Load config. `run` needs only XP_ENV_KEY; without it xp fails open (see evaluate below).
  const cfg = config.loadConfig();

  // Resolve unit
  const unitKind = runOptions.unit || 'run';
  const unitResult = units.resolveUnit(unitKind, {
    unitId: runOptions['unit-id'],
    cwd: process.cwd(),
    env: process.env,
  });

  // Build traits
  const traits = {
    xp_os: process.platform,
    xp_ci: String(!!process.env.CI),
  };
  Object.assign(traits, userTraits);

  const startTime = now();

  // Evaluate flag. Without an environment key, fail open without calling Flagsmith.
  const evalResult = cfg.envKey
    ? await flagsmith.evaluate({
        apiUrl: cfg.apiUrl,
        eventsUrl: cfg.eventsUrl,
        envKey: cfg.envKey,
        flag,
        identity: unitResult.identifier,
        transient: unitResult.transient,
        traits,
        timeoutMs: cfg.timeoutMs,
      })
    : { ok: false, error: 'XP_ENV_KEY is not set' };

  // Fail-open cases
  let failOpenReason = null;
  let useEmptyVariant = false;

  if (!evalResult.ok) {
    failOpenReason = `Flagsmith error: ${evalResult.error}`;
    useEmptyVariant = true;
  } else if (!evalResult.found) {
    failOpenReason = `flag '${flag}' not found`;
    useEmptyVariant = true;
  } else if (!evalResult.enabled) {
    // Flag exists but disabled - run control silently (no warning per spec)
    useEmptyVariant = true;
  } else {
    // Check variant validity
    try {
      variant.parseVariant(evalResult.value, { cwd: process.cwd() });
    } catch (e) {
      if (e instanceof variant.VariantError) {
        failOpenReason = `invalid variant: ${e.message}`;
        useEmptyVariant = true;
      } else {
        throw e;
      }
    }
  }

  let variantValue = '';
  let variantKey = 'control';
  let inExperiment = false;
  let session = null;

  if (!useEmptyVariant) {
    variantValue = evalResult.value;
    variantKey = evalResult.variant || 'control';
    inExperiment = evalResult.inExperiment;
    session = evalResult.session;
  }

  // Parse and apply variant
  const parsedVariant = variant.parseVariant(variantValue, { cwd: process.cwd() });
  const applied = variant.applyVariant(command, parsedVariant, { cwd: process.cwd() });

  // Warnings from variant application
  for (const w of applied.warnings) {
    stderr.write(`[xp] ${w}\n`);
  }

  // Fail-open warning
  if (failOpenReason) {
    stderr.write(`[xp] ${flag}: ${failOpenReason}, running control\n`);
  }

  // Dry run
  if (runOptions['dry-run']) {
    stdout.write(`Variant: ${JSON.stringify(parsedVariant)}\n`);
    stdout.write(`Command: ${applied.cmd.join(' ')}\n`);
    if (Object.keys(applied.env).length > 0) {
      stdout.write(`Env: ${JSON.stringify(applied.env)}\n`);
    }
    if (applied.files.length > 0) {
      stdout.write(`Files: ${applied.files.map(f => f.path).join(', ')}\n`);
    }
    return { exitCode: 0 };
  }

  // Record exposure BEFORE command if in experiment
  if (inExperiment && session) {
    flagsmith.recordExposure(session, flag, variantKey);
  }

  // Run command
  const runResult = await execute({
    cmd: applied.cmd,
    env: { ...process.env, ...applied.env },
    cwd: process.cwd(),
    files: applied.files,
    metricRules,
    metricsFile: runOptions['metrics-file'],
  });

  const endTime = now();
  const overheadMs = Math.round(endTime - startTime - runResult.durationMs);

  // Record metrics if in experiment
  if (inExperiment && session) {
    const metrics = {
      duration_ms: runResult.durationMs,
      ...runResult.metrics,
    };
    const success = runResult.exitCode === 0;
    flagsmith.recordMetrics(session, flag, metrics, { success });
    await flagsmith.flush(session, { timeoutMs: 3000 });
  }

  // Log JSON
  if (runOptions['log-json']) {
    const logEntry = {
      ts: new Date(startTime).toISOString(),
      flag,
      unitKind: unitResult.kind,
      identifier: unitResult.identifier,
      variant: variantKey,
      inExperiment,
      failOpen: useEmptyVariant, // any fallback to control, including a disabled flag
      exitCode: runResult.exitCode,
      durationMs: runResult.durationMs,
      metrics: runResult.metrics,
      overheadMs,
    };
    try {
      await appendJsonLine(runOptions['log-json'], logEntry);
    } catch (e) {
      stderr.write(`[xp] failed to write log-json: ${e.message}\n`);
    }
  }

  // Verbose output
  if (runOptions.verbose) {
    stderr.write(
      `[xp] ${flag} unit=${unitResult.kind} variant=${variantKey} inExperiment=${inExperiment} exit=${runResult.exitCode} duration=${runResult.durationMs.toFixed(1)}ms overhead=${overheadMs}ms\n`
    );
  }

  // Print runner warnings
  for (const w of runResult.warnings) {
    stderr.write(`[xp] ${w}\n`);
  }

  return { variantKey, exitCode: runResult.exitCode, durationMs: runResult.durationMs, failOpen: useEmptyVariant };
}

function parseRunOptions(args) {
  const { values, positionals } = parseArgs({
    args,
    options: {
      unit: { type: 'string' },
      repeat: { type: 'string' },
      jobs: { type: 'string' },
      'unit-id': { type: 'string' },
      metric: { type: 'string', multiple: true },
      'metrics-file': { type: 'string' },
      trait: { type: 'string', multiple: true },
      'log-json': { type: 'string' },
      'dry-run': { type: 'boolean' },
      verbose: { type: 'boolean' },
    },
    allowPositionals: true,
    strict: true,
  });
  if (positionals.length > 0) {
    throw new UsageError(`run: unknown option: ${positionals[0]}`);
  }
  return values;
}

function expandVars(initValues) {
  if (initValues.vars === undefined) return initValues;
  if (initValues.control !== undefined || initValues.variant !== undefined) {
    throw new UsageError('--vars cannot be combined with --control or --variant');
  }
  const separator = initValues.vars.indexOf('=');
  const name = initValues.vars.slice(0, Math.max(0, separator));
  if (!name) throw new UsageError('--vars requires a non-empty name in NAME=A,B');

  const values = initValues.vars.slice(separator + 1).split(',');
  if (values.length < 2) throw new UsageError('--vars requires at least two values');
  if (new Set(values).size !== values.length) throw new UsageError('--vars values must be unique');

  const keys = values.map(value => `${name}_${value}`.replace(/[^A-Za-z0-9_-]/gu, '_'));
  if (new Set(keys).size !== keys.length) throw new UsageError('--vars sanitized keys must be unique');

  const documents = values.map(value => JSON.stringify({ vars: { [name]: value } }));
  return {
    ...initValues,
    control: documents[0],
    variant: documents.slice(1).map((document, index) => `${keys[index + 1]}=${document}`),
  };
}

async function connectCommand(args, deps) {
  const { flag, command, options } = splitCommandArgs(args, 'connect');
  const { values } = parseArgs({ args: options, options: {
    vars: { type: 'string' }, url: { type: 'string' },
    project: { type: 'string' }, environment: { type: 'string' },
  }});
  if (!values.vars) throw new UsageError('connect: --vars NAME=A,B is required');
  expandVars({ vars: values.vars });
  const { connect } = await import('./connect.mjs');
  return connect({ flag, values, command, admin: deps.admin, output: deps.stdout,
    initialize: async cfg => initCommand([flag, '--vars', values.vars, '--start'], {
      ...deps, config: { ...deps.config, loadConfig: () => cfg },
    }),
  });
}

async function initCommand(args, deps) {
  const [flag, ...options] = args;
  if (!flag || flag.startsWith('-')) throw new UsageError('init: missing <flag>');

  const { values } = parseArgs({
    args: options,
    options: {
      ...experimentOptions,
      split: { type: 'string' },
      start: { type: 'boolean' },
    },
  });
  const created = await initExperiment(flag, values, deps);
  return typeof created === 'number' ? created : 0;
}

async function initExperiment(flag, values, deps) {
  const { admin, config, stdout, stderr } = deps;
  const initValues = expandVars(values);

  if (!initValues.control) {
    stderr.write('[xp] init: --control is required\n');
    return 2;
  }

  // Validate control as JSON
  try {
    JSON.parse(initValues.control);
  } catch {
    stderr.write('[xp] init: --control value must be valid JSON\n');
    return 2;
  }

  const cfg = config.loadConfig();
  const missing = [];
  if (!cfg.masterKey) missing.push('XP_MASTER_KEY');
  if (!cfg.projectId) missing.push('XP_PROJECT_ID');
  if (!cfg.envKey) missing.push('XP_ENV_KEY');
  if (missing.length > 0) {
    stderr.write(`[xp] missing required config: ${missing.join(', ')}\n`);
    return 2;
  }

  // Validate all variants, metrics, and split BEFORE creating any resources
  // Validate variants
  const variantEntries = initValues.variant || [];
  if (variantEntries.length === 0) {
    stderr.write('[xp] init: at least one --variant is required\n');
    return 2;
  }
  for (const v of variantEntries) {
    const eqIndex = v.indexOf('=');
    if (eqIndex === -1) {
      stderr.write(`[xp] init: invalid variant format: ${v} (expected KEY=JSON)\n`);
      return 2;
    }
    const key = v.slice(0, eqIndex);
    const value = v.slice(eqIndex + 1);
    if (!key || !value) {
      stderr.write(`[xp] init: invalid variant format: ${v} (expected KEY=JSON)\n`);
      return 2;
    }
    // Validate that value is valid JSON
    try {
      JSON.parse(value);
    } catch {
      stderr.write(`[xp] init: invalid JSON in variant value: ${v}\n`);
      return 2;
    }
  }

  // Validate metrics
  for (const m of initValues.metric || []) {
    const [name, aggregation, direction] = m.split(':', 3);
    if (!name || !aggregation || !direction) {
      stderr.write(`[xp] init: invalid metric format: ${m} (expected NAME:AGG:DIR)\n`);
      return 2;
    }
    // Validate aggregation
    // Only the aggregations the admin API accepts (src/admin.mjs AGGREGATIONS).
    if (!['mean', 'sum', 'count', 'occurrence'].includes(aggregation)) {
      stderr.write(`[xp] init: invalid metric aggregation: ${aggregation} (expected mean, sum, count, occurrence)\n`);
      return 2;
    }
    // Validate direction
    if (!['up', 'down'].includes(direction)) {
      stderr.write(`[xp] init: invalid metric direction: ${direction} (expected up or down)\n`);
      return 2;
    }
  }

  // Validate split percentages if provided
  let percentages = [];
  if (initValues.split) {
    percentages = initValues.split.split(',').map(s => parseFloat(s.trim()));
    for (const p of percentages) {
      if (isNaN(p) || p < 0) {
        stderr.write(`[xp] init: invalid percentage: ${p} (must be non-negative number)\n`);
        return 2;
      }
    }
    const sum = percentages.reduce((a, b) => a + b, 0);
    if (sum > 100) {
      stderr.write('[xp] init: sum of percentages exceeds 100\n');
      return 2;
    }
    // Require a split percentage for every treatment variant
    if (percentages.length !== variantEntries.length) {
      stderr.write(`[xp] init: split must have ${variantEntries.length} percentages (one per variant), got ${percentages.length}\n`);
      return 2;
    }
  }

  const adminClient = admin.createAdmin({
    apiUrl: cfg.apiUrl,
    masterKey: cfg.masterKey,
    envKey: cfg.envKey,
    projectId: cfg.projectId,
  });

  // Create feature
  const feature = await adminClient.createFeature({
    name: flag,
    initialValue: initValues.control,
    description: initValues.hypothesis || `Experiment for ${flag}`,
  });

  // Create MV options for variants
  const variantOptions = [];
  for (const v of initValues.variant || []) {
    const eqIndex = v.indexOf('=');
    if (eqIndex === -1) {
      // Should have been caught in validation
      continue;
    }
    const key = v.slice(0, eqIndex);
    const value = v.slice(eqIndex + 1);
    const option = await adminClient.createMvOption({
      featureId: feature.id,
      value,
      key,
    });
    variantOptions.push({ key, id: option.id, value });
  }

  // Create metrics
  const metricIds = [];
  // Always create duration_ms and success metrics
  const durationMetric = await adminClient.createMetric({
    name: 'duration_ms',
    event: `${flag}.duration_ms`,
    aggregation: 'mean',
    direction: 'down',
    description: 'Command duration in milliseconds',
  });
  metricIds.push({ metricId: durationMetric.id, name: 'duration_ms', expectedDirection: 'decrease' });

  const successMetric = await adminClient.createMetric({
    name: 'success',
    event: `${flag}.success`,
    aggregation: 'occurrence',
    direction: 'up',
    description: 'Command success (exit code 0)',
  });
  metricIds.push({ metricId: successMetric.id, name: 'success', expectedDirection: 'increase' });

  // Additional metrics
  for (const m of initValues.metric || []) {
    const [name, aggregation, direction] = m.split(':', 3);
    const metric = await adminClient.createMetric({
      name,
      event: `${flag}.${name}`,
      aggregation,
      direction,
      description: `Custom metric: ${name}`,
    });
    const expectedDirection = direction === 'down' ? 'decrease' : 'increase';
    metricIds.push({ metricId: metric.id, name, expectedDirection });
  }

  // Calculate split percentages
  if (initValues.split) {
    percentages = initValues.split.split(',').map(s => parseFloat(s.trim()));
  } else {
    // Equal split
    const pct = 100 / (variantOptions.length + 1);
    percentages = variantOptions.map(() => pct);
  }

  // Sum must be <= 100 (validated earlier)
  const sum = percentages.reduce((a, b) => a + b, 0);
  if (sum > 100) {
    stderr.write('[xp] init: sum of percentages exceeds 100\n');
    return 2;
  }

  // Create experiment
  const experiment = await adminClient.createExperiment({
    featureId: feature.id,
    name: flag,
    hypothesis: initValues.hypothesis || `Experiment for ${flag}`,
    metrics: metricIds,
    controlValue: initValues.control,
    options: variantOptions.map((opt, i) => ({
      optionId: opt.id,
      percentage: percentages[i],
    })),
  });

  if (initValues.start) {
    await adminClient.startExperiment(experiment.id);
  }

  stdout.write(`Created:\n`);
  stdout.write(`  feature: ${feature.id} (${feature.name})\n`);
  stdout.write(`  experiment: ${experiment.id} (${experiment.name})\n`);
  for (const opt of variantOptions) {
    stdout.write(`  variant: ${opt.key} -> option ${opt.id}\n`);
  }
  for (const m of metricIds) {
    stdout.write(`  metric: ${m.name} -> ${m.metricId}\n`);
  }

  return { adminClient, experimentId: experiment.id, variantOptions, metricIds };
}

/**
 * xp results command
 */
async function resultsCommand(args, deps) {
  const { admin, config, stdout, stderr } = deps;

  const [flag, ...options] = args;
  if (!flag || flag.startsWith('-')) throw new UsageError('results: missing <flag>');

  // Parse results options
  const { values } = parseArgs({
    args: options,
    options: {
      refresh: { type: 'boolean' },
      json: { type: 'boolean' },
      wait: { type: 'boolean' },
      'wait-timeout': { type: 'string' },
      primary: { type: 'string' },
      markdown: { type: 'boolean' },
    },
  });
  const timeout = values['wait-timeout'] ?? '180';
  const timeoutMs = Number(timeout) * 1000;
  if (!timeout.trim() || !Number.isFinite(timeoutMs) || timeoutMs < 0) {
    throw new UsageError('--wait-timeout must be a non-negative number of seconds');
  }

  const cfg = config.loadConfig();
  const missing = [];
  if (!cfg.masterKey) missing.push('XP_MASTER_KEY');
  if (!cfg.projectId) missing.push('XP_PROJECT_ID');
  if (!cfg.envKey) missing.push('XP_ENV_KEY');
  if (missing.length > 0) {
    stderr.write(`[xp] missing required config: ${missing.join(', ')}\n`);
    return 2;
  }

  const adminClient = admin.createAdmin({
    apiUrl: cfg.apiUrl,
    masterKey: cfg.masterKey,
    envKey: cfg.envKey,
    projectId: cfg.projectId,
  });

  // Find experiment
  const experiment = await adminClient.findExperimentByFlag(flag);
  if (!experiment) {
    stderr.write(`[xp] results: no experiment found for flag '${flag}'\n`);
    return 1;
  }

  const experimentMetrics = experiment.metrics ?? undefined;
  const metricNames = experimentMetrics?.map(metric => metric.metric_name ?? metric.name).filter(Boolean) ?? [];
  validatePrimary(values.primary, metricNames, 'results');
  const { code } = await showResults(adminClient, experiment.id, { ...values, timeoutMs, experimentMetrics, flag }, deps);
  return code;
}

function resultsAreFresh(response) {
  const { as_of: asOf, refresh_requested_at: requestedAt } = response?.results ?? {};
  if (typeof asOf !== 'string' || typeof requestedAt !== 'string') return false;
  const generated = Date.parse(asOf);
  const requested = Date.parse(requestedAt);
  if (generated !== requested) return generated > requested;
  // Flagsmith sends microseconds, while Date.parse only keeps milliseconds.
  const fraction = timestamp => (timestamp.match(/\.\d+/)?.[0] ?? '').replace(/0+$/, '');
  return fraction(asOf) >= fraction(requestedAt);
}

async function showResults(adminClient, id, { refresh, json, wait, timeoutMs = 180_000, primary, experimentMetrics, markdown, flag, guardrails = [], minSamples = 50 }, deps) {
  const { stdout, stderr, now = Date.now, sleep: delay = sleep, env = process.env } = deps;
  if (refresh || wait) await adminClient.refreshResults(id);

  const deadline = wait ? now() + timeoutMs : 0;
  let results = await adminClient.getResults(id);
  let timedOut = false;
  if (wait) {
    while (!resultsAreFresh(results)) {
      const remaining = Math.max(0, deadline - now());
      if (remaining > 0) await delay(Math.min(5000, remaining));
      if (remaining < 5000 || now() > deadline) {
        timedOut = true;
        break;
      }
      results = await adminClient.getResults(id);
    }
  }

  const style = styler(stdout, env);
  const { table, recommendation, verdict } = json
    ? { table: formatResultsJson(results) }
    : renderResults(results, { primary, experimentMetrics, style });
  const candidate = recommendation?.startsWith('ship ') ? recommendation.slice(5) : null;
  const checks = candidate && !timedOut && guardrails.length
    ? checkGuardrails(results, experimentMetrics, guardrails, candidate, minSamples) : [];
  const rolloutBlocked = checks.some(check => !check.pass);
  const guardrailText = checks.map(({ pass, detail }) =>
    `Rollout guardrail ${pass ? 'PASS' : 'BLOCK'} ? ${candidate} ? ${detail}`);
  const md = () => [
    ...guardrailText.map(line => `**${line}**`),
    ...(rolloutBlocked ? ['**Rollout blocked. Experiment remains running.**', 'Primary-metric recommendation below.'] : []),
    renderMarkdown(results, { flag, primary, experimentMetrics }),
  ].join('\n\n');
  if (markdown) stdout.write(md());
  else stdout.write(table + '\n');
  if (!json && !markdown && style.on && verdict) stdout.write(`\n${formatVerdict(verdict, style)}\n\n`);
  if (!markdown && guardrailText.length) stdout.write(guardrailText.join('\n') + '\n');
  // In GitHub Actions the verdict also goes to the job summary page.
  if (!json && env.GITHUB_STEP_SUMMARY) {
    try { appendFileSync(env.GITHUB_STEP_SUMMARY, md() + '\n'); } catch (error) { stderr.write(`[xp] results: could not write the job summary: ${error.message}\n`); }
  }
  if (timedOut) stderr.write(`[xp] results: timed out after ${timeoutMs / 1000}s waiting for refresh\n`);
  return { code: timedOut ? 1 : 0, recommendation, rolloutBlocked };
}

/**
 * xp ship command
 */
async function shipCommand(args, deps) {
  const { admin, config, stdout, stderr } = deps;

  if (args.length < 2) {
    stderr.write('[xp] ship: missing <flag> <variantKey|control>\n');
    return 2;
  }

  const flag = args[0];
  const variantKey = args[1];

  const cfg = config.loadConfig();
  const missing = [];
  if (!cfg.masterKey) missing.push('XP_MASTER_KEY');
  if (!cfg.projectId) missing.push('XP_PROJECT_ID');
  if (!cfg.envKey) missing.push('XP_ENV_KEY');
  if (missing.length > 0) {
    stderr.write(`[xp] missing required config: ${missing.join(', ')}\n`);
    return 2;
  }

  const adminClient = admin.createAdmin({
    apiUrl: cfg.apiUrl,
    masterKey: cfg.masterKey,
    envKey: cfg.envKey,
    projectId: cfg.projectId,
  });

  // Find experiment
  const experiment = await adminClient.findExperimentByFlag(flag);
  if (!experiment) {
    stderr.write(`[xp] ship: no experiment found for flag '${flag}'\n`);
    return 1;
  }

  return shipExperiment(adminClient, experiment.id, variantKey, experiment.feature.multivariate_options || [], stdout);
}

async function shipExperiment(adminClient, id, variantKey, options, stdout) {
  const decision = variantKey === 'control' ? 'keep_control' : 'ship';
  await adminClient.completeExperiment(id, { decision, variant: variantKey });

  stdout.write(`Experiment completed. Rollout decision: ${decision}\n`);
  if (decision === 'ship') {
    const opt = options.find(o => o.key === variantKey);
    if (opt) {
      stdout.write(`  Variant '${variantKey}' (option ${opt.id}) will be served to all units.\n`);
    } else {
      stdout.write(`  Variant '${variantKey}' will be served to all units.\n`);
    }
  } else {
    stdout.write(`  Control value will be served to all units.\n`);
  }

  return 0;
}

async function abCommand(args, deps) {
  const { stdout, stderr } = deps;
  const { flag, command, options } = splitCommandArgs(args, 'ab');
  const { values } = parseArgs({
    args: options,
    options: {
      ...experimentOptions,
      runs: { type: 'string' },
      jobs: { type: 'string' },
      'min-per-arm': { type: 'string' },
      'max-runs': { type: 'string' },
      primary: { type: 'string' },
      ship: { type: 'boolean' },
      guardrail: { type: 'string', multiple: true },
    },
  });
  const count = positiveInteger(values.runs ?? '120', '--runs');
  const jobs = positiveInteger(values.jobs ?? '1', '--jobs');
  const minPerArm = positiveInteger(values['min-per-arm'] ?? '50', '--min-per-arm');
  const maxRuns = positiveInteger(values['max-runs'] ?? count * 3, '--max-runs');
  if (maxRuns < count) throw new UsageError('--max-runs must be at least --runs');
  const { metricRules, initMetrics } = parseMetricRules(values.metric, 'ab');
  const metricNames = ['duration_ms', 'success', ...metricRules.map(rule => rule.name)];
  validatePrimary(values.primary, metricNames, 'ab');
  const guardrails = parseGuardrails(values.guardrail, metricNames);
  const created = await initExperiment(flag, {
    ...values,
    metric: initMetrics,
    hypothesis: values.hypothesis || `${flag}: does the variant beat control?`,
    start: true,
  }, deps);
  if (typeof created === 'number') return created;

  const { adminClient, experimentId, variantOptions, metricIds } = created;
  if (count / (variantOptions.length + 1) < 50) {
    stderr.write('[xp] ab: Flagsmith needs about 50 runs per arm for inference\n');
  }
  const batchOptions = { flag, command, runOptions: {}, metricRules, userTraits: {} };
  const eligibleRuns = new Map([['control', 0], ...variantOptions.map(({ key }) => [key, 0])]);
  let batchSize = count;
  let totalRuns = 0;
  while (true) {
    const { arms } = await runBatch(batchOptions, { count: batchSize, jobs }, deps);
    totalRuns += batchSize;

    let lowestKey;
    let lowestCount = Infinity;
    for (const [key, previous] of eligibleRuns) {
      const total = previous + (arms.get(key)?.eligible ?? 0);
      eligibleRuns.set(key, total);
      if (total < lowestCount) {
        lowestKey = key;
        lowestCount = total;
      }
    }
    if (lowestCount >= minPerArm) break;

    const shortfall = `${lowestKey} has ${lowestCount} runs (< ${minPerArm})`;
    const remaining = maxRuns - totalRuns;
    if (remaining === 0) {
      stderr.write(`xp: warning: reached --max-runs ${maxRuns}; ${shortfall}\n`);
      break;
    }

    const needed = (minPerArm - lowestCount) * eligibleRuns.size;
    batchSize = Math.min(remaining, needed + Math.ceil(needed / 10));
    stderr.write(`xp: ${shortfall}; running ${batchSize} more\n`);
  }

  const experimentMetrics = metricIds.map(({ metricId, name, expectedDirection }) => ({
    metric: metricId, metric_name: name, expected_direction: expectedDirection,
  }));
  const { code, recommendation, rolloutBlocked } = await showResults(adminClient, experimentId, {
    wait: true, flag, primary: values.primary, experimentMetrics, guardrails, minSamples: Math.max(50, minPerArm),
  }, deps);
  if (code !== 0) return code;
  if (rolloutBlocked) {
    stdout.write('Rollout blocked. Experiment remains running.\n');
    return 0;
  }
  if (recommendation?.startsWith('ship ')) {
    const key = recommendation.slice('ship '.length);
    if (values.ship) return shipExperiment(adminClient, experimentId, key, variantOptions, stdout);
    stdout.write(`xp ship ${flag} ${key}\n`);
  } else if (recommendation === 'keep control') {
    stdout.write('No variant won. Nothing was shipped.\n');
  } else {
    stdout.write('No recommendation is available. Nothing was shipped.\n');
  }
  return 0;
}

const quietRunnerArg = '--xp-quiet-runner';

function runQuietly(options) {
  // The runner pipes metric output itself but also echoes it to its own stdout and stderr.
  // Redirect those descriptors in a subprocess so normal CLI output and concurrent runs stay safe.
  const child = fork(fileURLToPath(import.meta.url), [quietRunnerArg], {
    stdio: ['inherit', 'ignore', 'ignore', 'ipc'],
    execArgv: [],
    serialization: 'advanced',
  });
  return new Promise((resolve, reject) => {
    child.once('error', reject);
    child.once('close', (code, signal) => reject(new Error(`quiet runner exited before returning a result (${signal ?? code})`)));
    child.once('message', ({ result, error }) => {
      if (error !== undefined) reject(new Error(error));
      else resolve(result);
    });
    child.send(options, error => {
      if (error) {
        if (child.connected) child.disconnect();
        reject(error);
      }
    });
  });
}

if (process.send && process.argv[2] === quietRunnerArg) {
  process.once('message', async options => {
    try {
      const { runCommand } = await import('./runner.mjs');
      process.send({ result: await runCommand(options) });
    } catch (error) {
      process.send({ error: error instanceof Error ? error.message : String(error) });
    } finally {
      process.disconnect();
    }
  });
}

/**
 * Append a JSON line to a file
 */
async function appendJsonLine(path, obj) {
  const { appendFileSync } = await import('node:fs');
  const line = JSON.stringify(obj) + '\n';
  appendFileSync(path, line, 'utf8');
}
