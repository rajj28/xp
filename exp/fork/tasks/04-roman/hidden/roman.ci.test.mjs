import { test } from 'node:test';
import assert from 'node:assert/strict';
import { toRoman, fromRoman } from '../src/roman.mjs';

test('round trip 1..3999', () => {
  for (let n = 1; n <= 3999; n++) assert.equal(fromRoman(toRoman(n)), n, String(n));
  assert.equal(toRoman(3999), 'MMMCMXCIX');
  assert.equal(toRoman(444), 'CDXLIV');
});
test('lower and mixed case', () => {
  assert.equal(fromRoman('mcmxciv'), 1994);
  assert.equal(fromRoman('MmXxIv'), 2024);
});
test('non-standard forms throw SyntaxError', () => {
  for (const bad of ['IIII', 'VX', 'IC', 'MMMM', '', 'IIV', 'XM', ' X', 'VV', 'A']) assert.throws(() => fromRoman(bad), SyntaxError, JSON.stringify(bad));
});
test('type and range errors', () => {
  assert.throws(() => fromRoman(5), TypeError);
  for (const bad of [0, 4000, 1.5, -3, '5', NaN]) assert.throws(() => toRoman(bad), RangeError, String(bad));
});
