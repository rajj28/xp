#!/usr/bin/env node
// exp/drift/load.mjs - QA background load generator
// Spawns one busy CPU worker every --step-s seconds up to --max (default cpus - 2),
// then stops after --duration-s. Used to create background load for drift testing.
// --dry-run prints the plan and runs nothing.
import { execFile } from 'node:child_process';
import { cpus } from 'node:os';
import { pathToFileURL } from 'node:url';

function parseArgs(argv) {
  const o = {};
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === '--dry-run') { o.dryRun = true; continue; }
    if (a === '--step-s') { o.stepS = Number(argv[++i]); continue; }
    if (a === '--max') { o.max = Number(argv[++i]); continue; }
    if (a === '--duration-s') { o.durationS = Number(argv[++i]); continue; }
  }
  return o;
}

async function main(argv) {
  const o = parseArgs(argv);
  const dryRun = !!o.dryRun;
  const stepS = Number.isFinite(o.stepS) ? o.stepS : 1;
  const max = Number.isFinite(o.max) ? o.max : Math.max(1, cpus().length - 2);
  const durationS = Number.isFinite(o.durationS) ? o.durationS : 30;
  const durationMs = durationS * 1000;

  if (dryRun) {
    console.log(`[dry-run] would start load: +1 worker every ${stepS}s, max ${max} workers, for ${durationS}s`);
    return 0;
  }

  const stopAt = Date.now() + durationMs;
  let nextStep = Date.now();
  let added = 0;

  while (Date.now() < stopAt && added < max) {
    if (Date.now() >= nextStep) {
      const worker = `
        const end = ${stopAt};
        while (Date.now() < end) {}
      `;
      execFile(process.execPath, ['-e', worker], { stdio: 'ignore' });
      added++;
      nextStep = Date.now() + stepS * 1000;
    }
    await new Promise((r) => setTimeout(r, 200));
  }

  return 0;
}

const IS_MAIN = import.meta.url === pathToFileURL(process.argv[1]).href;
if (IS_MAIN) {
  const code = await main(process.argv.slice(2));
  process.exitCode = code;
}

export { main, parseArgs };
