
/* One real, read-only agent task routed by the shipped xp flag. */
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const [route, flag = 'xp_toolchain_fixture', expected = 'build-cache-v2'] = process.argv.slice(2);
if (!['cli', 'mcp'].includes(route)) throw new Error('Usage: node exp/toolchain/agent.mjs <cli|mcp> [fixture] [expected]');
const model = process.env.XP_TOOLCHAIN_MODEL || 'qwen3.5:9b';
const endpoint = new URL(process.env.XP_TOOLCHAIN_OLLAMA || 'http://127.0.0.1:11434/api/chat');
const name = 'read_flagsmith_flag';
const tools = [{ type: 'function', function: { name, description: 'Read the configured state of a flag in Development.',
  parameters: { type: 'object', properties: { flag: { type: 'string', enum: [flag] } },
    required: ['flag'], additionalProperties: false } } }];
const messages = [
  { role: 'system', content: 'Read the flag using the tool before answering. Answer with JSON containing enabled and value.' },
  { role: 'user', content: 'What is the configured state of ' + flag + ' in Development?' },
];
async function chat(extra) {
  const response = await fetch(endpoint, {
    method: 'POST', headers: { 'Content-Type': 'application/json' }, signal: AbortSignal.timeout(110000),
    body: JSON.stringify({ model, messages, stream: false, think: false, keep_alive: '5m',
      options: { temperature: 0, num_ctx: 4096, num_predict: 140 }, ...extra }),
  });
  if (!response.ok) throw new Error('Ollama returned HTTP ' + response.status);
  return response.json();
}
console.log('Serving agent tool via Flagsmith policy:', route);
console.log(model + ': ' + messages[1].content);
const request = await chat({ tools });
const calls = request.message?.tool_calls ?? [];
if (calls.length !== 1 || calls[0].function.name !== name || calls[0].function.arguments.flag !== flag) {
  throw new Error('The model did not issue the expected read-only tool call');
}
console.log('Model requested:', name + '(' + flag + ')');
const read = fileURLToPath(new URL('./read.mjs', import.meta.url));
const stdout = execFileSync(process.execPath, [read, route, flag, expected], { encoding: 'utf8', timeout: 22000 });
const value = /^route=.* value=(.+) verified=3\/3$/m.exec(stdout)?.[1];
if (!value) throw new Error('No verified result from the selected tool');
const state = { enabled: true, value: JSON.parse(value) };
console.log('Official tool returned:', JSON.stringify(state));
messages.push(request.message, { role: 'tool', tool_name: name, content: JSON.stringify(state) });
const answer = await chat({ format: { type: 'object', properties: {
  enabled: { type: 'boolean' }, value: { type: 'string' },
}, required: ['enabled', 'value'], additionalProperties: false } });
const actual = JSON.parse(answer.message.content);
if (actual.enabled !== state.enabled || actual.value !== state.value) throw new Error('Agent answer failed verification');
console.log('Agent answer verified:', JSON.stringify(actual));

