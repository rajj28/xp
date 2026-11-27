
/* Run the real CLI-vs-MCP recipe against the Flagsmith environment xp is connected to. */
import { execFileSync } from 'node:child_process';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const [fixture = 'xp_toolchain_fixture', expected = 'build-cache-v2'] = process.argv.slice(2);
const cli = fileURLToPath(new URL('../../bin/xp.mjs', import.meta.url));
const read = fileURLToPath(new URL('./read.mjs', import.meta.url));
const flag = 'xp_tool_route_' + Date.now().toString(36);
const output = resolve('out', flag);
mkdirSync(output, { recursive: true });
const save = (file, content) => writeFileSync(resolve(output, file), content);
const call = (args, env, stdio = 'pipe') =>
  execFileSync(process.execPath, [cli, ...args], { env, stdio, encoding: 'utf8' });
const workload = ['node', read, '{{route|cli}}', fixture, expected];
const args = ['ab', flag, '--vars', 'route=cli,mcp', '--runs', '132', '--jobs', '1',
  '--metric', 'first_ms=first_ms=([0-9.]+)', '--metric', 'repeat_ms=repeat_ms=([0-9.]+)',
  '--metric', 'task_ms=task_ms=([0-9.]+)', '--primary', 'task_ms', '--guardrail', 'success:min=1', '--ship', '--', ...workload];
save('plan.json', JSON.stringify({ fixture, expected, flag, args }, null, 2) + '\n');
const env = { ...process.env, XP_TOOLCHAIN_LOG: resolve(output, 'samples.jsonl') };
call(args, env, 'inherit');
const markdown = call(['results', flag, '--primary', 'task_ms', '--markdown'], process.env);
const response = call(['results', flag, '--json'], process.env);
save('flagsmith.md', markdown);
save('flagsmith.json', response);
const followup = resolve(output, 'followup.jsonl');
call(['run', flag, '--repeat', '6', '--log-json', followup, '--', ...workload], process.env, 'inherit');
const rows = readFileSync(followup, 'utf8').trim().split(/\r?\n/).map(JSON.parse);
if (rows.length !== 6 || rows.some(row => row.failOpen || row.exitCode !== 0)) throw new Error('Follow-up validation failed');
if (rows.every(row => row.variant === 'route_mcp' && !row.inExperiment)) {
  console.log('Verified 6/6 follow-up tasks used the shipped MCP route.');
} else {
  console.log('Follow-up used the current Flagsmith assignment. See the experiment results for the rollout decision.');
}
console.log('Evidence: ' + output);

