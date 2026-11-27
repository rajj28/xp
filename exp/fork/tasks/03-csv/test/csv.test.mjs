import { test } from 'node:test';
import assert from 'node:assert/strict';
import { parseCsvLine } from '../src/csv.mjs';

test('plain fields', () => assert.deepEqual(parseCsvLine('a,b,c'), ['a', 'b', 'c']));
test('quoted field with a comma', () => assert.deepEqual(parseCsvLine('"x,y",z'), ['x,y', 'z']));
