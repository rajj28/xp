import { test } from 'node:test';
import assert from 'node:assert/strict';
import { slugify } from '../src/slug.mjs';

test('punctuation and separators', () => {
  assert.equal(slugify('Hello, World!'), 'hello-world');
  assert.equal(slugify('  --Multiple   spaces__here--  '), 'multiple-spaces-here');
  assert.equal(slugify('Ünïcödé Ñandú'), 'unicode-nandu');
});
test('ampersand', () => {
  assert.equal(slugify('Rock & Roll'), 'rock-and-roll');
  assert.equal(slugify('AT&T'), 'at-and-t');
  assert.equal(slugify('&'), 'and');
});
test('apostrophes', () => {
  assert.equal(slugify("Don't Stop"), 'dont-stop');
  assert.equal(slugify('It’s here'), 'its-here');
});
test('truncation at word boundaries', () => {
  assert.equal(slugify('the quick brown fox jumps', 15), 'the-quick-brown');
  assert.equal(slugify('the quick brown fox jumps', 14), 'the-quick');
  assert.equal(slugify('supercalifragilistic', 5), 'super');
  assert.equal(slugify('a '.repeat(40)), 'a-'.repeat(29) + 'a');
});
test('empty results', () => {
  assert.equal(slugify(''), 'n-a');
  assert.equal(slugify('!!!'), 'n-a');
});
test('non-string throws TypeError', () => assert.throws(() => slugify(null), TypeError));
