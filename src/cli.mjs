/**
 * src/cli.mjs - Main CLI logic
 * @module cli
 */

import { parseArgs } from 'node:util';
import { loadConfig, getMaskedConfig } from './config.mjs';
import { formatResults, formatResultsJson } from './format.mjs';

/**
 * Default dependencies - loaded lazily so xp help stays fast
 * @returns {Object}
 */
async function getDefaultDeps() {
  const [units, variant, runner, flagsmith, admin] = await Promise.all([
    import('./units.mjs'),
    import('./variant.mjs'),
    import('./runner.mjs'),
    import('./flagsmith.mjs'),
    import('./admin.mjs'),
  ]);
  return {
    units: units.default || units,
    variant: variant.default || variant,
    runner: runner.default || runner,
    flagsmith: flagsmith.default || flagsmith,
    admin: admin.default || admin,
    config: { loadConfig, getMaskedConfig },
    stdout: process.stdout,
    stderr: process.stderr,
    now: () => Date.now(),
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
  const { units, variant, runner, flagsmith, admin, config, stdout, stderr, now } = d;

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
      case 'init':
        return await initCommand(commandArgs, d);
      case 'results':
        return await resultsCommand(commandArgs, d);
      case 'ship':
        return await shipCommand(commandArgs, d);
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
    // parseArgs rejections are bad arguments: exit 2 (SPEC 4.7, item 5).
    return typeof error?.code === 'string' && error.code.startsWith('ERR_PARSE_ARGS') ? 2 : 1;
  }
}

function printUsage(stderr) {
  stderr.write(`Usage: xp <command> [options]

Commands:
  xp run <flag> [options] -- <command...>
    Run a command as a Flagsmith experiment.

  xp init <flag> --control JSON --variant KEY=JSON [...] [options]
    Create a multivariate flag and experiment in Flagsmith.

  xp results <flag> [--refresh] [--json]
    Show experiment results.

  xp ship <flag> <variantKey|control>
    Complete an experiment and roll out a variant.

  xp help
    Show this help.

Run 'xp <command> --help' for command-specific options.
`);
}

/**
 * xp run command
 */
async function runCommand(args, deps) {
  const { units, variant, runner, flagsmith, config, stdout, stderr, now } = deps;

  // Find the -- separator
  const separatorIndex = args.indexOf('--');
  if (separatorIndex === -1) {
    stderr.write('[xp] run: missing -- separator before command\n');
    return 2;
  }

  const flagArgs = args.slice(0, separatorIndex);
  const command = args.slice(separatorIndex + 1);

  if (command.length === 0) {
    stderr.write('[xp] run: no command provided\n');
    return 2;
  }

  if (flagArgs.length < 1) {
    stderr.write('[xp] run: missing <flag>\n');
    return 2;
  }

  const flag = flagArgs[0];

  // Parse run-specific options
  let runOptions;
  try {
    runOptions = parseRunOptions(flagArgs.slice(1));
  } catch (e) {
    stderr.write(`${e.message}\n`);
    return 2;
  }

  // --metric and --trait are checked here, so a bad argument exits 2 before anything runs.
  const metricRules = [];
  for (const m of runOptions.metric || []) {
    const eq = m.indexOf('='); // split at the first '=' only: regexes may contain '='
    const name = eq > 0 ? m.slice(0, eq) : '';
    const regex = eq > 0 ? m.slice(eq + 1) : '';
    if (!name || !regex) {
      stderr.write(`[xp] run: invalid metric format: ${m} (expected NAME=REGEX)\n`);
      return 2;
    }
    try {
      metricRules.push({ name, regex: new RegExp(regex, 'm') });
    } catch (e) {
      stderr.write(`[xp] run: invalid metric regex: ${regex} (${e.message})\n`);
      return 2;
    }
  }
  const userTraits = {};
  for (const t of runOptions.trait || []) {
    const eq = t.indexOf('=');
    if (eq < 1) {
      stderr.write(`[xp] run: invalid trait: ${t} (expected KEY=VALUE)\n`);
      return 2;
    }
    userTraits[t.slice(0, eq)] = t.slice(eq + 1);
  }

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
    return 0;
  }

  // Record exposure BEFORE command if in experiment
  if (inExperiment && session) {
    flagsmith.recordExposure(session, flag, variantKey);
  }

  // Run command
  const runResult = await runner.runCommand({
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

  return runResult.exitCode;
}

function parseRunOptions(args) {
  const { values, positionals } = parseArgs({
    args,
    options: {
      unit: { type: 'string' },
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
    throw new Error(`[xp] run: unknown option: ${positionals[0]}`);
  }
  return values;
}

/**
 * xp init command
 */
async function initCommand(args, deps) {
  const { admin, config, stdout, stderr } = deps;

  if (args.length < 1) {
    stderr.write('[xp] init: missing <flag>\n');
    return 2;
  }

  const flag = args[0];

  // Parse init options
  const { values: initValues, positionals } = parseArgs({
    args: args.slice(1),
    options: {
      control: { type: 'string' },
      variant: { type: 'string', multiple: true },
      metric: { type: 'string', multiple: true },
      hypothesis: { type: 'string' },
      split: { type: 'string' },
      start: { type: 'boolean' },
    },
    allowPositionals: false,
    strict: true,
  });

  if (positionals.length > 0) {
    stderr.write(`[xp] init: unknown option: ${positionals[0]}\\n`);
    return 2;
  }

  if (!initValues.control) {
    stderr.write('[xp] init: --control is required\\n');
    return 2;
  }

  // Validate control as JSON
  try {
    JSON.parse(initValues.control);
  } catch {
    stderr.write(`[xp] init: --control value must be valid JSON\\n`);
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
    stderr.write('[xp] init: at least one --variant is required\\n');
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
    stdout.write(`  metric: ${m.name} -> ${m.id}\n`);
  }

  return 0;
}

/**
 * xp results command
 */
async function resultsCommand(args, deps) {
  const { admin, config, stdout, stderr } = deps;

  if (args.length < 1) {
    stderr.write('[xp] results: missing <flag>\n');
    return 2;
  }

  const flag = args[0];

  // Parse results options
  const { values } = parseArgs({
    args: args.slice(1),
    options: {
      refresh: { type: 'boolean' },
      json: { type: 'boolean' },
    },
    allowPositionals: true,
    strict: false,
  });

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

  // Refresh if requested
  if (values.refresh) {
    await adminClient.refreshResults(experiment.id);
  }

  // Get results
  const results = await adminClient.getResults(experiment.id);

  // Output
  if (values.json) {
    stdout.write(formatResultsJson(results) + '\n');
  } else {
    stdout.write(formatResults(results) + '\n');
  }

  return 0;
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

  // Complete experiment
  const decision = variantKey === 'control' ? 'keep_control' : 'ship';
  await adminClient.completeExperiment(experiment.id, { decision, variant: variantKey });

  // Get the feature to show what value each unit gets now
  const feature = experiment.feature;
  const options = feature.multivariate_options || [];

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

/**
 * Append a JSON line to a file
 */
async function appendJsonLine(path, obj) {
  const { appendFileSync } = await import('node:fs');
  const line = JSON.stringify(obj) + '\n';
  appendFileSync(path, line, 'utf8');
}