#!/usr/bin/env node
// exp/fleet/run-docker.mjs - Run `xp run` inside a throwaway docker container
// Runs the same xp run inside `docker run --rm node:22` with this repo and the
// build repo mounted, and mounts the host out directory so results persist.
// Sets XP_API_URL=http://host.docker.internal:<port>/api/v1/ and passes XP_ENV_KEY
// through from the parent env (never printed). Appends to out/fleet.jsonl and must
// NOT touch any existing container. --dry-run prints the plan and runs nothing.
import { spawn } from 'node:child_process';
import { mkdirSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const SCRIPT_DIR = dirname(fileURLToPath(import.meta.url));
const REPO_ROOT = resolve(SCRIPT_DIR, '..', '..');
const XP_CLI = resolve(REPO_ROOT, 'bin/xp.mjs');
const BUILD_REPO_DIR = process.env.XP_EXP_DIR
  ? resolve(process.env.XP_EXP_DIR, 'build-repo')
  : resolve('D:\\t3-exp', 'build-repo');
const OUT_DIR = resolve(SCRIPT_DIR, 'out');
const FLEET_JSONL = resolve(OUT_DIR, 'fleet.jsonl');
const IMAGE = 'node:22';
const CONTAINER_NAME = `xp-fleet-${Date.now()}`; // unique, never touches existing containers
const DEFAULT_FLAG = 'xp_fleet';

function parseArgs(argv) {
  const o = {};
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === '--dry-run') { o.dryRun = true; continue; }
    if (a === '--flag') { o.flag = argv[++i]; continue; }
    if (a === '--port') { o.port = argv[++i]; continue; }
    if (a === '--image') { o.image = argv[++i]; continue; }
  }
  return o;
}

async function main(argv) {
  const o = parseArgs(argv);
  const dryRun = !!o.dryRun;
  const flag = o.flag || DEFAULT_FLAG;
  const port = o.port || '8000';
  const image = o.image || IMAGE;

  if (!dryRun) {
    mkdirSync(OUT_DIR, { recursive: true });
  }

  const apiUrl = `http://host.docker.internal:${port}/api/v1/`;
  const envKeyRaw = process.env.XP_ENV_KEY;
  const envKeyMasked = envKeyRaw ? envKeyRaw.slice(0, 4) + '…' : '(none)';

  console.log(`Fleet run (dry-run=${dryRun}): image=${image} flag=${flag} apiUrl=${apiUrl} XP_ENV_KEY=${envKeyMasked}`);

  if (dryRun) {
    console.log('[dry-run] would run:');
    console.log(`    docker run --rm --name ${CONTAINER_NAME}`);
    console.log(`    -v "${REPO_ROOT}":/repo -v "${BUILD_REPO_DIR}":/build-repo`);
    console.log(`    -e XP_API_URL=${apiUrl} -e XP_ENV_KEY=<masked>`);
    console.log(`    ${image} node /repo/bin/xp.mjs run ${flag} --unit run --log-json /out/fleet.jsonl -- node -e 0`);
    console.log(`[dry-run] would append to: ${FLEET_JSONL}`);
    console.log('[dry-run] touched nothing; no existing container touched.');
    return 0;
  }

  const dockerArgs = [
    'run', '--rm', '--name', CONTAINER_NAME,
    '-v', `${REPO_ROOT}:/repo`,
    '-v', `${BUILD_REPO_DIR}:/build-repo`,
    '-v', `${OUT_DIR}:/out`,
    '-e', `XP_API_URL=${apiUrl}`,
    '-e', 'XP_ENV_KEY',
    image,
    'node', '/repo/bin/xp.mjs', 'run', flag, '--unit', 'run', '--log-json', '/out/fleet.jsonl', '--', 'node', '-e', '0',
  ];

  return new Promise((resolve) => {
    const p = spawn('docker', dockerArgs, { stdio: 'inherit' });
    p.on('error', () => resolve(127));
    p.on('close', (code) => resolve(code === null ? 1 : code));
  });
}

const IS_MAIN = import.meta.url === pathToFileURL(process.argv[1]).href;
if (IS_MAIN) {
  const code = await main(process.argv.slice(2));
  process.exitCode = code;
}

export { main, parseArgs, IMAGE, CONTAINER_NAME, FLEET_JSONL };
