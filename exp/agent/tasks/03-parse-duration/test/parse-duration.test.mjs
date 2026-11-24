import test from 'node:test';
import assert from 'node:assert/strict';
import { parseDuration } from '../src/parse-duration.mjs';

test('parseDuration converts duration units to seconds', () => {
  assert.equal(parseDuration('90'), 90);
  assert.equal(parseDuration('2m'), 120);
  assert.equal(parseDuration('1h30m'), 5400);
  assert.equal(parseDuration('45s'), 45);
});
