import test from 'node:test';
import assert from 'node:assert/strict';
import { sum } from '../src/sum.mjs';

test('sum adds every value', () => {
  assert.equal(sum([1, 2, 3]), 6);
  assert.equal(sum([-4, 4]), 0);
});

test('sum of an empty array is zero', () => {
  assert.equal(sum([]), 0);
});
