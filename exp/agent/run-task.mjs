// Run one generated coding task with an agent, then run its tests.
// Simulated QA harness — no real Flagsmith writes here. `fake-pass` / `fake-fail`
// replace the real agent so the harness can be exercised offline.
import { spawn } from 'node:child_process';
import { access, copyFile, mkdir, readdir, writeFile } from 'node:fs/promises';
import { performance } from 'node:perf_hooks';
import { fileURLToPath } from 'node:url';
import path from 'node:path';

import {
  AGENT_DIR,
  TASKS_DIR,
  resolveExpDir,
  copyTask,
  copySolution,
  buildAgentCommand,
  homeTempName,
  platformInfo,
  extractTotalTokens,
  formatCommand,
  spawnTestEnv,
  spawnProcess,
} from './support.mjs';

export function defaultMetricsFile(cwd) {
  return path.join(cwd, '.xp-metrics.json');
}

export function buildRunTaskOptions(taskId) {
  return {
    taskId,
    agent: 'hermes',
    model: process.env.XP_AGENT_MODEL || 'minimaxai/minimax-m3.1',
    metricsFile: defaultMetricsFile(process.cwd()),
    timeoutMs: Number(process.env.XP_TASK_TIMEOUT_MS ?? 900000),
    dryRun: false,
    copyCurrentAgentsMd: true,
  };
}

export async function runTask(options) {
  const workspace = path.join(resolveExpDir(), 'agent-runs', `${homeTempName('run')}-${options.taskId}`);
  const taskText = await readTaskText(options.taskId);
  const metricsFile = path.resolve(options.metricsFile ?? defaultMetricsFile(process.cwd()));
  const usageFile = path.join(workspace, 'usage.json');

  await copyTask(options.taskId, workspace);

  if (options.copyCurrentAgentsMd) {
    const cwdAgentsMd = path.join(process.cwd(), 'AGENTS.md');
    try {
      await access(cwdAgentsMd);
      await copyFile(cwdAgentsMd, path.join(workspace, 'AGENTS.md'));
    } catch {
      // No cwd AGENTS.md: xp's overlay controls this file instead.
    }
  }

  const { command, args } = buildAgentCommand({
    agent: options.agent,
    model: options.model,
    taskId: options.taskId,
    taskText,
    workspace,
    usageFile,
  });

  const invocationHeader =
    `[simulated] run-task task=${options.taskId} agent=${options.agent} model=${options.model} cwd=${workspace} start=${new Date().toISOString()}\n`;

  let result;
  try {
    if (options.dryRun) {
      process.stdout.write(`${invocationHeader}${formatCommand(command, args)}\n`);
      result = { exitCode: 0, signal: null, timedOut: false, elapsedMs: 0 };
      await writeMetricsBeforeTests(metricsFile, {
        taskId: options.taskId,
        agent: options.agent,
        model: options.model,
        timedOut: !!result.timedOut,
        agentExit: result.exitCode,
        agentSeconds: Math.max(0, result.elapsedMs / 1000),
        tokens: null,
      });
      return 0;
    } else if (options.agent === 'fake-pass' || options.agent === 'fake-fail') {
      result = await runFakeAgent(options.agent, workspace, options.taskId, usageFile, options.timeoutMs);
    } else {
      process.env.TERMINAL_CWD = workspace; // hermes ignores the process cwd: its tools and prompt use TERMINAL_CWD, else the home dir
      result = await spawnProcess(command, args, {
        cwd: workspace,
        timeoutMs: options.timeoutMs,
      });
    }
  } finally {
    const usageTokens = await readUsageTokens(usageFile);
    await writeMetricsBeforeTests(metricsFile, {
      taskId: options.taskId,
      agent: options.agent,
      model: options.model,
      timedOut: !!result.timedOut,
      agentExit: result.exitCode,
      agentSeconds: Math.max(0, result.elapsedMs / 1000),
      tokens: usageTokens,
    });
  }

  const testResult = await runTestsInWorkspace(workspace, options.timeoutMs);

  const success = testResult.exitCode === 0;
  await writeMetrics(metricsFile, {
    task_success: success ? 1 : 0,
    tokens: await readUsageTokens(usageFile),
    agent_exit: result.exitCode,
    agent_s: Math.max(0, result.elapsedMs / 1000),
    test_ms: testResult.elapsedMs,
    test_signal: testResult.signal,
  });

  process.stdout.write(JSON.stringify({
    simulated: true,
    taskId: options.taskId,
    agent: options.agent,
    workspace,
    agentExit: result.exitCode,
    agentSeconds: Math.max(0, result.elapsedMs / 1000),
    testExit: testResult.exitCode,
    testSeconds: Math.max(0, testResult.elapsedMs / 1000),
    success,
  }, null, 2));

  return success ? 0 : 1;
}

async function runFakeAgent(agent, workspace, taskId, usageFile, timeoutMs) {
  await writeFile(
    usageFile,
    JSON.stringify({ total_tokens: agent === 'fake-pass' ? 42 : 0 }),
    { encoding: 'utf8' },
  );
  if (agent === 'fake-pass') {
    await copySolution(taskId, workspace);
  }
  return { exitCode: agent === 'fake-pass' ? 0 : 1, signal: null, timedOut: false, elapsedMs: 1 };
}

async function runTestsInWorkspace(workspace, timeoutMs) {
  const started = performance.now();
  const child = spawn(process.execPath, ['--test'], {
    cwd: workspace,
    stdio: 'pipe',
    env: spawnTestEnv(),
  });

  let timedOut = false;
  let timer = null;
  if (timeoutMs > 0) {
    timer = setTimeout(() => {
      timedOut = true;
      child.kill('SIGTERM');
    }, timeoutMs);
  }

  return new Promise((resolve) => {
    child.stdout.on('data', () => { /* stream through */ });
    child.stderr.on('data', () => { /* stream through */ });
    child.once('error', (error) => {
      if (timer) clearTimeout(timer);
      resolve({ exitCode: 127, signal: null, timedOut: false, elapsedMs: performance.now() - started, error });
    });
    child.once('close', (code, signal) => {
      if (timer) clearTimeout(timer);
      resolve({ exitCode: timedOut ? 124 : (code ?? (signal ? 1 : 0)), signal: signal ?? null, timedOut, elapsedMs: performance.now() - started, error: null });
    });
  });
}

async function readUsageTokens(usageFile) {
  try {
    const { readFile } = await import('node:fs/promises');
    const raw = await readFile(usageFile, 'utf8');
    const value = JSON.parse(raw);
    return extractTotalTokens(value) ?? null;
  } catch {
    return null;
  }
}

async function writeMetrics(metricsFile, fields) {
  const dir = path.dirname(metricsFile);
  await mkdir(dir, { recursive: true });
  await writeFile(metricsFile, JSON.stringify(fields, null, 2) + '\n', { encoding: 'utf8' });
}

async function writeMetricsBeforeTests(metricsFile, fields) {
  await writeMetrics(metricsFile, { ...fields, task_success: null });
}

async function readTaskText(taskId) {
  const { readFile } = await import('node:fs/promises');
  return readFile(path.join(TASKS_DIR, taskId, 'task.md'), 'utf8');
}

if (process.argv[1] && path.resolve(process.argv[1]) === path.resolve(fileURLToPath(import.meta.url))) {
  const options = parseRunTaskArgs(process.argv.slice(2));
  process.exitCode = await runTask(options);
}

function parseRunTaskArgs(argv) {
  const options = buildRunTaskOptions('');
  for (let index = 0; index < argv.length; index += 1) {
    const token = argv[index];
    if (token === '--agent') options.agent = argv[++index];
    else if (token === '--model') options.model = argv[++index];
    else if (token === '--timeout-s') options.timeoutMs = Number(argv[++index]) * 1000;
    else if (token === '--metrics-file') options.metricsFile = argv[++index];
    else if (token === '--dry-run') options.dryRun = true;
    else if (token === '--copy-agents-md') options.copyCurrentAgentsMd = true;
    else if (!options.taskId) options.taskId = token;
    else throw new Error(`unexpected argument: ${token}`);
  }
  if (!options.taskId) throw new Error('usage: run-task.mjs <taskId> [--agent hermes|fake-pass|fake-fail] [--model M] [--timeout-s 900]');
  return options;
}
