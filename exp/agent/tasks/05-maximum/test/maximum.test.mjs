import test from 'node:test';
import assert from 'node:assert/strict';
import { maximum } from '../src/maximum.mjs';

test('maximum returns the largest value', () => {
  assert.equal(maximum([3, 9, 2]), 9);
  assert.equal(maximum([-5, -2, -8]), -2);
});
