import { createHash } from 'node:crypto';
import { hostname, userInfo } from 'node:os';
import { execFileSync } from 'node:child_process';
import { resolve } from 'node:path';

/**
 * Returns first 16 hex chars of sha256(str)
 * @param {string} str
 * @returns {string}
 */
export function sha16(str) {
  return createHash('sha256').update(str).digest('hex').slice(0, 16);
}

/**
 * @param {'run'|'machine'|'branch'|'repo'} kind
 * @param {{ unitId?: string, cwd?: string, env?: Record<string,string> }} [opts]
 * @returns {{ identifier: string, transient: boolean, kind: string, source: string }}
 */
export function resolveUnit(kind, opts = {}) {
  const { unitId, cwd = process.cwd(), env = process.env } = opts;

  if (unitId) {
    return {
      identifier: `xp-custom-${sha16(unitId)}`,
      transient: false,
      kind: 'custom',
      source: 'unitId'
    };
  }

  switch (kind) {
    case 'run': {
      return {
        identifier: `xp-run-${sha16(crypto.randomUUID())}`,
        transient: true,
        kind: 'run',
        source: 'randomUUID'
      };
    }
    case 'machine': {
      const value = `${hostname()}|${userInfo().username}`;
      return {
        identifier: `xp-machine-${sha16(value)}`,
        transient: false,
        kind: 'machine',
        source: 'os.hostname+userInfo'
      };
    }
    case 'repo': {
      let value = '';
      let source = '';

      if (env.GITHUB_REPOSITORY) {
        value = env.GITHUB_REPOSITORY;
        source = 'GITHUB_REPOSITORY';
      } else if (env.CI_PROJECT_PATH) {
        value = env.CI_PROJECT_PATH;
        source = 'CI_PROJECT_PATH';
      } else {
        try {
          const url = execFileSync('git', ['config', '--get', 'remote.origin.url'], {
            cwd,
            stdio: ['ignore', 'pipe', 'ignore'],
            timeout: 2000,
            encoding: 'utf8'
          }).trim();
          if (url) {
            value = url
              .replace(/\.git$/, '')
              .replace(/^git@github\.com:/, 'https://github.com/')
              .toLowerCase();
            source = 'git remote';
          }
        } catch {
          // ignore
        }
      }

      if (!value) {
        value = resolve(cwd);
        source = 'cwd';
      }

      return {
        identifier: `xp-repo-${sha16(value)}`,
        transient: false,
        kind: 'repo',
        source
      };
    }
    case 'branch': {
      const repoResult = resolveUnit('repo', { cwd, env });
      let branch = '';
      let branchSource = '';

      if (env.GITHUB_HEAD_REF) {
        branch = env.GITHUB_HEAD_REF;
        branchSource = 'GITHUB_HEAD_REF';
      } else if (env.GITHUB_REF_NAME) {
        branch = env.GITHUB_REF_NAME;
        branchSource = 'GITHUB_REF_NAME';
      } else if (env.CI_COMMIT_REF_NAME) {
        branch = env.CI_COMMIT_REF_NAME;
        branchSource = 'CI_COMMIT_REF_NAME';
      } else {
        try {
          branch = execFileSync('git', ['rev-parse', '--abbrev-ref', 'HEAD'], {
            cwd,
            stdio: ['ignore', 'pipe', 'ignore'],
            timeout: 2000,
            encoding: 'utf8'
          }).trim();
          if (branch && branch !== 'HEAD') {
            branchSource = 'git rev-parse';
          } else {
            branch = 'unknown';
            branchSource = 'fallback';
          }
        } catch {
          branch = 'unknown';
          branchSource = 'fallback';
        }
      }

      const value = `${repoResult.identifier.slice(7)}#${branch}`;
      return {
        identifier: `xp-branch-${sha16(value)}`,
        transient: false,
        kind: 'branch',
        source: `${repoResult.source}+${branchSource}`
      };
    }
    default:
      throw new Error(`Unknown unit kind: ${kind}`);
  }
}