#!/usr/bin/env node
// exp/drift/bench.mjs - Fixed CPU workload for drift testing
// A deterministic sha256 loop used as a benchmark target. Prints `work_ms=<n>`.
// --dry-run prints the plan and runs nothing.
import { createHash } from 'node:crypto';
import { pathToFileURL } from 'node:url';

const ITERATIONS = 250000; // ~300-600 ms on typical CI hardware

function runBench() {
  const start = performance.now();
  let h = '';
  for (let i = 0; i < ITERATIONS; i++) {
    h = createHash('sha256').update(String(i)).digest('hex');
  }
  const ms = Math.round((performance.now() - start) * 10) / 10;
  console.log(`work_ms=${ms}`);
  return ms;
}

function parseArgs(argv) {
  const o = {};
  for (let i = 0; i < argv.length; i++) {
    if (argv[i] === '--dry-run') o.dryRun = true;
  }
  return o;
}

async function main(argv) {
  const o = parseArgs(argv);
  if (o.dryRun) {
    console.log('[dry-run] would run: node bench.mjs (fixed sha256 CPU workload, ~300-600 ms)');
    return 0;
  }
  runBench();
  return 0;
}

const IS_MAIN = import.meta.url === pathToFileURL(process.argv[1]).href;
if (IS_MAIN) {
  const code = await main(process.argv.slice(2));
  process.exitCode = code;
}

export { main, runBench, ITERATIONS, parseArgs };
