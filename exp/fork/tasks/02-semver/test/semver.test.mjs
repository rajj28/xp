import { test } from 'node:test';
import assert from 'node:assert/strict';
import { compareVersions } from '../src/semver.mjs';

test('minor compares numerically', () => assert.equal(compareVersions('1.2.3', '1.10.0'), -1));
test('equal versions', () => assert.equal(compareVersions('1.2.3', '1.2.3'), 0));
