import { test } from 'node:test';
import assert from 'node:assert/strict';
import { parseDuration } from '../src/duration.mjs';

test('bare number is seconds', () => assert.equal(parseDuration('90'), 90));
test('hours and minutes', () => assert.equal(parseDuration('1h30m'), 5400));
