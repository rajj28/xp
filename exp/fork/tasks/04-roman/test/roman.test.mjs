import { test } from 'node:test';
import assert from 'node:assert/strict';
import { toRoman, fromRoman } from '../src/roman.mjs';

test('toRoman', () => assert.equal(toRoman(1994), 'MCMXCIV'));
test('fromRoman', () => assert.equal(fromRoman('XLII'), 42));
