import test from 'node:test';
import assert from 'node:assert/strict';
import { wordCounts } from '../src/word-counts.mjs';

test('wordCounts counts case-insensitive words', () => {
  assert.deepEqual(wordCounts('One fish, two fish!'), {
    one: 1,
    fish: 2,
    two: 1,
  });
});
