// exp/drift/analyze.test.mjs
// SIMULATED QA FIXTURE: all inputs are synthetic; no network, no hyperfine, no
// real Flagsmith. Tests the Welch CI and Spearman drift analysis functions.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { tmpdir } from 'node:os';
import {
  welchMeanDiff,
  spearmanRank,
  analyze,
  readHyperfine,
  readXpJsonl,
  toMarkdown,
} from './analyze.mjs';

test('welchMeanDiff: equal means gives CI containing zero', () => {
  const a = [100, 102, 98, 101, 99];
  const b = [100, 102, 98, 101, 99];
  const r = welchMeanDiff(a, b);
  assert.ok(r.ciLow <= 0 && r.ciHigh >= 0, `CI [${r.ciLow}, ${r.ciHigh}] should contain 0`);
  assert.strictEqual(r.diff, 0);
});

test('welchMeanDiff: clearly higher B gives CI above zero', () => {
  const a = Array(30).fill(100);
  const b = Array(30).fill(150);
  const r = welchMeanDiff(a, b);
  assert.ok(r.diff > 0);
  assert.ok(r.ciLow > 0);
  assert.ok(r.df > 0);
});

test('welchMeanDiff: clearly lower B gives CI below zero', () => {
  const a = Array(30).fill(100);
  const b = Array(30).fill(50);
  const r = welchMeanDiff(a, b);
  assert.ok(r.diff < 0);
  assert.ok(r.ciHigh < 0);
});

test('spearmanRank: perfectly increasing gives +1', () => {
  assert.strictEqual(spearmanRank([1, 2, 3, 4, 5], [10, 20, 30, 40, 50]), 1);
});

test('spearmanRank: perfectly decreasing gives -1', () => {
  assert.strictEqual(spearmanRank([1, 2, 3, 4, 5], [50, 40, 30, 20, 10]), -1);
});

test('spearmanRank: unrelated data is within [-1, 1]', () => {
  const r = spearmanRank([1, 2, 3, 4], [1, 3, 2, 4]);
  assert.ok(Math.abs(r) <= 1);
});

test('analyze with missing files returns empty groups', () => {
  const r = analyze({ hfPath: './nonexistent-hf.json', xpPath: './nonexistent-xp.jsonl' });
  assert.deepStrictEqual(r.hfGroups, []);
  assert.deepStrictEqual(r.xpRuns, []);
  assert.strictEqual(r.welch, null);
  assert.strictEqual(r.xpWelch, null);
  assert.strictEqual(r.drift, null);
});

test('readXpJsonl parses valid lines and skips blank/malformed', () => {
  const path = resolve(tmpdir(), `xp-test-${Date.now()}.jsonl`);
  writeFileSync(path, '{"variant":"control","duration_ms":100}\n\n{bad json}\n{"variant":"b","duration_ms":110}\n', 'utf8');
  const r = readXpJsonl(path);
  assert.deepStrictEqual(r, [
    { variant: 'control', duration_ms: 100 },
    { variant: 'b', duration_ms: 110 },
  ]);
});

test('toMarkdown produces a table', () => {
  const md = toMarkdown({ hfGroups: [], xpRuns: [], welch: null, xpWelch: null, drift: null });
  assert.ok(md.includes('| source |'));
  assert.ok(md.includes('drift'));
});
