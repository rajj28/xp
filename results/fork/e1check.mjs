import { readFileSync } from 'node:fs';
const R = 'D:/t3-wt/results/fork/';
const rd = (f) => readFileSync(R + f, 'utf8').trim().split('\n').filter(Boolean).map((l) => JSON.parse(l));
const x1 = rd('xp.jsonl'), x2 = rd('xp2.jsonl'), rec = rd('recover.jsonl');
const key = (m) => `${m.tokens}|${m.agent_s}`;
const recBy = new Map(rec.map((r) => [key(r), r]));
const iv = (x) => { const end = Date.parse(x.ts); return [end - x.durationMs, end]; };
// loop2 windows per checkpoint: from loop2 recover records + EPERM lines (cp only, time = whole loop2 span)
const l2 = x2.map((x) => ({ x, r: x.metrics ? recBy.get(key(x.metrics)) : null }));
const l2start = Math.min(...x2.map((x) => iv(x)[0]));
const l2cps = new Set(readFileSync(R + 'loop2.txt', 'utf8').match(/cp\d+-[\w-]+?(?= )/g));
console.log('loop2 started', new Date(l2start).toISOString(), 'cps', [...l2cps].join(','));
const rows = x1.map((x) => { const r = x.metrics ? recBy.get(key(x.metrics)) : null; const [s, e] = iv(x); return { x, r, s, e }; });
const bad = rows.filter((o) => o.e > l2start && o.r && l2cps.has(o.r.cp));
const after = rows.filter((o) => o.e > l2start);
console.log('loop1 runs', rows.length, 'ended after loop2 start', after.length, 'same-cp overlap', bad.length, 'no metrics', rows.filter((o) => !o.x.metrics).length);
function welch(a, b) { const m = (v) => v.reduce((s, y) => s + y, 0) / v.length; const va = (v, mu) => v.reduce((s, y) => s + (y - mu) ** 2, 0) / (v.length - 1);
  const ma = m(a), mb = m(b), se = Math.sqrt(va(a, ma) / a.length + va(b, mb) / b.length); return { na: a.length, nb: b.length, ma: +ma.toFixed(3), mb: +mb.toFixed(3), diff: +(ma - mb).toFixed(3), lo: +(ma - mb - 1.96 * se).toFixed(3), hi: +(ma - mb + 1.96 * se).toFixed(3) }; }
for (const [name, set] of [['all loop1', rows], ['clean (drop overlaps)', rows.filter((o) => !bad.includes(o))], ['before loop2 only', rows.filter((o) => o.e <= l2start)]]) {
  const ok = set.filter((o) => o.x.metrics && Number.isFinite(o.x.metrics.fixed) && Number.isFinite(o.x.metrics.tokens));
  const g = (v, k) => ok.filter((o) => o.x.variant === v).map((o) => o.x.metrics[k]);
  console.log(name, 'fixed fresh-control', JSON.stringify(welch(g('fresh', 'fixed'), g('control', 'fixed'))), 'tokens', JSON.stringify(welch(g('fresh', 'tokens'), g('control', 'tokens'))));
}
