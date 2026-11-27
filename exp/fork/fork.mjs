#!/usr/bin/env node
// exp/fork/fork.mjs - "Fork the Failure" (SPEC.md section 8, E1).
// When a coding agent's change fails CI, is it better to resume the same session or start a fresh one?
//   harvest  run first attempts on exp/fork/tasks until enough fail the hidden CI suite; snapshot each failure
//   recover  restore one failed checkpoint and recover it with --strategy resume|fresh (called by xp run)
//   loop     run `recover` through `xp run <flag>` round-robin over the checkpoints
import { spawn } from 'node:child_process';
import { appendFileSync, cpSync, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

export const FORK_DIR = path.dirname(fileURLToPath(import.meta.url));
export const TASKS_DIR = path.join(FORK_DIR, 'tasks');
const BIN_XP = path.resolve(FORK_DIR, '..', '..', 'bin', 'xp.mjs');
const EXP = path.join(process.env.XP_EXP_DIR || 'D:\\t3-exp', 'fork');
const CP_DIR = path.join(EXP, 'cp');
const OUT = process.env.XP_FORK_OUT || path.join(FORK_DIR, 'out');
const CI_CAP = 6000;

export const RECOVER_ASK = 'CI ran the full test suite on this change and it failed. Fix the implementation so that every test passes. Do not edit test files.';

export function recoveryPrompt(strategy, taskText, ci) {
  const tail = `\n\nCI output:\n\`\`\`\n${ci}\n\`\`\`\n`;
  if (strategy === 'resume') return RECOVER_ASK + tail;
  if (strategy === 'fresh') return `${taskText.trim()}\n\nA previous attempt already worked on this task in the current directory. ${RECOVER_ASK}${tail}`;
  throw new Error(`unknown strategy: ${strategy}`);
}

export function parseSessionId(stdout) {
  const all = [...String(stdout).matchAll(/session_id:\s*(\S+)/g)];
  return all.length ? all[all.length - 1][1] : null;
}

async function db(readOnly) {
  const { DatabaseSync } = await import('node:sqlite');
  const d = new DatabaseSync(process.env.XP_HERMES_DB || path.join(process.env.HERMES_HOME || '', 'state.db'), { readOnly });
  d.exec('PRAGMA busy_timeout = 15000'); // Hermes processes write to the same file
  return d;
}

// Copy a session (row + messages) under a new id so every replay resumes the same history, untouched by earlier replays.
export function forkSessionIn(d, srcId, newId) {
  const scols = d.prepare('PRAGMA table_info(sessions)').all().map((c) => c.name);
  const mcols = d.prepare('PRAGMA table_info(messages)').all().map((c) => c.name).filter((c) => c !== 'id');
  if (!d.prepare('SELECT 1 FROM sessions WHERE id = ?').get(srcId)) throw new Error(`no session ${srcId}`);
  d.exec('BEGIN');
  try {
    const sel = scols.map((c) => (c === 'id' ? '?' : c === 'title' ? 'NULL' : c)).join(', ');
    d.prepare(`INSERT INTO sessions (${scols.join(', ')}) SELECT ${sel} FROM sessions WHERE id = ?`).run(newId, srcId);
    const msel = mcols.map((c) => (c === 'session_id' ? '?' : c)).join(', ');
    d.prepare(`INSERT INTO messages (${mcols.join(', ')}) SELECT ${msel} FROM messages WHERE session_id = ? ORDER BY id`).run(newId, srcId);
    d.exec('COMMIT');
  } catch (e) { d.exec('ROLLBACK'); throw e; }
  return newId;
}

export function sessionTokensIn(d, id) {
  const r = d.prepare('SELECT input_tokens, output_tokens FROM sessions WHERE id = ?').get(id);
  return r ? Number(r.input_tokens || 0) + Number(r.output_tokens || 0) : null;
}

async function withDb(readOnly, fn) { const d = await db(readOnly); try { return fn(d); } finally { d.close(); } }

function run(cmd, args, { cwd, env, timeoutMs = 0 } = {}) {
  return new Promise((resolve) => {
    const t0 = Date.now();
    const child = spawn(cmd, args, { cwd, env, stdio: ['ignore', 'pipe', 'pipe'], windowsHide: true });
    let out = '', err = '', timedOut = false;
    child.stdout.on('data', (b) => { out += b; });
    child.stderr.on('data', (b) => { err += b; });
    const timer = timeoutMs ? setTimeout(() => { timedOut = true; child.kill(); }, timeoutMs) : null;
    child.on('error', (e) => { err += String(e); });
    child.on('close', (code) => { if (timer) clearTimeout(timer); resolve({ code, out, err, timedOut, seconds: (Date.now() - t0) / 1000 }); });
  });
}

const TIMEOUT_MS = Number(process.env.XP_TASK_TIMEOUT_MS ?? 300000);

// --ignore-user-config drops config.yaml's fallback_providers, so every run uses exactly XP_AGENT_MODEL (a fallback would mix models).
export function hermesArgs(promptFile, resume, maxTurns, model = process.env.XP_AGENT_MODEL) {
  if (!model) throw new Error('XP_AGENT_MODEL is not set');
  return ['chat', '-Q', '--yolo', '--ignore-user-config', '--source', 'xpfork', '--provider', 'nvidia', '-m', model, '-t', 'file,terminal',
    '--max-turns', String(maxTurns), '--run-budget', String(Math.max(60, Math.floor(TIMEOUT_MS / 1000) - 30)),
    '--query-file', promptFile, ...(resume ? ['--resume', resume] : [])];
}

async function runHermes(workspace, prompt, resume, maxTurns) {
  mkdirSync(path.join(EXP, 'prompts'), { recursive: true });
  const promptFile = path.join(EXP, 'prompts', `${path.basename(workspace)}-${Date.now()}.txt`);
  writeFileSync(promptFile, prompt);
  // Hermes ignores the process cwd for its tools; TERMINAL_CWD points them at the workspace.
  const r = await run(process.env.XP_HERMES_BIN || 'hermes', hermesArgs(promptFile, resume, maxTurns), {
    cwd: workspace, env: { ...Object.fromEntries(Object.entries(process.env).filter(([k]) => !k.startsWith('XP_'))), TERMINAL_CWD: workspace }, timeoutMs: TIMEOUT_MS,
  });
  return { ...r, sessionId: parseSessionId(`${r.out}
${r.err}`) }; // hermes -Q prints session_id on stderr
}

function copyTaskTo(taskId, workspace) {
  rmSync(workspace, { recursive: true, force: true });
  cpSync(path.join(TASKS_DIR, taskId), workspace, {
    recursive: true, filter: (p) => !/[\\/](\.solution|hidden)([\\/]|$)/.test(p.slice(path.join(TASKS_DIR, taskId).length)),
  });
}

// CI = the workspace's code with the task's original visible tests plus the hidden suite. Test edits by the agent never count.
export async function score(taskId, workspace) {
  const dir = mkdtempSync(path.join(EXP, 'score-'));
  try {
    cpSync(workspace, dir, { recursive: true, filter: (p) => !/[\\/](node_modules|\.git)([\\/]|$)/.test(p) });
    rmSync(path.join(dir, 'test'), { recursive: true, force: true });
    cpSync(path.join(TASKS_DIR, taskId, 'test'), path.join(dir, 'test'), { recursive: true });
    for (const f of readdirSync(path.join(TASKS_DIR, taskId, 'hidden'))) cpSync(path.join(TASKS_DIR, taskId, 'hidden', f), path.join(dir, 'test', f));
    const files = readdirSync(path.join(dir, 'test')).filter((f) => f.endsWith('.test.mjs')).map((f) => path.join('test', f));
    const env = { ...process.env }; for (const k of Object.keys(env)) if (k.startsWith('NODE_')) delete env[k];
    const r = await run(process.execPath, ['--test', '--test-reporter=spec', ...files], { cwd: dir, env, timeoutMs: 60000 });
    const text = (r.out + r.err).replaceAll(dir, '<workspace>');
    return { passed: r.code === 0, ci: text.length > CI_CAP ? `${text.slice(0, CI_CAP)}\n[... truncated]` : text };
  } finally { rmSync(dir, { recursive: true, force: true }); }
}

const taskIds = () => readdirSync(TASKS_DIR).filter((d) => existsSync(path.join(TASKS_DIR, d, 'task.md'))).sort();
const taskText = (id) => readFileSync(path.join(TASKS_DIR, id, 'task.md'), 'utf8');
const jsonl = (file, row) => { mkdirSync(path.dirname(file), { recursive: true }); appendFileSync(file, `${JSON.stringify(row)}\n`); };

// A checkpoint must be a real attempt: the agent changed the implementation, finished cleanly, and CI still failed.
export function srcChanged(taskId, workspace) {
  const dir = path.join(TASKS_DIR, taskId, 'src');
  return readdirSync(dir).some((f) => !existsSync(path.join(workspace, 'src', f))
    || readFileSync(path.join(workspace, 'src', f), 'utf8') !== readFileSync(path.join(dir, f), 'utf8'));
}

async function harvest({ target = 20, max = 60, start = 0, jobs = 1, firstTurns = 3 }) {
  const ids = taskIds(); let failures = existsSync(CP_DIR) ? readdirSync(CP_DIR).length : 0;
  const worker = async (k) => {
    for (let i = start + k; i < max && failures < target; i += jobs) {
      const task = ids[i % ids.length], cp = `cp${String(i).padStart(3, '0')}-${task}`, ws = path.join(EXP, 'ws', cp);
      copyTaskTo(task, ws);
      const h = await runHermes(ws, taskText(task), null, firstTurns);
      const s = await score(task, ws), changed = srcChanged(task, ws);
      const tokens = h.sessionId ? await withDb(true, (d) => sessionTokensIn(d, h.sessionId)) : null;
      const row = { cp, task, sessionId: h.sessionId, first_pass: s.passed ? 1 : 0, src_changed: changed, tokens, agent_s: h.seconds,
        exit: h.code, timedOut: h.timedOut, first_turns: firstTurns, at: new Date().toISOString() };
      jsonl(path.join(OUT, 'harvest.jsonl'), row);
      if (!s.passed && changed && h.sessionId && !h.timedOut && h.code === 0 && failures < target) {
        cpSync(ws, path.join(CP_DIR, cp, 'snapshot'), { recursive: true });
        writeFileSync(path.join(CP_DIR, cp, 'meta.json'), JSON.stringify({ cp, task, sessionId: h.sessionId, workspace: ws, ci: s.ci }, null, 2));
        failures++;
      }
      console.log(`[harvest] ${i} ${task} pass=${row.first_pass} changed=${changed} tokens=${tokens} ${h.seconds.toFixed(0)}s exit=${h.code}${h.timedOut ? ' TIMEOUT' : ''} failures=${failures}`);
    }
  };
  await Promise.all(Array.from({ length: jobs }, (_, k) => worker(k)));
}

export async function recover(cp, strategy, metricsFile) {
  const meta = JSON.parse(readFileSync(path.join(CP_DIR, cp, 'meta.json'), 'utf8'));
  rmSync(meta.workspace, { recursive: true, force: true });
  cpSync(path.join(CP_DIR, cp, 'snapshot'), meta.workspace, { recursive: true }); // same path as the original attempt, so resumed history stays valid
  const prompt = recoveryPrompt(strategy, taskText(meta.task), meta.ci);
  let resumeId = null, base = 0;
  if (strategy === 'resume') {
    resumeId = `${meta.sessionId}_fork${Date.now().toString(36)}`;
    base = await withDb(false, (d) => { forkSessionIn(d, meta.sessionId, resumeId); return sessionTokensIn(d, resumeId); });
  }
  const h = await runHermes(meta.workspace, prompt, resumeId, Number(process.env.XP_RECOVER_TURNS ?? 20));
  const sid = resumeId ?? h.sessionId;
  const total = sid ? await withDb(true, (d) => sessionTokensIn(d, sid)) : null;
  const s = await score(meta.task, meta.workspace);
  // A timeout is scored as it stands (CI decides). An agent error (non-zero exit, e.g. the API failed) writes no metrics and exits 2, so it is dropped.
  const agentError = !h.timedOut && h.code !== 0;
  const metrics = { fixed: s.passed ? 1 : 0, tokens: total == null ? null : total - base, agent_s: Math.round(h.seconds * 10) / 10 };
  jsonl(path.join(OUT, 'recover.jsonl'), { cp, task: meta.task, strategy, ...metrics, agentError, sessionId: sid, sessionOut: h.sessionId, exit: h.code, timedOut: h.timedOut, at: new Date().toISOString() });
  console.log(`[recover] ${cp} ${strategy} fixed=${metrics.fixed} tokens=${metrics.tokens} ${metrics.agent_s}s${h.timedOut ? ' TIMEOUT' : ''}${agentError ? ` AGENT-ERROR exit=${h.code}` : ''}`);
  if (agentError) { process.exitCode = 2; return metrics; }
  if (metricsFile) writeFileSync(metricsFile, JSON.stringify(metrics));
  return metrics;
}

// Parallel jobs each own a disjoint set of checkpoints, because a checkpoint's workspace path is fixed.
async function loop({ flag, runs, logJson, jobs = 1 }) {
  const cps = readdirSync(CP_DIR).filter((d) => existsSync(path.join(CP_DIR, d, 'meta.json'))).sort();
  if (cps.length < jobs) throw new Error(`need at least ${jobs} checkpoints, have ${cps.length}`);
  let started = 0;
  const worker = async (k) => {
    const mine = cps.filter((_, j) => j % jobs === k), metricsFile = path.join(FORK_DIR, `.xp-metrics-${k}.json`);
    for (let n = 0; started < runs; n++) {
      const i = ++started, cp = mine[n % mine.length];
      rmSync(metricsFile, { force: true });
      const r = await run(process.execPath, [BIN_XP, 'run', flag, '--unit', 'run', '--metrics-file', path.basename(metricsFile), '--log-json', path.resolve(logJson),
        '--', process.execPath, path.join(FORK_DIR, 'fork.mjs'), 'recover', cp, '--strategy', '{{strategy}}', '--metrics-file', metricsFile], { cwd: FORK_DIR });
      console.log(`[loop] ${i}/${runs} ${cp} exit=${r.code} ${(r.out.match(/\[recover\][^\n]*/) || [r.err.trim().split('\n').pop()])[0]}`);
    }
  };
  await Promise.all(Array.from({ length: jobs }, (_, k) => worker(k)));
}

function opt(argv, name, def) { const i = argv.indexOf(`--${name}`); return i >= 0 ? argv[i + 1] : def; }

async function main(argv) {
  const [cmd, a1] = argv;
  if (cmd === 'harvest') return harvest({ target: Number(opt(argv, 'target', 20)), max: Number(opt(argv, 'max', 60)), start: Number(opt(argv, 'start', 0)), jobs: Number(opt(argv, 'jobs', 1)), firstTurns: Number(opt(argv, 'first-turns', 3)) });
  if (cmd === 'recover') return recover(a1, opt(argv, 'strategy'), opt(argv, 'metrics-file'));
  if (cmd === 'loop') return loop({ flag: opt(argv, 'flag', 'xp_fork_strategy'), runs: Number(opt(argv, 'runs', 130)), logJson: opt(argv, 'log-json', path.join(OUT, 'xp.jsonl')), jobs: Number(opt(argv, 'jobs', 1)) });
  throw new Error('usage: fork.mjs harvest [--target 20 --max 60 --jobs 1 --first-turns 3] | recover <cp> --strategy resume|fresh [--metrics-file f] | loop [--flag F --runs N --jobs 1 --log-json f]');
}

if (import.meta.url === pathToFileURL(process.argv[1]).href) {
  main(process.argv.slice(2)).catch((e) => { console.error(`[fork] ${e.message}`); process.exit(1); });
}
