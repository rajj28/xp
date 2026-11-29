import { resolve, relative, isAbsolute } from 'node:path';
import { mkdirSync, writeFileSync, existsSync, readFileSync, rmSync } from 'node:fs';

/**
 * Error thrown when a variant document is invalid
 */
export class VariantError extends Error {
  constructor(message) {
    super(message);
    this.name = 'VariantError';
  }
}

/**
 * Validates that a path is relative and resolves within cwd
 * @param {string} path
 * @param {string} cwd
 * @returns {string} absolute path
 * @throws {VariantError}
 */
function validateFilePath(path, cwd) {
  if (isAbsolute(path)) {
    throw new VariantError(`Absolute path not allowed: ${path}`);
  }
  const absolute = resolve(cwd, path);
  const rel = relative(cwd, absolute);
  if (rel.startsWith('..') || isAbsolute(rel)) {
    throw new VariantError(`Path escapes cwd: ${path}`);
  }
  return absolute;
}

/**
 * Converts value to string for env/vars, throws on invalid types
 * @param {unknown} value
 * @param {string} key
 * @returns {string}
 * @throws {VariantError}
 */
function toStringValue(value, key) {
  if (typeof value === 'string') return value;
  if (typeof value === 'number' || typeof value === 'boolean') return String(value);
  throw new VariantError(`${key}: value must be string, number, or boolean`);
}

/**
 * Parses a variant value into a variant document
 * @param {string|object|null|undefined} value
 * @param {{ cwd?: string }} [options]
 * @returns {{ env: Record<string,string>, args: string[], vars: Record<string,string>, files: Record<string,string>, unknownKeys: string[] }}
 */
export function parseVariant(value, { cwd = process.cwd() } = {}) {
  const result = {
    env: {},
    args: [],
    vars: {},
    files: {},
    unknownKeys: []
  };

  if (value === null || value === undefined || value === '') {
    return result;
  }

  let parsed;
  let originalString = null;
  if (typeof value === 'string') {
    originalString = value;
    try {
      parsed = JSON.parse(value);
    } catch {
      return { ...result, vars: { value: value } };
    }
  } else {
    parsed = value;
  }

  if (parsed === null || typeof parsed !== 'object' || Array.isArray(parsed)) {
    // Return the parsed value as a string - use JSON.stringify for arrays/objects to preserve format
    const returnValue = Array.isArray(parsed) || (parsed !== null && typeof parsed === 'object')
      ? JSON.stringify(parsed)
      : String(parsed);
    return { ...result, vars: { value: returnValue } };
  }

  for (const [key, val] of Object.entries(parsed)) {
    switch (key) {
      case 'env': {
        if (val !== null && typeof val === 'object' && !Array.isArray(val)) {
          for (const [envKey, envVal] of Object.entries(val)) {
            result.env[envKey] = toStringValue(envVal, `env.${envKey}`);
          }
        }
        break;
      }
      case 'args': {
        if (Array.isArray(val)) {
          for (const arg of val) {
            if (typeof arg === 'string' || typeof arg === 'number') {
              result.args.push(String(arg));
            } else {
              throw new VariantError('args: must be array of strings or numbers');
            }
          }
        } else if (val !== undefined && val !== null) {
          throw new VariantError('args: must be array');
        }
        break;
      }
      case 'vars': {
        if (val !== null && typeof val === 'object' && !Array.isArray(val)) {
          for (const [varKey, varVal] of Object.entries(val)) {
            result.vars[varKey] = toStringValue(varVal, `vars.${varKey}`);
          }
        }
        break;
      }
      case 'files': {
        if (val !== null && typeof val === 'object' && !Array.isArray(val)) {
          for (const [filePath, fileContent] of Object.entries(val)) {
            if (typeof fileContent !== 'string') {
              throw new VariantError(`files.${filePath}: value must be string`);
            }
            result.files[validateFilePath(filePath, cwd)] = fileContent;
          }
        }
        break;
      }
      default:
        result.unknownKeys.push(key);
    }
  }

  return result;
}

/**
 * Applies a variant to a command
 * @param {string[]} cmd
 * @param {{ env: Record<string,string>, args: string[], vars: Record<string,string>, files: Record<string,string> }} variant
 * @param {{ cwd?: string }} [options]
 * @returns {{ cmd: string[], env: Record<string,string>, files: Array<{ path: string, content: string }>, warnings: string[] }}
 */
export function applyVariant(cmd, variant, { cwd = process.cwd() } = {}) {
  const warnings = [];
  const { env = {}, args = [], vars = {}, files = {} } = variant;

  // Replace placeholders in cmd
  const replacedCmd = cmd.map(arg => {
    return arg.replace(/\{\{([^}|]+)(?:\|([^}]*))?\}\}/g, (match, name, defaultValue) => {
      if (name in vars) {
        return vars[name];
      }
      if (defaultValue !== undefined) {
        return defaultValue;
      }
      warnings.push(`Unknown placeholder: ${name}`);
      return match;
    });
  });

  // Convert files to absolute paths
  const absoluteFiles = [];
  for (const [path, content] of Object.entries(files)) {
    absoluteFiles.push({ path: resolve(cwd, path), content });
  }

  return {
    cmd: [...replacedCmd, ...args],
    env,
    files: absoluteFiles,
    warnings
  };
}