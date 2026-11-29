import { test } from 'node:test';
import assert from 'node:assert/strict';
import { compareVersions } from '../src/semver.mjs';

const ORDER = ['1.0.0-alpha', '1.0.0-alpha.1', '1.0.0-alpha.beta', '1.0.0-beta', '1.0.0-beta.2', '1.0.0-beta.11', '1.0.0-rc.1', '1.0.0', '1.0.1', '1.1.0', '2.0.0', '10.0.0'];
test('full precedence order', () => {
  for (let i = 0; i + 1 < ORDER.length; i++) {
    assert.equal(compareVersions(ORDER[i], ORDER[i + 1]), -1, `${ORDER[i]} < ${ORDER[i + 1]}`);
    assert.equal(compareVersions(ORDER[i + 1], ORDER[i]), 1, `${ORDER[i + 1]} > ${ORDER[i]}`);
  }
});
test('numeric prerelease identifiers are lower than alphanumeric ones', () => assert.equal(compareVersions('1.0.0-1', '1.0.0-a'), -1));
test('build metadata is ignored', () => {
  assert.equal(compareVersions('1.2.3+build.5', '1.2.3'), 0);
  assert.equal(compareVersions('1.0.0-alpha+x', '1.0.0-alpha+y'), 0);
});
test('leading v is allowed', () => {
  assert.equal(compareVersions('v1.2.3', '1.2.3'), 0);
  assert.equal(compareVersions('V2.0.0', '1.9.9'), 1);
});
test('invalid versions throw TypeError', () => {
  for (const bad of ['1.2', '01.2.3', '1.2.3-', '1.2.3-a..b', '1.2.3-01', 'x.y.z', '1.2.3+', 123]) {
    assert.throws(() => compareVersions(bad, '1.0.0'), TypeError, String(bad));
  }
});
