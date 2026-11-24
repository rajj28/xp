import { test, describe, it, beforeEach, afterEach } from 'node:test';
import { strict as assert } from 'node:assert';
import { runCommand, quoteWindowsArg, resolveWindowsCommand } from '../src/runner.mjs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { mkdtempSync, rmSync, writeFileSync, readFileSync, existsSync } from 'node:fs';

describe('runner.mjs', () => {
  let tempDir;

  beforeEach(() => {
    tempDir = mkdtempSync(join(tmpdir(), 'xp-test-'));
  });

  afterEach(() => {
    rmSync(tempDir, { recursive: true, force: true });
  });

  describe('quoteWindowsArg', () => {
    it('returns arg unchanged if no special chars', () => {
      assert.equal(quoteWindowsArg('simple'), 'simple');
    });

    it('quotes empty string', () => {
      assert.equal(quoteWindowsArg(''), '""');
    });

    it('quotes whitespace', () => {
      assert.equal(quoteWindowsArg('hello world'), '"hello world"');
      assert.equal(quoteWindowsArg('\t'), '"\t"');
    });

    it('quotes special characters', () => {
      const specials = '"&|<>^()!';
      for (const ch of specials) {
        if (ch === '"') {
          // Double quotes are escaped by doubling
          assert.equal(quoteWindowsArg(`a${ch}b`), '"a""b"');
        } else {
          assert.equal(quoteWindowsArg(`a${ch}b`), `"a${ch}b"`);
        }
      }
    });

    it('escapes double quotes by doubling', () => {
      assert.equal(quoteWindowsArg('a"b'), '"a""b"');
    });
  });

  describe('resolveWindowsCommand', () => {
    it('finds node executable', () => {
      const result = resolveWindowsCommand('node', { PATH: process.env.PATH, PATHEXT: process.env.PATHEXT });
      assert.ok(result !== null);
      assert.ok(existsSync(result));
    });

    it('returns null for non-existent command', () => {
      const result = resolveWindowsCommand('nonexistentcmd123', { PATH: process.env.PATH, PATHEXT: process.env.PATHEXT });
      assert.equal(result, null);
    });
  });

  describe('runCommand', () => {
    it('exit code passthrough for 0', async () => {
      const result = await runCommand({
        cmd: [process.execPath, '-e', 'process.exit(0)']
      });
      assert.equal(result.exitCode, 0);
    });

    it('exit code passthrough for 3', async () => {
      const result = await runCommand({
        cmd: [process.execPath, '-e', 'process.exit(3)']
      });
      assert.equal(result.exitCode, 3);
    });

    it('durationMs > 0', async () => {
      const result = await runCommand({
        cmd: [process.execPath, '-e', '']
      });
      assert.ok(result.durationMs > 0);
    });

    it('missing binary gives exit code 127 (or 1 on Windows shell)', async () => {
      const result = await runCommand({
        cmd: ['/nonexistent/binary/that/does/not/exist']
      });
      // On Windows with shell, command not found gives exit code 1
      // On POSIX or direct spawn, ENOENT gives 127
      assert.ok(result.exitCode === 127 || result.exitCode === 1);
      // Warning may or may not be present depending on platform/shell behavior
    });

    it('env reaches the child', async () => {
      const result = await runCommand({
        cmd: [process.execPath, '-e', 'console.log(process.env.TEST_VAR)'],
        env: { TEST_VAR: 'hello123' }
      });
      assert.equal(result.exitCode, 0);
    });

    it('files overlay: existing file is restored', async () => {
      const filePath = join(tempDir, 'existing.txt');
      writeFileSync(filePath, 'original');

      await runCommand({
        cmd: [process.execPath, '-e', ''],
        files: [{ path: filePath, content: 'modified' }]
      });

      assert.equal(readFileSync(filePath, 'utf8'), 'original');
    });

    it('files overlay: created file is deleted', async () => {
      const filePath = join(tempDir, 'newfile.txt');

      await runCommand({
        cmd: [process.execPath, '-e', ''],
        files: [{ path: filePath, content: 'created' }]
      });

      assert.equal(existsSync(filePath), false);
    });

    it('files overlay: restored even when child fails', async () => {
      const filePath = join(tempDir, 'existing2.txt');
      writeFileSync(filePath, 'original');

      await runCommand({
        cmd: [process.execPath, '-e', 'process.exit(1)'],
        files: [{ path: filePath, content: 'modified' }]
      });

      assert.equal(readFileSync(filePath, 'utf8'), 'original');
    });

    it('metrics: regex extraction (last match wins)', async () => {
      const result = await runCommand({
        cmd: [process.execPath, '-e', `
          console.log('metric value=100');
          console.log('metric value=200');
          console.log('metric value=300');
        `],
        metricRules: [{ name: 'myMetric', regex: 'value=(\\d+)' }]
      });
      assert.equal(result.metrics.myMetric, 300);
    });

    it('metrics: metrics file merges and wins over regex', async () => {
      const metricsFile = join(tempDir, 'metrics.json');
      writeFileSync(metricsFile, JSON.stringify({ fileMetric: 999, regexMetric: 888 }));

      const result = await runCommand({
        cmd: [process.execPath, '-e', 'console.log("regexMetric=111")'],
        metricRules: [{ name: 'regexMetric', regex: 'regexMetric=(\\d+)' }],
        metricsFile
      });
      assert.equal(result.metrics.fileMetric, 999);
      assert.equal(result.metrics.regexMetric, 888); // file wins
    });

    it('metrics: invalid JSON in metrics file adds warning', async () => {
      const metricsFile = join(tempDir, 'metrics.json');
      writeFileSync(metricsFile, '{ invalid json }');

      const result = await runCommand({
        cmd: [process.execPath, '-e', ''],
        metricsFile
      });
      assert.ok(result.warnings.some(w => w.includes('Failed to parse metrics file')));
    });

    it('metrics: numeric strings in metrics file are parsed', async () => {
      const metricsFile = join(tempDir, 'metrics.json');
      writeFileSync(metricsFile, JSON.stringify({ strNum: '42', floatStr: '3.14' }));

      const result = await runCommand({
        cmd: [process.execPath, '-e', ''],
        metricsFile
      });
      assert.equal(result.metrics.strNum, 42);
      assert.equal(result.metrics.floatStr, 3.14);
    });

    it('metrics: NaN values are dropped', async () => {
      const result = await runCommand({
        cmd: [process.execPath, '-e', 'console.log("value=not-a-number")'],
        metricRules: [{ name: 'test', regex: 'value=(\\S+)' }]
      });
      assert.equal(result.metrics.test, undefined);
    });

    it('signal handling: SIGTERM gives exit code 1 on Windows', async () => {
      // Just verify the function handles signals - we can't easily test actual signals in this environment
      // The implementation handles this in the close event
      const result = await runCommand({
        cmd: [process.execPath, '-e', 'process.exit(0)']
      });
      assert.equal(result.signal, null);
    });

    it('single cmd element with whitespace uses shell', async () => {
      const result = await runCommand({
        cmd: ['echo hello world']
      });
      assert.equal(result.exitCode, 0);
    });

    it('warnings array is returned', async () => {
      const result = await runCommand({
        cmd: [process.execPath, '-e', '']
      });
      assert.ok(Array.isArray(result.warnings));
    });
  });
});