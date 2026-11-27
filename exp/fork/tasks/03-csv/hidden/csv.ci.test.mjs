import { test } from 'node:test';
import assert from 'node:assert/strict';
import { parseCsvLine } from '../src/csv.mjs';

test('empty fields', () => {
  assert.deepEqual(parseCsvLine(''), ['']);
  assert.deepEqual(parseCsvLine('a,'), ['a', '']);
  assert.deepEqual(parseCsvLine(','), ['', '']);
  assert.deepEqual(parseCsvLine('"",""'), ['', '']);
});
test('escaped quotes and literal newlines inside quotes', () => {
  assert.deepEqual(parseCsvLine('"he said ""hi""",x'), ['he said "hi"', 'x']);
  assert.deepEqual(parseCsvLine('"line1\nline2",x'), ['line1\nline2', 'x']);
});
test('whitespace in unquoted fields is kept', () => assert.deepEqual(parseCsvLine(' a , b '), [' a ', ' b ']));
test('spaces after a closing quote are ignored', () => assert.deepEqual(parseCsvLine('"a"  ,b'), ['a', 'b']));
test('quotes inside unquoted fields are literal', () => {
  assert.deepEqual(parseCsvLine('a"b,c'), ['a"b', 'c']);
  assert.deepEqual(parseCsvLine(' "a",b'), [' "a"', 'b']);
});
test('errors', () => {
  assert.throws(() => parseCsvLine('"abc'), SyntaxError);
  assert.throws(() => parseCsvLine('"a"x,b'), SyntaxError);
  assert.throws(() => parseCsvLine(42), TypeError);
});
