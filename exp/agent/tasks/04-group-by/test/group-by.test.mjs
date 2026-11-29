import test from 'node:test';
import assert from 'node:assert/strict';
import { groupBy } from '../src/group-by.mjs';

test('groupBy groups items and preserves their order', () => {
  const items = [
    { kind: 'a', id: 1 },
    { kind: 'b', id: 2 },
    { kind: 'a', id: 3 },
  ];
  assert.deepEqual(groupBy(items, 'kind'), {
    a: [items[0], items[2]],
    b: [items[1]],
  });
});
