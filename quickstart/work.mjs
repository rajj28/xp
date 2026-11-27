// quickstart/work.mjs - the demo's workload: gzip ~3.6 MB of generated text at the level given in argv[2].
// Prints the compressed byte count and time spent in gzip, excluding corpus construction.
import { gzipSync } from 'node:zlib';
import { performance } from 'node:perf_hooks';

const level = Number(process.argv[2] ?? 6);
let seed = 42; // fixed seed: every run compresses the same text, so only the level differs between arms
const rnd = () => (seed = (Math.imul(seed, 1103515245) + 12345) >>> 0) >>> 16;
const vocab = Array.from({ length: 5000 }, () => Array.from({ length: 3 + (rnd() % 7) }, () => String.fromCharCode(97 + (rnd() % 26))).join(''));
const parts = [];
for (let i = 0; i < 600000; i++) parts.push(vocab[rnd() % vocab.length]);
const input = Buffer.from(parts.join(' '));
const start = performance.now();
const out = gzipSync(input, { level });
const micros = Math.round((performance.now() - start) * 1000);
console.log(`level=${level} bytes=${out.length} compression_us=${micros}`);
