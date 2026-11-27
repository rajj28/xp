import { test } from 'node:test';
import assert from 'node:assert/strict';
import { wrap } from '../src/wrap.mjs';

test('exact fit', () => {
  assert.equal(wrap('aaaa bbbb', 9), 'aaaa bbbb');
  assert.equal(wrap('aaaa bbbb', 8), 'aaaa\nbbbb');
});
test('long words are split into pieces that act as words', () => {
  assert.equal(wrap('abcdefghij', 4), 'abcd\nefgh\nij');
  assert.equal(wrap('abcdefghij x', 4), 'abcd\nefgh\nij x');
});
test('runs of spaces collapse and edges are trimmed', () => {
  assert.equal(wrap('a  b   c', 80), 'a b c');
  assert.equal(wrap('  lead and trail  ', 80), 'lead and trail');
});
test('existing newlines and empty lines are kept', () => {
  assert.equal(wrap('one two\nthree four', 7), 'one two\nthree\nfour');
  assert.equal(wrap('a\n\nb', 5), 'a\n\nb');
  assert.equal(wrap('a\n   \nb', 5), 'a\n\nb');
  assert.equal(wrap('', 5), '');
});
test('errors', () => {
  for (const bad of [0, -1, 2.5, '5']) assert.throws(() => wrap('x', bad), RangeError, String(bad));
  assert.throws(() => wrap(null, 5), TypeError);
});
