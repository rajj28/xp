// Run `xp run <flag>` N times, round-robin over the generated coding tasks.
// Each run invokes `node <repo>/bin/xp.mjs -- unit run ... -- node exp/agent/run-task.mjs <task>`.
// Simulated QA script — dry-run prints planned commands and touches nothing else.
import { spawn } from 'node:child_process';
import { access, mkdir, writeFile } from 'node:fs/promises';
import { performance } from 'node:perf_hooks';
import { fileURLToPath } from 'node:url';
import path from 'node:path';

import {
  AGENT_DIR,
  TASKS_DIR,
  resolveExpDir,
  formatCommand,
} from './support.mjs';

export const BIN_XP = path.resolve(AGENT_DIR, '..', '..', 'bin', 'xp.mjs');

export function buildLoopOptions() {
  return {
    runs: 1,
    flag: null,
    tasks: null,
    metricsFile: '.xp-metrics.json',
    logJson: 'out/agent.jsonl',
    dryRun: false,
    verbose: false,
    fakeAgent: null,
  };
}

export async function loop(options) {
  const taskIds = options.tasks ? options.tasks.split(',').map((id) => id.trim()).filter(Boolean) : await listTaskIds();
  if (taskIds.length === 0) throw new Error('no agent tasks found');
  if (!options.flag) throw new Error('usage: loop.mjs --runs N --flag F [--tasks a,b]');

  await mkdir(path.resolve(options.metricsFile, '..'), { recursive: true });
  if (options.logJson) await mkdir(path.resolve(options.logJson, '..'), { recursive: true });

  const runs = [];
  for (let index = 0; index < options.runs; index += 1) {
    const taskId = taskIds[index % taskIds.length];
    runs.push({
      index,
      taskId,
      command: buildXpCommand(options, taskId),
    });
  }

  for (const run of runs) {
    process.stdout.write(`[xp loop] run ${run.index + 1}/${runs.length} task=${run.taskId} flag=${options.flag}\n`);
    process.stdout.write(`  ${formatCommand(run.command[0], run.command.slice(1))}\n`);

    if (options.dryRun) continue;

    const result = await spawnProcess(run.command[0], run.command.slice(1), {
      cwd: AGENT_DIR,
    });
    if (result.exitCode !== 0) {
      // A completed run whose task tests failed (task_success: 0) is still a
      // valid observation: continue to N runs. Stop only on xp or agent
      // execution errors (spawn failure, missing metrics, ...).
      const completed = await readTaskMetrics(path.resolve(AGENT_DIR, options.metricsFile)); // xp and run-task resolve it in AGENT_DIR
      if (completed !== null && typeof completed.task_success === 'number') {
        process.stdout.write(
          `  [xp loop] run ${run.index + 1} task_success=${completed.task_success}, continuing\n`,
        );
        continue;
      }
      process.stdout.write(`  [xp loop] run ${run.index + 1} exited ${result.exitCode}\n`);
      return result.exitCode;
    }
  }

  return 0;
}

async function readTaskMetrics(metricsFile) {
  try {
    const { readFile } = await import('node:fs/promises');
    const raw = await readFile(metricsFile, 'utf8');
    return JSON.parse(raw);
  } catch {
    return null;
  }
}

function buildXpCommand(options, taskId) {
  const runTaskPath = path.join(AGENT_DIR, 'run-task.mjs');
  const xpArgs = [
    'run',
    options.flag,
    '--unit',
    'run',
    '--metrics-file',
    options.metricsFile,
    '--log-json',
    options.logJson,
    '--',
    process.execPath,
    runTaskPath,
    taskId,
    '--metrics-file',
    options.metricsFile,
  ];
  if (options.fakeAgent) {
    xpArgs.push('--agent', options.fakeAgent);
  }
  return [process.execPath, BIN_XP, ...xpArgs];
}

async function spawnProcess(command, args, { cwd } = {}) {
  const started = performance.now();
  return new Promise((resolve) => {
    const child = spawn(command, args, {
      cwd,
      stdio: 'inherit',
    });
    let timedOut = false;
    child.once('error', (error) => {
      resolve({ exitCode: 127, signal: null, timedOut: false, elapsedMs: performance.now() - started, error });
    });
    child.once('close', (code, signal) => {
      resolve({ exitCode: code ?? (signal ? 1 : 0), signal: signal ?? null, timedOut, elapsedMs: performance.now() - started, error: null });
    });
  });
}

async function listTaskIds() {
  const { readdir } = await import('node:fs/promises');
  const entries = await readdir(TASKS_DIR, { withFileTypes: true });
  return entries.filter((entry) => entry.isDirectory()).map((entry) => entry.name).sort();
}

if (process.argv[1] && path.resolve(process.argv[1]) === path.resolve(fileURLToPath(import.meta.url))) {
  const options = parseLoopArgs(process.argv.slice(2));
  const exitCode = await loop(options);
  process.exitCode = exitCode;
}

export function parseLoopArgs(argv) {
  const options = buildLoopOptions();
  for (let index = 0; index < argv.length; index += 1) {
    const token = argv[index];
    if (token === '--runs') options.runs = Number(argv[++index]);
    else if (token === '--flag') options.flag = argv[++index];
    else if (token === '--tasks') options.tasks = argv[++index];
    else if (token === '--metrics-file') options.metricsFile = argv[++index];
    else if (token === '--log-json') options.logJson = argv[++index];
    else if (token === '--dry-run') options.dryRun = true;
    else if (token === '--verbose') options.verbose = true;
    else if (token === '--fake-agent') options.fakeAgent = argv[++index];
    else throw new Error(`unexpected argument: ${token}`);
  }
  if (!Number.isFinite(options.runs) || options.runs < 1) throw new Error('--runs N must be a positive integer');
  return options;
}
