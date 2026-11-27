// Compare three exact flag reads through the official Flagsmith CLI or MCP server.
// Emits first, repeat, and whole-task timing for xp metrics. Exit 0 means all three answers matched.
import { execFile } from 'node:child_process';
import { appendFileSync } from 'node:fs';
import { performance } from 'node:perf_hooks';
import { promisify } from 'node:util';
import { createAdmin } from '../../src/admin.mjs';
import { loadConfig } from '../../src/config.mjs';

const [route, flag, expected] = process.argv.slice(2);
if (!['cli', 'mcp'].includes(route) || !flag || expected === undefined) {
  throw new Error('Usage: node exp/toolchain/read.mjs <cli|mcp> <flag> <expected-value>');
}
const cfg = loadConfig();
if (!cfg.masterKey || !cfg.envKey || !cfg.projectId) throw new Error('Connect xp to a Flagsmith project first.');
const api = new URL(cfg.apiUrl);
const endpoint = new URL(process.env.XP_TOOLCHAIN_MCP_URL ?? 'http://127.0.0.1:18607/mcp');
const projectPk = Number(cfg.projectId);
const admin = createAdmin(cfg);
const environments = await admin.listEnvironments(projectPk);
const environment = environments.find(item => item.api_key === cfg.envKey);
if (!environment) throw new Error('Could not match the configured Flagsmith environment.');
const expectedState = { enabled: true, value: expected };
const child = promisify(execFile);
const cliKey = 'FLAGSMITH_API_KEY_' + api.host.toUpperCase().replace(/[^A-Z0-9]/g, '_');

async function readCli() {
  const { stdout } = await child(process.env.XP_TOOLCHAIN_CLI ?? 'flagsmith', ['flag', 'get', flag, '--json', '--no-input'], {
    timeout: 10000, windowsHide: true, env: {
      ...process.env,
      FLAGSMITH_API_URL: api.href.replace(/\/api\/v1\/$/, ''),
      FLAGSMITH_PROJECT: cfg.projectId,
      FLAGSMITH_ENVIRONMENT: cfg.envKey,
      [cliKey]: cfg.masterKey,
    },
  });
  const { feature, enabled, value } = JSON.parse(stdout);
  if (feature !== flag) throw new Error('CLI returned a different flag');
  return { enabled, value };
}

function mcpClient() {
  const headers = { Authorization: 'Api-Key ' + cfg.masterKey, Accept: 'application/json, text/event-stream',
    'Content-Type': 'application/json' };
  let seq = 0;
  async function rpc(method, params, notify = false) {
    const id = ++seq;
    const response = await fetch(endpoint, { method: 'POST', headers, signal: AbortSignal.timeout(10000),
      body: JSON.stringify({ jsonrpc: '2.0', ...(notify ? {} : { id }), method, params }) });
    if (!response.ok) throw new Error('MCP ' + method + ' returned HTTP ' + response.status);
    if (response.headers.has('mcp-session-id')) headers['Mcp-Session-Id'] = response.headers.get('mcp-session-id');
    const body = await response.text();
    if (notify) return;
    const message = response.headers.get('content-type')?.includes('text/event-stream')
      ? body.split(/\r?\n\r?\n/).map(event => event.split(/\r?\n/).filter(line => line.startsWith('data:'))
        .map(line => line.slice(5).trim()).join('\n')).filter(Boolean).map(JSON.parse).find(candidate => candidate.id === id)
      : JSON.parse(body);
    if (message?.error || !message?.result) throw new Error('MCP ' + method + ' failed');
    return message.result;
  }
  return {
    async start() {
      const init = await rpc('initialize', { protocolVersion: '2025-03-26', capabilities: {},
        clientInfo: { name: 'xp-toolchain', version: '0.1.0' } });
      headers['MCP-Protocol-Version'] = init.protocolVersion;
      await rpc('notifications/initialized', {}, true);
    },
    async read() {
      const reply = await rpc('tools/call', { name: 'list_project_features',
        arguments: { project_pk: projectPk, environment: environment.id, search: flag, page_size: 25 } });
      if (reply.isError) throw new Error('MCP flag lookup failed');
      const result = reply.structuredContent ?? JSON.parse(reply.content.find(item => item.type === 'text').text);
      const row = result.results?.find(item => item.name === flag)?.environment_feature_state;
      if (!row) throw new Error('MCP did not return the requested flag state');
      return { enabled: row.enabled, value: row.feature_state_value };
    },
    async close() {
      if (!headers['Mcp-Session-Id']) return;
      const response = await fetch(endpoint, { method: 'DELETE', headers, signal: AbortSignal.timeout(3000) });
      await response.text();
    },
  };
}

const client = route === 'mcp' ? mcpClient() : null;
try {
  const start = performance.now();
  if (client) await client.start();
  const read = client ? () => client.read() : readCli;
  const timings = [];
  let state;
  for (let i = 0; i < 3; ++i) {
    const phase = i === 0 ? start : performance.now();
    state = await read();
    if (state.enabled !== expectedState.enabled || state.value !== expectedState.value) throw new Error('Flag state did not match the expected value');
    timings.push(performance.now() - phase);
  }
  const first = timings[0];
  const repeat = (timings[1] + timings[2]) / 2;
  const total = performance.now() - start;
  const record = { route, flag, correct: 3, first_ms: first, repeat_ms: repeat, task_ms: total };
  if (process.env.XP_TOOLCHAIN_LOG) appendFileSync(process.env.XP_TOOLCHAIN_LOG, JSON.stringify(record) + '\n');
  console.log('route=' + route + ' flag=' + flag + ' enabled=true value=' + JSON.stringify(state.value) + ' verified=3/3');
  console.log('first_ms=' + first.toFixed(3) + ' repeat_ms=' + repeat.toFixed(3) + ' task_ms=' + total.toFixed(3));
} catch (error) {
  const reason = error.code?.toString() ?? error.message;
  console.error('Probe failed:', reason.replaceAll(cfg.masterKey, '[redacted]').replaceAll(cfg.envKey, '[redacted]'));
  process.exitCode = 1;
} finally {
  if (client) await client.close().catch(() => {});
}

