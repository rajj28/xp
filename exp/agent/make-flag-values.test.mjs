// Tests for exp/agent/make-flag-values.mjs.
// Simulated QA tests — no network, no Flagsmith writes.
import test from 'node:test';
import assert from 'node:assert/strict';
import { buildFlagValues } from './make-flag-values.mjs';

test('make-flag-values emits valid control and convention variant documents', async () => {
  const values = await buildFlagValues();

  assert.ok(values.control);
  assert.ok(values.conventions);

  assert.equal(typeof values.control.files['AGENTS.md'], 'string');
  assert.ok(values.control.files['AGENTS.md'].length > 0);

  assert.equal(typeof values.conventions.files['AGENTS.md'], 'string');
  assert.ok(values.conventions.files['AGENTS.md'].length > values.control.files['AGENTS.md'].length);

  // Both are valid variant documents: only optional keys env/args/vars/files/unknownKeys.
  const allowed = new Set(['env', 'args', 'vars', 'files', 'unknownKeys']);
  for (const variant of [values.control, values.conventions]) {
    for (const key of Object.keys(variant)) {
      assert.ok(allowed.has(key), `unexpected variant key ${key}`);
    }
    assert.equal(typeof variant.files, 'object');
    assert.equal(typeof variant.files['AGENTS.md'], 'string');
  }
});
