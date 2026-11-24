import test from 'node:test';
import assert from 'node:assert/strict';
import { isIdentifier } from '../src/is-identifier.mjs';

test('isIdentifier accepts and rejects identifiers', () => {
  assert.equal(isIdentifier('agent_7'), true);
  assert.equal(isIdentifier('_private'), true);
  assert.equal(isIdentifier('7agent'), false);
  assert.equal(isIdentifier('has-dash'), false);
  assert.equal(isIdentifier(''), false);
});
