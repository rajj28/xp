import { test, describe, it, beforeEach, afterEach } from 'node:test';
import { strict as assert } from 'node:assert';
import { sha16, resolveUnit } from '../src/units.mjs';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

describe('units.mjs', () => {
  describe('sha16', () => {
    it('returns first 16 hex chars of sha256', () => {
      const result = sha16('test');
      assert.equal(typeof result, 'string');
      assert.equal(result.length, 16);
      assert.match(result, /^[0-9a-f]{16}$/);
    });

    it('is deterministic', () => {
      assert.equal(sha16('hello'), sha16('hello'));
    });

    it('differs for different inputs', () => {
      assert.notEqual(sha16('a'), sha16('b'));
    });
  });

  describe('resolveUnit', () => {
    const baseOpts = { cwd: '/tmp', env: {} };

    it('custom unitId returns xp-custom-<sha16>', () => {
      const result = resolveUnit('run', { ...baseOpts, unitId: 'my-id' });
      assert.equal(result.kind, 'custom');
      assert.equal(result.transient, false);
      assert.equal(result.source, 'unitId');
      assert.match(result.identifier, /^xp-custom-[0-9a-f]{16}$/);
      // Verify it's sha16 of the unitId
      assert.equal(result.identifier, `xp-custom-${sha16('my-id')}`);
    });

    it('run kind returns xp-run-<sha16> with transient=true', () => {
      const result = resolveUnit('run', baseOpts);
      assert.equal(result.kind, 'run');
      assert.equal(result.transient, true);
      assert.equal(result.source, 'randomUUID');
      assert.match(result.identifier, /^xp-run-[0-9a-f]{16}$/);
    });

    it('two run calls produce different identifiers', () => {
      const r1 = resolveUnit('run', baseOpts);
      const r2 = resolveUnit('run', baseOpts);
      assert.notEqual(r1.identifier, r2.identifier);
    });

    it('machine kind uses hostname|username', () => {
      const result = resolveUnit('machine', baseOpts);
      assert.equal(result.kind, 'machine');
      assert.equal(result.transient, false);
      assert.equal(result.source, 'os.hostname+userInfo');
      assert.match(result.identifier, /^xp-machine-[0-9a-f]{16}$/);
    });

    it('machine is stable across two calls', () => {
      const r1 = resolveUnit('machine', baseOpts);
      const r2 = resolveUnit('machine', baseOpts);
      assert.equal(r1.identifier, r2.identifier);
    });

    it('repo uses GITHUB_REPOSITORY when available', () => {
      const result = resolveUnit('repo', { ...baseOpts, env: { GITHUB_REPOSITORY: 'owner/repo' } });
      assert.equal(result.kind, 'repo');
      assert.equal(result.transient, false);
      assert.equal(result.source, 'GITHUB_REPOSITORY');
      assert.equal(result.identifier, `xp-repo-${sha16('owner/repo')}`);
    });

    it('repo falls back to CI_PROJECT_PATH', () => {
      const result = resolveUnit('repo', { ...baseOpts, env: { CI_PROJECT_PATH: 'group/project' } });
      assert.equal(result.source, 'CI_PROJECT_PATH');
      assert.equal(result.identifier, `xp-repo-${sha16('group/project')}`);
    });

    it('repo falls back to cwd when no git/env', () => {
      const testCwd = fs.mkdtempSync(path.join(os.tmpdir(), 'xp-units-')) // an empty dir: a clone of this repo has a git remote;
      const result = resolveUnit('repo', { ...baseOpts, cwd: testCwd });
      assert.equal(result.source, 'cwd');
      assert.equal(result.identifier, `xp-repo-${sha16(testCwd)}`);
    });

    it('branch uses GITHUB_HEAD_REF when available', () => {
      const result = resolveUnit('branch', {
        ...baseOpts,
        env: { GITHUB_REPOSITORY: 'owner/repo', GITHUB_HEAD_REF: 'feature-branch' }
      });
      assert.equal(result.kind, 'branch');
      assert.equal(result.transient, false);
      assert.match(result.identifier, /^xp-branch-[0-9a-f]{16}$/);
      assert.match(result.source, /GITHUB_HEAD_REF$/);
    });

    it('branch falls back through GITHUB_REF_NAME, CI_COMMIT_REF_NAME, git, unknown', () => {
      // GITHUB_REF_NAME
      let result = resolveUnit('branch', {
        ...baseOpts,
        env: { GITHUB_REPOSITORY: 'owner/repo', GITHUB_REF_NAME: 'main' }
      });
      assert.match(result.source, /GITHUB_REF_NAME$/);

      // CI_COMMIT_REF_NAME
      result = resolveUnit('branch', {
        ...baseOpts,
        env: { GITHUB_REPOSITORY: 'owner/repo', CI_COMMIT_REF_NAME: 'develop' }
      });
      assert.match(result.source, /CI_COMMIT_REF_NAME$/);

      // unknown fallback
      result = resolveUnit('branch', {
        ...baseOpts,
        env: { GITHUB_REPOSITORY: 'owner/repo' }
      });
      assert.match(result.source, /fallback$/);
      assert.match(result.identifier, /^xp-branch-[0-9a-f]{16}$/);
    });

    it('throws on unknown kind', () => {
      assert.throws(() => resolveUnit('unknown', baseOpts), /Unknown unit kind/);
    });
  });
});