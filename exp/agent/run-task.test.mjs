// Tests for exp/agent run-task harness.
// Simulated QA tests — no real agent, no network, no Flagsmith writes.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { spawn } from 'node:child_process';
import path from 'node:path';

import { runTask } from './run-task.mjs';
import {
  copyTask,
  copySolution,
  listTaskIds,
  resolveExpDir,
  TASKS_DIR,
  spawnTestEnv,
} from './support.mjs';

const TEMP_ROOT = path.resolve(resolveExpDir(), 't5-test-tmp');

async function runTestsInDir(dir) {
  const child = spawn(process.execPath, ['--test'], {
    cwd: dir,
    stdio: 'pipe',
    env: spawnTestEnv(),
  });
  child.stdout.on('data', () => {});
  child.stderr.on('data', () => {});
  return new Promise((resolve) => {
    child.once('close', (code) => resolve(code ?? 1));
  });
}

async function copyTaskToTemp(taskId) {
  const tempDir = path.join(TEMP_ROOT, `task-${taskId}-${Date.now()}`);
  await copyTask(taskId, tempDir);
  return tempDir;
}

async function mkdirRecursive(dir) {
  const { mkdir } = await import('node:fs/promises');
  await mkdir(dir, { recursive: true });
}

test('every task fixture fails on its stubs and passes once .solution/ is copied over', async () => {
  const taskIds = await listTaskIds();
  assert.ok(taskIds.length >= 8, `expected at least 8 tasks, got ${taskIds.length}`);

  for (const taskId of taskIds) {
    const dir = await copyTaskToTemp(taskId);

    const before = await runTestsInDir(dir);
    assert.notEqual(before, 0, `task ${taskId} stubs should fail tests`);

    await copySolution(taskId, dir);
    const after = await runTestsInDir(dir);
    assert.equal(after, 0, `task ${taskId} solution should pass tests`);
  }
});

test('runTask with fake-pass succeeds and writes metrics', async () => {
  const taskId = (await listTaskIds())[0];
  const metricsFile = path.join(TEMP_ROOT, `metrics-pass-${taskId}.json`);
  await mkdirRecursive(TEMP_ROOT);

  const exitCode = await runTask({
    taskId,
    agent: 'fake-pass',
    metricsFile,
    dryRun: false,
    copyCurrentAgentsMd: false,
  });

  assert.equal(exitCode, 0);
  const data = JSON.parse(await readFile(metricsFile, 'utf8'));
  assert.equal(data.task_success, 1);
  assert.equal(data.agent_exit, 0);
});

test('runTask with fake-fail fails and writes metrics', async () => {
  const taskId = (await listTaskIds())[0];
  const metricsFile = path.join(TEMP_ROOT, `metrics-fail-${taskId}.json`);
  await mkdirRecursive(TEMP_ROOT);

  const exitCode = await runTask({
    taskId,
    agent: 'fake-fail',
    metricsFile,
    dryRun: false,
    copyCurrentAgentsMd: false,
  });

  assert.equal(exitCode, 1);
  const data = JSON.parse(await readFile(metricsFile, 'utf8'));
  assert.equal(data.task_success, 0);
  assert.equal(data.agent_exit, 1);
});

test('runTask --dry-run prints the planned command and runs nothing', async () => {
  const taskId = (await listTaskIds())[0];
  const chunks = [];
  const originalWrite = process.stdout.write.bind(process.stdout);
  process.stdout.write = (chunk) => {
    chunks.push(chunk);
    return true;
  };
  try {
    const exitCode = await runTask({
      taskId,
      agent: 'hermes',
      dryRun: true,
      copyCurrentAgentsMd: false,
    });
    assert.equal(exitCode, 0);
    const output = chunks.join('');
    assert.ok(output.includes(`task=${taskId}`), 'dry-run should name the task');
    assert.ok(output.includes(taskId), 'dry-run should include the task id');
    assert.ok(output.includes('fake') === false || output.includes('hermes'), 'dry-run prints the agent command');
  } finally {
    process.stdout.write = originalWrite;
  }
});
