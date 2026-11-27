import { test } from 'node:test';
import assert from 'node:assert/strict';
import { wrap } from '../src/wrap.mjs';

test('wraps between words', () => assert.equal(wrap('the quick brown fox', 10), 'the quick\nbrown fox'));
test('short text is unchanged', () => assert.equal(wrap('hello', 10), 'hello'));
