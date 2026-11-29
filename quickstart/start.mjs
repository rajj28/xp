/* One-command demo against an isolated local Flagsmith stack. */
import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:net';
import { join } from 'node:path';
import { parseArgs } from 'node:util';
import { fileURLToPath } from 'node:url';

const root = fileURLToPath(new URL('../', import.meta.url));
const state = join(root, '.xp-quickstart');
const portFile = join(state, 'port');
const project = 'xp-judge-' + createHash('sha256').update(root).digest('hex').slice(0, 12);
const compose = ['compose', '-p', project, '-f', join(root, 'quickstart', 'docker-compose.yml')];
const env = Object.fromEntries(Object.entries(process.env).filter(([key]) => !key.startsWith('XP_')));
const { values } = parseArgs({ options: { stop: { type: 'boolean' }, help: { type: 'boolean' } } });

function run(executable, args, cwd = root, silent = false) {
  const result = spawnSync(executable, args, { cwd, env, stdio: silent ? 'ignore' : 'inherit' });
  if (result.error) throw result.error;
  if (result.status !== 0) throw new Error(executable + ' ' + args[0] + ' exited with ' + (result.status ?? result.signal));
}

async function availablePort() {
  const server = createServer();
  await new Promise((resolve, reject) => {
    server.once('error', reject);
    server.listen(0, '127.0.0.1', resolve);
  });
  const { port } = server.address();
  await new Promise(resolve => server.close(resolve));
  return port;
}

async function main() {
  if (values.help) {
    console.log('Usage: node quickstart/start.mjs [--stop]');
    console.log('Run a real self-hosted Flagsmith demo, or stop this checkout’s local stack.');
    return;
  }
  if (values.stop && !existsSync(portFile)) {
    console.log('No quickstart stack has been started for this checkout.');
    return;
  }
  try {
    run('docker', ['compose', 'version'], root, true);
    run('docker', ['info', '--format', '{{.ServerVersion}}'], root, true);
  } catch {
    throw new Error('Start Docker Desktop (or Docker Engine with the Compose plugin), then run this command again.');
  }
  mkdirSync(state, { recursive: true });
  if (!existsSync(portFile)) {
    const port = await availablePort();
    try { writeFileSync(portFile, String(port), { flag: 'wx' }); }
    catch (error) { if (error.code !== 'EEXIST') throw error; }
  }
  env.XP_QS_PORT = readFileSync(portFile, 'utf8').trim();
  if (values.stop) {
    run('docker', [...compose, 'stop']);
    return;
  }

  if (!existsSync(join(root, 'node_modules', '@flagsmith', 'flagsmith', 'package.json'))) {
    console.log('\n[1/3] Install xp dependencies');
    const install = ['install', '--package-lock=false', '--no-audit', '--no-fund'];
    if (process.platform === 'win32') run('cmd.exe', ['/d', '/c', 'npm', ...install]);
    else run('npm', install);
  }
  const dashboard = 'http://127.0.0.1:' + env.XP_QS_PORT;
  console.log('\n[2/3] Start self-hosted Flagsmith at ' + dashboard);
  run('docker', [...compose, 'up', '-d']);
  run(process.execPath, [join(root, 'quickstart', 'setup.mjs'), '--url', dashboard], state);

  const flag = 'xp_quickstart_' + Date.now().toString(36);
  const cli = join(root, 'bin', 'xp.mjs');
  const workload = ['node', join(root, 'quickstart', 'work.mjs'), '{{level|6}}'];
  console.log('\n[3/3] Compare gzip levels 6 and 1 with an output-size guardrail');
  run(process.execPath, [cli, 'ab', flag, '--vars', 'level=6,1', '--runs', '120', '--jobs', '1',
    '--metric', 'compression_us=compression_us=([0-9]+)', '--primary', 'compression_us',
    '--metric', 'bytes=bytes=([0-9]+)', '--guardrail', 'success:min=1',
    '--guardrail', 'bytes:max=2050000', '--ship', '--', ...workload], state);

  const log = join(state, flag + '.jsonl');
  run(process.execPath, [cli, 'run', flag, '--repeat', '6', '--log-json', log, '--', ...workload], state);
  const rows = readFileSync(log, 'utf8').trim().split(/\r?\n/).map(JSON.parse);
  if (rows.length !== 6 || rows.some(row => row.failOpen || row.exitCode !== 0)) {
    throw new Error('A follow-up call failed. Inspect the output above and rerun after Flagsmith is ready.');
  }
  if (rows.every(row => row.variant === 'level_1' && !row.inExperiment)) {
    console.log('\nVerified: all six follow-up runs received level_1 after rollout.');
  } else {
    console.log('\nVerified six follow-up calls. The rollout decision is in the Flagsmith result above.');
  }
  console.log('Dashboard: ' + dashboard + ' (login in .xp-quickstart/.xp-admin.json)');
  console.log('Experiment: ' + flag + ' | Stop: node quickstart/start.mjs --stop');
}

main().catch(error => {
  console.error('[quickstart] ' + error.message);
  process.exitCode = 1;
});

