import test from 'node:test';
import assert from 'node:assert/strict';
import { formatLabel, formatList } from '../src/format.mjs';

test('formatLabel turns names into readable labels', () => {
  assert.equal(formatLabel('agent-task'), 'Agent Task');
  assert.equal(formatLabel('agent_task'), 'Agent Task');
});

test('formatList formats every item in order', () => {
  assert.equal(formatList(['first_item', 'second-item']), 'First Item, Second Item');
});
