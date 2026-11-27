import { test } from 'node:test';
import assert from 'node:assert/strict';
import { parseDuration } from '../src/duration.mjs';

test('basic values', () => {
  for (const [i, o] of [['90', 90], ['0', 0], ['2m', 120], ['1h30m', 5400], ['1d2h3m4s', 93784]]) assert.equal(parseDuration(i), o, i);
});
test('units are case-insensitive', () => assert.equal(parseDuration('1H30M'), 5400));
test('spaces between parts and around the input', () => {
  assert.equal(parseDuration('1h 30m'), 5400);
  assert.equal(parseDuration('  45s  '), 45);
});
test('decimals, rounded to whole seconds', () => {
  assert.equal(parseDuration('1.5h'), 5400);
  assert.equal(parseDuration('1.25m'), 75);
  assert.equal(parseDuration('2.4s'), 2);
  assert.equal(parseDuration('0.5s'), 1);
});
test('invalid strings throw RangeError', () => {
  for (const bad of ['', '   ', '-5', '5x', '30m1h', '1h1h', '1h30', 'h']) assert.throws(() => parseDuration(bad), RangeError, JSON.stringify(bad));
});
test('non-strings throw TypeError', () => {
  for (const bad of [90, null, undefined]) assert.throws(() => parseDuration(bad), TypeError, String(bad));
});
