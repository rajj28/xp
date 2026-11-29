// Shared helpers for the generated QA agent experiment scripts.
import { spawn } from 'node:child_process';
import { access, cp, mkdir, readdir } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { performance } from 'node:perf_hooks';
import { fileURLToPath } from 'node:url';

export const AGENT_DIR = path.dirname(fileURLToPath(import.meta.url));
export const REPO_ROOT = path.resolve(AGENT_DIR, '..', '..');
export const TASKS_DIR = path.join(AGENT_DIR, 'tasks');

export function resolveExpDir() {
  return path.resolve(process.env.XP_EXP_DIR || 'D:/t3-exp');
}

export async function listTaskIds() {
  const entries = await readdir(TASKS_DIR, { withFileTypes: true });
  return entries.filter((entry) => entry.isDirectory()).map((entry) => entry.name).sort();
}

export async function copyTask(taskId, workspace) {
  const source = path.join(TASKS_DIR, taskId);
  await access(source);
  await cp(source, workspace, {
    recursive: true,
    filter: (sourcePath) => sourcePath.split(/[/\\]/).some((part) => part === '.solution') === false,
  });
}

export async function copySolution(taskId, workspace) {
  const solution = path.join(TASKS_DIR, taskId, '.solution');
  await access(solution);
  const entries = await readdir(solution, { withFileTypes: true });
  for (const entry of entries) {
    await cp(path.join(solution, entry.name), path.join(workspace, entry.name), { recursive: true });
  }
}

export function tokenizeCommand(text) {
  const tokens = [];
  let token = '';
  let quote = null;
  let started = false;

  for (let index = 0; index < text.length; index += 1) {
    const character = text[index];
    if (quote) {
      if (character === quote) {
        quote = null;
      } else {
        token += character;
      }
      started = true;
      continue;
    }
    if (character === '"' || character === "'") {
      quote = character;
      started = true;
      continue;
    }
    if (/\s/.test(character)) {
      if (started) {
        tokens.push(token);
        token = '';
        started = false;
      }
      continue;
    }
    if (character === '\\' && index + 1 < text.length && (text[index + 1] === '"' || text[index + 1] === "'")) {
      index += 1;
      token += text[index];
      started = true;
      continue;
    }
    token += character;
    started = true;
  }

  if (quote) throw new Error('unterminated quote in XP_AGENT_CMD');
  if (started) tokens.push(token);
  return tokens;
}

function substituteTemplateTokens(tokens, values) {
  const patterns = {
    workspace: [/\{workspace\}/g, /\{\{workspace\}\}/g, /<workspace>/g, /\$XP_WORKSPACE/g],
    task: [/\{task\}/g, /\{\{task\}\}/g, /<task(?:\.md text)?>/g, /\$XP_TASK/g],
    model: [/\{model\}/g, /\{\{model\}\}/g, /<model>/g, /\$XP_MODEL/g],
    usage: [/\{usage(?:_file)?\}/g, /\{\{usage(?:_file)?\}\}/g, /<usage(?:\.json)?>/g, /\$XP_USAGE_FILE/g],
  };

  return tokens.map((token) => {
    let result = token;
    for (const [name, expressions] of Object.entries(patterns)) {
      for (const expression of expressions) result = result.replace(expression, values[name]);
    }
    return result;
  });
}

export function buildAgentCommand({ taskId, taskText, model, workspace, usageFile, agent }) {
  if (agent === 'fake-pass' || agent === 'fake-fail') {
    return { command: agent, args: [] };
  }

  const override = process.env.XP_AGENT_CMD;
  const values = {
    workspace,
    task: taskText,
    model,
    usage: usageFile,
  };
  if (override) {
    const tokens = substituteTemplateTokens(tokenizeCommand(override), values);
    if (tokens.length === 0) throw new Error('XP_AGENT_CMD is empty');
    return { command: tokens[0], args: tokens.slice(1) };
  }

  return {
    command: 'hermes',
    args: [
      '-z',
      taskText,
      '--provider',
      'nvidia',
      '-m',
      model,
      '-t',
      'file,terminal',
      '--usage-file',
      usageFile,
    ],
  };
}

function quoteWindowsArg(argument) {
  const value = String(argument);
  if (value.length > 0 && !/[\s"&|<>^()!]/.test(value)) return value;
  return `"${value.replace(/"/g, '""')}"`;
}

async function resolveWindowsCommand(name) {
  if (path.extname(name).toLowerCase() === '.exe' || path.extname(name).toLowerCase() === '.com') {
    return { path: name, shell: false };
  }
  if (path.isAbsolute(name)) {
    try {
      await access(name);
      return { path: name, shell: /\.cmd$|\.bat$/i.test(name) };
    } catch {
      return { path: name, shell: true };
    }
  }

  const pathValue = process.env.PATH || '';
  const extensions = (process.env.PATHEXT || '.COM;.EXE;.BAT;.CMD')
    .split(';')
    .filter(Boolean);
  const candidates = [name, ...extensions.map((extension) => `${name}${extension.toLowerCase()}`)];
  for (const directory of pathValue.split(path.delimiter)) {
    if (!directory) continue;
    for (const candidate of candidates) {
      const fullPath = path.join(directory, candidate);
      try {
        await access(fullPath);
        return { path: fullPath, shell: /\.cmd$|\.bat$/i.test(fullPath) };
      } catch {
        // Keep looking.
      }
    }
  }
  return { path: name, shell: true };
}

export async function spawnProcess(command, args, { cwd, timeoutMs = 0 } = {}) {
  const started = performance.now();
  let useShell = false;
  let executable = command;

  if (process.platform === 'win32') {
    const resolved = await resolveWindowsCommand(command);
    executable = resolved.path;
    useShell = resolved.shell;
  }

  const child = useShell
    ? spawn([executable, ...args].map(quoteWindowsArg).join(' '), {
      cwd,
      shell: true,
      stdio: 'inherit',
      windowsHide: true,
    })
    : spawn(executable, args, {
      cwd,
      shell: false,
      stdio: 'inherit',
      windowsHide: true,
    });

  let timedOut = false;
  let timer = null;
  let killTimer = null;
  let closed = false;
  if (timeoutMs > 0) {
    timer = setTimeout(() => {
      timedOut = true;
      child.kill('SIGTERM');
      killTimer = setTimeout(() => {
        if (!closed) child.kill('SIGKILL');
      }, 1000).unref();
    }, timeoutMs);
  }

  return new Promise((resolve) => {
    child.once('error', (error) => {
      closed = true;
      if (timer) clearTimeout(timer);
      if (killTimer) clearTimeout(killTimer);
      resolve({
        exitCode: 127,
        signal: null,
        timedOut,
        elapsedMs: performance.now() - started,
        error,
      });
    });
    child.once('close', (code, signal) => {
      closed = true;
      if (timer) clearTimeout(timer);
      if (killTimer) clearTimeout(killTimer);
      resolve({
        exitCode: timedOut ? 124 : (code ?? (signal ? 1 : 0)),
        signal: signal ?? null,
        timedOut,
        elapsedMs: performance.now() - started,
        error: null,
      });
    });
  });
}

// Child `node --test` must not inherit NODE_TEST_* / NODE_OPTIONS from the
// parent test runner: Node skips nested test invocation ("skipping running
// files") and returns exit 0 without running any tests, which masks failures.
export function spawnTestEnv() {
  const env = { ...process.env };
  for (const key of Object.keys(env)) {
    if (key.startsWith('NODE_') || key === 'NODE_OPTIONS') delete env[key];
  }
  return env;
}

export function extractTotalTokens(value) {
  if (!value || typeof value !== 'object') return null;
  const directKeys = ['total_tokens', 'totalTokens', 'tokens_total'];
  for (const key of directKeys) {
    if (typeof value[key] === 'number' && Number.isFinite(value[key])) return value[key];
  }
  if (value.tokens && typeof value.tokens === 'object') {
    const nested = extractTotalTokens(value.tokens);
    if (nested !== null) return nested;
  }
  if (typeof value.tokens === 'number' && Number.isFinite(value.tokens)) return value.tokens;

  const inputKeys = ['input_tokens', 'inputTokens', 'prompt_tokens', 'promptTokens'];
  const outputKeys = ['output_tokens', 'outputTokens', 'completion_tokens', 'completionTokens'];
  const input = inputKeys.map((key) => value[key]).find(Number.isFinite);
  const output = outputKeys.map((key) => value[key]).find(Number.isFinite);
  if (input !== undefined || output !== undefined) return (input ?? 0) + (output ?? 0);
  return null;
}

export function defaultModel() {
  return process.env.XP_AGENT_MODEL || 'minimaxai/minimax-m3.1';
}

export function homeTempName(prefix) {
  return `${prefix}-${process.pid}-${Date.now()}-${Math.random().toString(16).slice(2)}`;
}

export function formatCommand(command, args) {
  return [command, ...args]
    .map((part) => (/[\s"&|<>^()!]/.test(part) ? JSON.stringify(part) : part))
    .join(' ');
}

export const platformInfo = `${os.platform()} ${os.arch()}`;
