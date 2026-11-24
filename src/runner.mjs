import { spawn } from 'node:child_process';
import { resolve } from 'node:path';
import { mkdirSync, writeFileSync, existsSync, readFileSync, rmSync, statSync } from 'node:fs';
import { constants as osConstants } from 'node:os';
import { performance } from 'node:perf_hooks';

/**
 * Quotes an argument for Windows cmd.exe
 * @param {string} arg
 * @returns {string}
 */
export function quoteWindowsArg(arg) {
  if (!arg || /[\s"&|<>^()!]/.test(arg)) {
    const escaped = arg.replace(/"/g, '""');
    return `"${escaped}"`;
  }
  return arg;
}

/**
 * Resolves a command name to an absolute path on Windows
 * @param {string} name
 * @param {Record<string,string>} env
 * @returns {string|null}
 */
export function resolveWindowsCommand(name, env) {
  const pathEnv = env.PATH || process.env.PATH || '';
  const pathext = (env.PATHEXT || process.env.PATHEXT || '.COM;.EXE;.BAT;.CMD').split(';');

  // If name already has a path separator, check it directly
  if (name.includes('/') || name.includes('\\')) {
    const absolute = resolve(name);
    if (existsSync(absolute)) {
      return absolute;
    }
    // Check with PATHEXT
    for (const ext of pathext) {
      const withExt = absolute + ext;
      if (existsSync(withExt)) {
        return withExt;
      }
    }
    return null;
  }

  // Search PATH
  const paths = pathEnv.split(';').filter(Boolean);
  for (const dir of paths) {
    const candidate = resolve(dir, name);
    if (existsSync(candidate)) {
      return candidate;
    }
    for (const ext of pathext) {
      const withExt = candidate + ext;
      if (existsSync(withExt)) {
        return withExt;
      }
    }
  }
  return null;
}

/**
 * Runs a command with variant applied
 * @param {{
 *   cmd: string[],
 *   env?: Record<string,string>,
 *   cwd?: string,
 *   files?: Array<{ path: string, content: string }>,
 *   metricRules?: Array<{ name: string, regex: RegExp|string }>,
 *   metricsFile?: string|null
 * }} options
 * @returns {Promise<{
 *   exitCode: number,
 *   signal: string|null,
 *   durationMs: number,
 *   metrics: Record<string,number>,
 *   warnings: string[]
 * }>}
 */
export async function runCommand({
  cmd,
  env = {},
  cwd = process.cwd(),
  files = [],
  metricRules = [],
  metricsFile = null
}) {
  const warnings = [];
  const mergedEnv = { ...process.env, ...env };
  // Never hand xp's Flagsmith keys to the wrapped command: it may be an AI agent under test.
  delete mergedEnv.XP_ENV_KEY;
  delete mergedEnv.XP_MASTER_KEY;

  // Track file overlays for restoration
  const fileBackups = new Map(); // path -> { existed: boolean, content: string|null }

  // Write files before spawning
  for (const { path, content } of files) {
    const existed = existsSync(path);
    let oldContent = null;
    if (existed) {
      oldContent = readFileSync(path, 'utf8');
    }
    fileBackups.set(path, { existed, content: oldContent });

    mkdirSync(resolve(path, '..'), { recursive: true });
    writeFileSync(path, content, 'utf8');
  }

  // Cleanup function
  const restoreFiles = () => {
    for (const [path, backup] of fileBackups) {
      if (backup.existed) {
        writeFileSync(path, backup.content, 'utf8');
      } else {
        try {
          rmSync(path);
        } catch {
          // ignore
        }
      }
    }
  };

  // Set up signal handlers: ignore SIGINT/SIGTERM so the child receives them
  // Save previous handlers to restore later
  const prevSigint = process.listeners('SIGINT');
  const prevSigterm = process.listeners('SIGTERM');
  
  // Ignore signals during child execution
  process.removeAllListeners('SIGINT');
  process.removeAllListeners('SIGTERM');
  process.on('SIGINT', () => {});
  process.on('SIGTERM', () => {});

  // Prepare spawn options
  let spawnOptions = {
    cwd,
    env: mergedEnv,
    stdio: metricRules.length > 0 ? ['ignore', 'pipe', 'pipe'] : 'inherit'
  };

  // Determine if we should use shell
  let useShell = false;
  let spawnCmd = cmd;
  let spawnArgs = [];

  if (cmd.length === 1 && /\s/.test(cmd[0])) {
    useShell = true;
    spawnCmd = cmd[0];
  } else {
    const isWindows = process.platform === 'win32';
    if (isWindows) {
      const resolved = resolveWindowsCommand(cmd[0], mergedEnv);
      if (resolved && (resolved.endsWith('.exe') || resolved.endsWith('.com'))) {
        spawnCmd = resolved;
        spawnArgs = cmd.slice(1);
      } else {
        // .cmd, .bat, or not found - use shell
        useShell = true;
        spawnCmd = cmd.map(quoteWindowsArg).join(' ');
      }
    } else {
      spawnCmd = cmd[0];
      spawnArgs = cmd.slice(1);
    }
  }

  if (useShell) {
    spawnOptions.shell = true;
  }

  // Metrics collection
  let outputBuffer = '';
  const metrics = {};

  const startTime = performance.now();

  return new Promise((resolvePromise) => {
    let child;
    try {
      if (useShell) {
        child = spawn(spawnCmd, spawnOptions);
      } else {
        child = spawn(spawnCmd, spawnArgs, spawnOptions);
      }
    } catch (err) {
      // Spawn error (e.g., ENOENT)
      restoreFiles();

      // Restore signal handlers
      process.removeAllListeners('SIGINT');
      process.removeAllListeners('SIGTERM');
      for (const h of prevSigint) process.on('SIGINT', h);
      for (const h of prevSigterm) process.on('SIGTERM', h);

      const durationMs = Math.round((performance.now() - startTime) * 10) / 10;
      warnings.push(`Spawn error: ${err.message}`);
      resolvePromise({
        exitCode: 127,
        signal: null,
        durationMs,
        metrics,
        warnings
      });
      return;
    }

    // Handle output if collecting metrics
    if (metricRules.length > 0) {
      const appendOutput = (chunk) => {
        outputBuffer += chunk.toString();
        // Keep last 4 MiB
        if (outputBuffer.length > 4 * 1024 * 1024) {
          outputBuffer = outputBuffer.slice(-4 * 1024 * 1024);
        }
      };

      child.stdout?.on('data', (chunk) => {
        appendOutput(chunk);
        process.stdout.write(chunk);
      });
      child.stderr?.on('data', (chunk) => {
        appendOutput(chunk);
        process.stderr.write(chunk);
      });
    }

    child.on('close', (code, signal) => {
      const durationMs = Math.round((performance.now() - startTime) * 10) / 10;

      // Restore files
      restoreFiles();

      // Restore signal handlers
      process.removeAllListeners('SIGINT');
      process.removeAllListeners('SIGTERM');
      for (const h of prevSigint) process.on('SIGINT', h);
      for (const h of prevSigterm) process.on('SIGTERM', h);

      // Extract metrics from output
      if (metricRules.length > 0) {
        for (const { name, regex } of metricRules) {
          const re = typeof regex === 'string' ? new RegExp(regex, 'mg') : new RegExp(regex.source, regex.flags + (regex.flags.includes('g') ? '' : 'g'));
          const matches = outputBuffer.matchAll(re);
          let lastMatch = null;
          for (const match of matches) {
            lastMatch = match;
          }
          if (lastMatch && lastMatch[1]) {
            const value = Number(lastMatch[1]);
            if (!Number.isNaN(value)) {
              metrics[name] = value;
            }
          }
        }
      }

      // Parse metrics file
      if (metricsFile && existsSync(metricsFile)) {
        try {
          const content = readFileSync(metricsFile, 'utf8');
          const fileMetrics = JSON.parse(content);
          for (const [key, value] of Object.entries(fileMetrics)) {
            if (typeof value === 'number' && Number.isFinite(value)) {
              metrics[key] = value;
            } else if (typeof value === 'string') {
              const num = Number(value);
              if (Number.isFinite(num)) {
                metrics[key] = num;
              }
            }
          }
        } catch {
          warnings.push(`Failed to parse metrics file: ${metricsFile}`);
        }
      }

      // Determine exit code
      let exitCode;
      if (signal) {
        if (process.platform === 'win32') {
          exitCode = 1;
        } else {
          const sigNum = osConstants.signals[signal];
          exitCode = sigNum ? 128 + sigNum : 1;
        }
      } else {
        exitCode = code ?? 0;
      }

      resolvePromise({
        exitCode,
        signal,
        durationMs,
        metrics,
        warnings
      });
    });

    child.on('error', (err) => {
      const durationMs = Math.round((performance.now() - startTime) * 10) / 10;
      restoreFiles();

      // Restore signal handlers
      process.removeAllListeners('SIGINT');
      process.removeAllListeners('SIGTERM');
      for (const h of prevSigint) process.on('SIGINT', h);
      for (const h of prevSigterm) process.on('SIGTERM', h);

      warnings.push(`Spawn error: ${err.message}`);
      resolvePromise({
        exitCode: 127,
        signal: null,
        durationMs,
        metrics,
        warnings
      });
    });
  });
}