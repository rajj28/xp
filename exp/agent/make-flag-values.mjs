// Print flag-ready AGENTS.md variant documents for the agent experiment.
import { readFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import path from 'node:path';
import { AGENT_DIR } from './support.mjs';

export async function buildFlagValues(agentDir = AGENT_DIR) {
  const variantsDir = path.join(agentDir, 'variants');
  const control = await readFile(path.join(variantsDir, 'control.AGENTS.md'), 'utf8');
  const conventions = await readFile(path.join(variantsDir, 'conventions.AGENTS.md'), 'utf8');
  return {
    control: { files: { 'AGENTS.md': control } },
    conventions: { files: { 'AGENTS.md': conventions } },
  };
}

export function formatFlagValues(values) {
  return JSON.stringify(values, null, 2);
}

async function main() {
  const values = await buildFlagValues();
  process.stdout.write(`${formatFlagValues(values)}\n`);
}

if (process.argv[1] && path.resolve(process.argv[1]) === path.resolve(fileURLToPath(import.meta.url))) {
  await main();
}
