import { test, describe, it } from 'node:test';
import { strict as assert } from 'node:assert';
import { parseVariant, applyVariant, VariantError } from '../src/variant.mjs';
import { resolve } from 'node:path';

describe('variant.mjs', () => {
  describe('parseVariant', () => {
    it('null/undefined/empty string returns empty variant', () => {
      assert.deepEqual(parseVariant(null), { env: {}, args: [], vars: {}, files: {}, unknownKeys: [] });
      assert.deepEqual(parseVariant(undefined), { env: {}, args: [], vars: {}, files: {}, unknownKeys: [] });
      assert.deepEqual(parseVariant(''), { env: {}, args: [], vars: {}, files: {}, unknownKeys: [] });
    });

    it('string that is not JSON becomes vars.value', () => {
      const result = parseVariant('just a string');
      assert.deepEqual(result.vars, { value: 'just a string' });
    });

    it('valid JSON object is parsed', () => {
      const result = parseVariant('{"env":{"FOO":"bar"},"args":["--flag"],"vars":{"x":"1"}}');
      assert.deepEqual(result.env, { FOO: 'bar' });
      assert.deepEqual(result.args, ['--flag']);
      assert.deepEqual(result.vars, { x: '1' });
    });

    it('env values: string, number, boolean become strings', () => {
      const result = parseVariant('{"env":{"a":"s","b":1,"c":true}}');
      assert.deepEqual(result.env, { a: 's', b: '1', c: 'true' });
    });

    it('env values: object throws VariantError', () => {
      assert.throws(() => parseVariant('{"env":{"a":{}}}'), VariantError, /env.a: value must be string/);
    });

    it('args must be array of strings/numbers', () => {
      const result = parseVariant('{"args":["a",1]}');
      assert.deepEqual(result.args, ['a', '1']);
    });

    it('args: non-array throws', () => {
      assert.throws(() => parseVariant('{"args":"not-array"}'), VariantError, /args: must be array/);
    });

    it('args: invalid element throws', () => {
      assert.throws(() => parseVariant('{"args":[{}]}'), VariantError, /args: must be array of strings or numbers/);
    });

    it('vars values: string, number, boolean become strings', () => {
      const result = parseVariant('{"vars":{"a":"s","b":2,"c":false}}');
      assert.deepEqual(result.vars, { a: 's', b: '2', c: 'false' });
    });

    it('vars: object throws', () => {
      assert.throws(() => parseVariant('{"vars":{"a":{}}}'), VariantError, /vars.a: value must be string/);
    });

    it('files: relative paths resolved to absolute', () => {
      const result = parseVariant('{"files":{"sub/file.txt":"content"}}', { cwd: '/base' });
      const expectedPath = resolve('/base', 'sub/file.txt');
      assert.deepEqual(result.files, { [expectedPath]: 'content' });
    });

    it('files: absolute path throws', () => {
      assert.throws(() => parseVariant('{"files":{"/absolute":"x"}}'), VariantError, /Absolute path not allowed/);
    });

    it('files: path escape throws', () => {
      assert.throws(() => parseVariant('{"files":{"../escape":"x"}}'), VariantError, /Path escapes cwd/);
    });

    it('files: value must be string', () => {
      assert.throws(() => parseVariant('{"files":{"f":123}}'), VariantError, /files.f: value must be string/);
    });

    it('unknown top-level keys go to unknownKeys', () => {
      const result = parseVariant('{"unknown":1,"also":"x"}');
      assert.deepEqual(result.unknownKeys.sort(), ['also', 'unknown']);
    });

    it('non-object JSON becomes vars.value', () => {
      const result = parseVariant('"just a string"');
      assert.deepEqual(result.vars, { value: 'just a string' });
    });

    it('JSON array becomes vars.value', () => {
      const result = parseVariant('[1,2,3]');
      assert.deepEqual(result.vars, { value: '[1,2,3]' });
    });
  });

  describe('applyVariant', () => {
    it('replaces {{name}} with vars[name]', () => {
      const result = applyVariant(['echo', '{{msg}}'], { vars: { msg: 'hello' }, env: {}, args: [], files: {} });
      assert.deepEqual(result.cmd, ['echo', 'hello']);
    });

    it('replaces {{name|default}} with default when missing', () => {
      const result = applyVariant(['echo', '{{missing|default}}'], { vars: {}, env: {}, args: [], files: {} });
      assert.deepEqual(result.cmd, ['echo', 'default']);
    });

    it('unknown placeholder without default stays unchanged and warns', () => {
      const result = applyVariant(['echo', '{{unknown}}'], { vars: {}, env: {}, args: [], files: {} });
      assert.deepEqual(result.cmd, ['echo', '{{unknown}}']);
      assert.equal(result.warnings.length, 1);
      assert.match(result.warnings[0], /Unknown placeholder: unknown/);
    });

    it('appends args after replaced cmd', () => {
      const result = applyVariant(['base'], { vars: {}, args: ['--extra', 'arg'], env: {}, files: {} });
      assert.deepEqual(result.cmd, ['base', '--extra', 'arg']);
    });

    it('env is returned as-is', () => {
      const result = applyVariant([], { vars: {}, args: [], env: { FOO: 'bar' }, files: {} });
      assert.deepEqual(result.env, { FOO: 'bar' });
    });

    it('files paths become absolute', () => {
      const result = applyVariant([], {
        vars: {},
        args: [],
        env: {},
        files: { 'sub/file.txt': 'content' }
      }, { cwd: '/base' });
      const expectedPath = resolve('/base', 'sub/file.txt');
      assert.deepEqual(result.files, [{ path: expectedPath, content: 'content' }]);
    });

    it('multiple placeholders in one arg', () => {
      const result = applyVariant(['{{a}}-{{b}}'], { vars: { a: '1', b: '2' }, env: {}, args: [], files: {} });
      assert.deepEqual(result.cmd, ['1-2']);
    });

    it('placeholder in middle of string', () => {
      const result = applyVariant(['pre-{{x}}-post'], { vars: { x: 'mid' }, env: {}, args: [], files: {} });
      assert.deepEqual(result.cmd, ['pre-mid-post']);
    });
  });
});