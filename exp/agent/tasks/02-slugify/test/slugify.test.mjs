import test from 'node:test';
import assert from 'node:assert/strict';
import { slugify } from '../src/slugify.mjs';

test('slugify creates a lowercase URL slug', () => {
  assert.equal(slugify('Hello, Agent World!'), 'hello-agent-world');
  assert.equal(slugify('  Multiple   spaces  '), 'multiple-spaces');
  assert.equal(slugify('Already-slugged'), 'already-slugged');
});
