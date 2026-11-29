// Tests for exp/agent/loop.mjs dry-run and argument parsing.
// Simulated QA tests — no network, no Flagsmith writes.
import test from 'node:test';
import assert from 'node:assert/strict';

import { parseLoopArgs, buildLoopOptions } from './loop.mjs';

test('loop defaults are sane', () => {
  const options = buildLoopOptions();
  assert.equal(options.runs, 1);
  assert.equal(options.flag, null);
  assert.equal(options.dryRun, false);
});

test('loop parses --runs --flag --tasks', () => {
  const options = parseLoopArgs(['--runs', '3', '--flag', 'xp_agent_test', '--tasks', '01-sum-array,02-slugify']);
  assert.equal(options.runs, 3);
  assert.equal(options.flag, 'xp_agent_test');
  assert.equal(options.tasks, '01-sum-array,02-slugify');
});

test('loop defaults --tasks to all tasks', () => {
  const options = parseLoopArgs(['--runs', '2', '--flag', 'flag']);
  assert.equal(options.tasks, null);
});

test('loop --dry-run is a boolean', () => {
  const options = parseLoopArgs(['--runs', '1', '--flag', 'f', '--dry-run']);
  assert.equal(options.dryRun, true);
});

test('loop rejects bad runs', () => {
  assert.throws(() => parseLoopArgs(['--runs', '0', '--flag', 'f']), /positive/);
  assert.throws(() => parseLoopArgs(['--runs', 'abc', '--flag', 'f']), /positive/);
});
