import { test } from 'node:test';
import assert from 'node:assert/strict';
import { slugify } from '../src/slug.mjs';

test('words', () => assert.equal(slugify('Hello World'), 'hello-world'));
test('diacritics', () => assert.equal(slugify('Crème Brûlée'), 'creme-brulee'));
