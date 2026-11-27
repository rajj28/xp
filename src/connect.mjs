
/**
 * Guided Flagsmith connection and CircleCI step generation for xp connect.
 * Exports connect(options) for the CLI in SPEC 4.7.
 */
import { appendFileSync, existsSync, readFileSync, writeFileSync } from 'node:fs';
import { createInterface } from 'node:readline/promises';
import { Writable } from 'node:stream';

const packageUrl = 'https://codeload.github.com/rajj28/xp/tar.gz/fbeb96353e35b63480b7aa24d2dbb4e9a2c5a187';
const shellArg = arg => /^[\w./:@=,+-]+$/.test(arg) ? arg : "'" + arg.replaceAll("'", "'\"'\"'") + "'";

function apiBase(input) {
  const url = new URL(input);
  if (!['https:', 'http:'].includes(url.protocol) || url.username || url.password || url.search || url.hash) {
    throw new Error('Enter a Flagsmith HTTP or HTTPS URL without credentials, a query, or a fragment.');
  }
  const basePath = url.pathname.replace(/\/+$/, '');
  url.pathname = basePath.endsWith('/api/v1') ? basePath + '/' : basePath + '/api/v1/';
  return url.href;
}

async function pick(items, name, selected, ask, output) {
  if (!items.length) throw new Error('No ' + name + 's are available to this key.');
  if (selected) {
    const matches = items.filter(item => item.name === selected);
    if (matches.length === 1) return matches[0];
    throw new Error(matches.length ? 'More than one ' + name + ' has that name. Select it interactively.' : 'Unknown ' + name + ': ' + selected);
  }
  if (items.length === 1) return items[0];
  output.write('Choose a ' + name + ':\n' + items.map((item, i) => '  ' + (i + 1) + '. ' + item.name).join('\n') + '\n');
  while (true) {
    const answer = (await ask('Number: ')).trim();
    const option = /^\d+$/.test(answer) && items[Number(answer) - 1];
    if (option) return option;
    output.write('Choose one of the listed numbers.\n');
  }
}

export async function connect({ flag, values, command, admin, initialize, output, input = process.stdin, env = process.env }) {
  const file = 'xp.config.json';
  if (existsSync(file)) throw new Error(file + ' already exists here. Run connect in a fresh checkout or save the existing config elsewhere.');
  let mute = false;
  const stream = new Writable({ write(chunk, encoding, done) {
    if (!mute) output.write(chunk, encoding);
    done();
  }});
  const rl = input.isTTY ? createInterface({ input, output: stream, terminal: true }) : null;
  const ask = async (label, secret = false) => {
    if (!rl) throw new Error('Run connect in a terminal, or pass --url, --project, --environment and XP_MASTER_KEY.');
    if (!secret) return rl.question(label);
    output.write(label);
    mute = true;
    try { return await rl.question(''); }
    finally { mute = false; output.write('\n'); }
  };

  try {
    const url = apiBase((values.url || await ask('Flagsmith URL: ')).trim());
    const masterKey = (env.XP_MASTER_KEY || await ask('Admin API key (hidden): ', true)).trim();
    if (!masterKey) throw new Error('An admin API key is required to create the experiment.');
    const client = admin.createAdmin({ apiUrl: url, masterKey });
    const project = await pick(await client.listProjects(), 'project', values.project, ask, output);
    const environment = await pick(await client.listEnvironments(project.id), 'environment', values.environment, ask, output);
    if (!environment.api_key) throw new Error('The selected environment does not expose an SDK key to this admin key.');
    const cfg = { apiUrl: url, envKey: environment.api_key, masterKey, projectId: String(project.id), timeoutMs: 5000 };
    const ignore = existsSync('.gitignore') ? readFileSync('.gitignore', 'utf8') : '';
    if (!ignore.split(/\r?\n/).includes('xp.config.json')) appendFileSync('.gitignore', '\nxp.config.json\n');
    writeFileSync(file, JSON.stringify(cfg, null, 2) + '\n', { mode: 0o600, flag: 'wx' });
    output.write('Connected to ' + project.name + ' / ' + environment.name + '. Saved ' + file + '.\n');
    const code = await initialize(cfg);
    if (code !== 0) return code;
    const run = ['npm', 'exec', '--yes', '--package=' + packageUrl, '--', 'xp', 'run', flag, '--verbose', '--', ...command]
      .map(shellArg).join(' ');
    output.write('\nIn CircleCI, set XP_ENV_KEY from envKey in ' + file + '. Add this to the existing job steps:\n\n' +
      '      - run:\n          name: ' + JSON.stringify('xp: ' + flag) +
      '\n          environment:\n            XP_API_URL: ' + JSON.stringify(url) +
      '\n            XP_TIMEOUT_MS: "5000"\n          command: ' + JSON.stringify(run) + '\n');
    return 0;
  } finally { rl?.close(); }
}

