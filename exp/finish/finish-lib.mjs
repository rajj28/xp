// finish-lib.mjs - helper commands for finish.sh (orchestrator only; not part of the repo).
// Prints compact summary lines and records each check's pass/fail in results/verdict.json.
import { spawnSync } from 'node:child_process';
import { existsSync, readFileSync, readdirSync, writeFileSync } from 'node:fs';
import path from 'node:path';

const [cmd, ...a] = process.argv.slice(2);
const VERDICT = 'D:/t3-wt/results/verdict.json';
const readJsonl = (f) => (existsSync(f) ? readFileSync(f, 'utf8').split(/\r?\n/) : [])
  .flatMap((l) => { try { return l.trim() ? [JSON.parse(l)] : []; } catch { return []; } });
const record = (k, v) => {
  const j = existsSync(VERDICT) ? JSON.parse(readFileSync(VERDICT, 'utf8')) : {};
  j[k] = v;
  writeFileSync(VERDICT, JSON.stringify(j, null, 2));
};
const sorted = (x) => [...x].sort((p, q) => p - q);
const median = (x) => { const s = sorted(x), n = s.length; return n ? (n % 2 ? s[(n - 1) / 2] : (s[n / 2 - 1] + s[n / 2]) / 2) : NaN; };
const mean = (x) => x.reduce((s, v) => s + v, 0) / x.length;
const vari = (x) => { const m = mean(x); return x.reduce((s, v) => s + (v - m) ** 2, 0) / (x.length - 1); };
const metricOf = (r, name) => {
  const m = r.metrics;
  const v = !m ? undefined : Array.isArray(m) ? m.find((x) => x.name === name)?.value : m[name];
  return v == null || v === '' || !Number.isFinite(Number(v)) ? null : Number(v);
};
// Welch 95% CI for mean(B) - mean(A); t quantile from the Cornish-Fisher expansion.
async function metricNames() {  // metric id -> name from Flagsmith (GET only; needs adm's master key)
  const { XP_API_URL: base, XP_ENV_KEY: ek, XP_MASTER_KEY: mk } = process.env, out = {};
  let url = base && ek && mk ? `${base.replace(/\/?$/, '/')}environments/${ek}/experiment-metrics/` : null;
  while (url) {
    const r = await fetch(url, { headers: { Authorization: `Api-Key ${mk}` } });
    if (!r.ok) { console.error(`metric names: HTTP ${r.status}`); break; }
    const j = await r.json();
    for (const m of j.results ?? j) out[m.id] = m.name;
    url = j.next ?? null;
  }
  return out;
}
function welch(A, B) {
  const sA = vari(A) / A.length, sB = vari(B) / B.length, se = Math.sqrt(sA + sB);
  const df = (sA + sB) ** 2 / (sA ** 2 / (A.length - 1) + sB ** 2 / (B.length - 1));
  const z = 1.959964, t = z + (z ** 3 + z) / (4 * df) + (5 * z ** 5 + 16 * z ** 3 + 3 * z) / (96 * df ** 2);
  const d = mean(B) - mean(A), r1 = (x) => +x.toFixed(1);
  return { nA: A.length, nB: B.length, meanA: r1(mean(A)), meanB: r1(mean(B)), diff: r1(d), lo: r1(d - t * se), hi: r1(d + t * se), df: r1(df) };
}
const fmtW = (w) => `n=${w.nA}/${w.nB}, means ${w.meanA}/${w.meanB} ms, diff ${w.diff} ms, 95% CI [${w.lo}, ${w.hi}]`;

if (cmd === 'init') {
  const [kind, flag, tree] = a;
  let control, variants, metrics, hypothesis;
  if (kind === 'k1') {
    // xp init always adds duration_ms and success. The arms differ only in an env var the benchmark ignores.
    control = { env: { XP_AA_ARM: 'a' } }; variants = [['b', { env: { XP_AA_ARM: 'b' } }]]; metrics = [];
    hypothesis = 'A/A test: both arms run the same command (only an unused env var differs), so any difference is drift or noise.';
  } else if (kind === 'build') {
    const j = JSON.parse(readFileSync(path.join(tree, 'exp/build/flag-values.json'), 'utf8'));
    control = j.control; metrics = [];
    variants = Object.entries(j.variants ?? j).filter(([k, v]) => k !== 'control' && v && typeof v === 'object');
    hypothesis = 'A vitest knob changes the test-suite wall time of unjs/ohash.';
  } else if (kind === 'k2') {
    const r = spawnSync(process.execPath, [path.join(tree, 'exp/agent/make-flag-values.mjs')], { encoding: 'utf8' });
    const j = JSON.parse(r.stdout);
    control = j.control; variants = Object.entries(j).filter(([k, v]) => k !== 'control' && v && typeof v === 'object');
    metrics = ['task_success:mean:up'];
    hypothesis = 'Project conventions in AGENTS.md raise the task success rate of a coding agent.';
  } else { console.error('init: kind must be k1, build or k2'); process.exit(2); }
  const args = [path.join(tree, 'bin/xp.mjs'), 'init', flag, '--control', JSON.stringify(control),
    ...variants.flatMap(([k, v]) => ['--variant', `${k}=${JSON.stringify(v)}`]),
    ...metrics.flatMap((m) => ['--metric', m]), '--hypothesis', hypothesis, '--start'];
  process.exit(spawnSync(process.execPath, args, { stdio: 'inherit' }).status ?? 1);
} else if (cmd === 'overhead') {
  const [file, label] = a;
  const p = JSON.parse(readFileSync(file, 'utf8'));
  const g = (x) => (typeof x === 'number' ? x : x.duration);
  const d = sorted(p.map((r) => g(r.xp) - g(r.base))), n = d.length, med = median(d);
  const out = { n, median: +med.toFixed(1), p90: +d[Math.floor(0.9 * n)].toFixed(1), min: +d[0].toFixed(1), max: +d[n - 1].toFixed(1), over1s: d.filter((x) => x > 1000).length, pass: n >= 30 && med <= 300 };
  record(label, out);
  console.log(`OVERHEAD ${label}: ${JSON.stringify(out)}`);
} else if (cmd === 'k1') {
  const hf = JSON.parse(readFileSync(a[0], 'utf8')).results;
  const secs = (x) => x.times ?? x.measurements.map((m) => m.time_wall_clock.value); // hyperfine >= 2 schema
  const hw = welch(secs(hf[0]).map((s) => s * 1000), secs(hf[1]).map((s) => s * 1000));
  const all = readJsonl(a[1]), rows = all.filter((r) => r.inExperiment && !r.failOpen && Number.isFinite(r.durationMs));
  const g = {};
  for (const r of rows) (g[r.variant] ??= []).push(r.durationMs);
  const other = Object.keys(g).find((k) => k !== 'control');
  const xw = g.control?.length > 1 && g[other]?.length > 1 ? welch(g.control, g[other]) : null;
  const hfExcl = hw.lo > 0 || hw.hi < 0, xpIncl = !!xw && xw.lo <= 0 && xw.hi >= 0;
  record('k1', { hyperfine: hw, xp: xw, xpRows: rows.length, xpRowsDropped: all.length - rows.length, pass: hfExcl && xpIncl });
  console.log(`K1 hyperfine ${hf[1].name ?? hf[1].command} - ${hf[0].name ?? hf[0].command}: ${fmtW(hw)} -> CI ${hfExcl ? 'excludes' : 'includes'} 0`);
  console.log(`K1 xp ${other} - control: ${xw ? fmtW(xw) : 'an arm has <2 runs'} -> CI ${xpIncl ? 'includes' : 'excludes'} 0 (${all.length - rows.length} fail-open/not-in-experiment rows dropped)`);
  console.log(`K1 ${hfExcl && xpIncl ? 'PASS' : 'FAIL'}`);
} else if (cmd === 'arms') {
  const [file, metric] = a;
  const g = {};
  for (const r of readJsonl(file)) {
    const s = (g[r.inExperiment ? r.variant : 'not-in-experiment'] ??= { n: 0, exit0: 0, dur: [], m: [] });
    s.n++;
    if (r.exitCode === 0) s.exit0++;
    if (Number.isFinite(r.durationMs)) s.dur.push(r.durationMs);
    const v = metric ? metricOf(r, metric) : null;
    if (v !== null) s.m.push(v);
  }
  for (const [k, s] of Object.entries(g)) {
    console.log(`ARMS ${path.basename(file)} ${k}: n=${s.n} exit0=${s.exit0} median=${median(s.dur).toFixed(0)}ms mean=${mean(s.dur).toFixed(0)}ms`
      + (metric ? ` ${metric}=${s.m.length ? mean(s.m).toFixed(3) : 'none'} (n=${s.m.length})` : ''));
  }
} else if (cmd === 'inference') {
  const [file, metricName, label] = a;
  const j = JSON.parse(readFileSync(file, 'utf8'));
  const names = await metricNames();  // the results payload carries metric ids only
  for (const m of j?.results?.metrics ?? []) names[m.metric ?? m.id] ??= m.metric_name ?? m.name;
  const ms = (j?.results?.payload?.metrics ?? []).map((m) => ({
    name: String(names[m.metric_id] ?? `metric_${m.metric_id}`),
    n: Object.fromEntries(Object.entries(m.variants ?? {}).map(([k, v]) => [k, v?.n ?? 0])),
    inference: m.inference ?? null, srm: m.srm_p_value ?? null,
  }));
  if (!ms.length) console.log(`RESULTS ${label} shape: ${JSON.stringify(j).slice(0, 300)}`);
  for (const m of ms) console.log(`RESULTS ${label} ${m.name}: n=${JSON.stringify(m.n)} srm_p=${m.srm} inference=${m.inference ? JSON.stringify(m.inference).slice(0, 240) : 'null'}`);
  const t = ms.find((m) => m.name.includes(metricName));
  const minN = t && Object.keys(t.n).length ? Math.min(...Object.values(t.n)) : 0;
  const nonNull = !!t?.inference && Object.values(t.inference).some((v) => v && Number.isFinite(v.chance_to_win));
  const pass = minN >= 50 && nonNull;
  record(label, { metric: metricName, minN, nonNull, pass });
  console.log(`${label.toUpperCase()} ${metricName}: min n per arm ${minN}, inference ${nonNull ? 'non-null' : 'null'} -> ${pass ? 'PASS' : 'FAIL'}`);
  process.exitCode = nonNull ? 0 : 2;  // not process.exit(): see winner
} else if (cmd === 'canary') {
  const n = Number(a[1]), rows = readJsonl(a[0]).slice(-n), dir = 'D:/t3-exp/agent-runs';
  const ts = (d) => Number((d.match(/^run-\d+-(\d+)-/) || [])[1] || 0);
  const ws = (existsSync(dir) ? readdirSync(dir) : []).filter((d) => ts(d)).sort((p, q) => ts(p) - ts(q)).slice(-n);
  let checked = 0, bad = 0;
  rows.forEach((r, i) => {
    const f = ws[i] ? path.join(dir, ws[i], 'AGENTS.md') : null;
    const s = f && existsSync(f) ? readFileSync(f, 'utf8') : '';
    const seen = !s ? 'none' : s.includes('## Project conventions') ? 'conventions' : 'control';
    if (!r.failOpen) { checked++; if (seen !== r.variant) bad++; }
    console.log(`CANARY run ${i + 1}: xp variant=${r.variant} failOpen=${r.failOpen} workspace=${ws[i] ?? 'missing'} AGENTS.md=${seen}`);
  });
  const ok = rows.length === n && ws.length >= n && checked >= 2 && bad === 0;
  console.log(`CANARY ${ok ? 'PASS' : 'FAIL'}`);
  process.exit(ok ? 0 : 1);
} else if (cmd === 'winner') {
  const g = {};
  for (const r of readJsonl(a[0])) {
    if (!r.inExperiment || r.failOpen) continue;
    const v = metricOf(r, a[1]);
    if (v !== null) (g[r.variant] ??= []).push(v);
  }
  let means = Object.entries(g).map(([k, v]) => [k, mean(v)]);
  if (!means.length && a[2] && existsSync(a[2])) {  // fall back to Flagsmith's per-arm sums
    const j = JSON.parse(readFileSync(a[2], 'utf8')), names = await metricNames();
    for (const m of j?.results?.metrics ?? []) names[m.metric ?? m.id] ??= m.metric_name ?? m.name;
    const m = (j?.results?.payload?.metrics ?? []).find((x) => String(names[x.metric_id] ?? '').includes(a[1]));
    means = Object.entries(m?.variants ?? {}).filter(([, v]) => v?.n > 0).map(([k, v]) => [k, v.sum / v.n]);
  }
  console.error(`winner means: ${JSON.stringify(means)}`);
  if (!means.length) { console.error('winner: no task_success data in the log or results.json'); process.exitCode = 1; }  // not process.exit() after fetch: Node on Windows can abort (libuv UV_HANDLE_CLOSING)
  else process.stdout.write(means.sort((p, q) => q[1] - p[1] || (p[0] === 'control') - (q[0] === 'control'))[0][0]);
} else if (cmd === 'k3') {
  const [expect, winOut, dockOut, winLog, dockLog, git] = a;
  const check = (out, log) => {
    const labels = out.trim().split(/\s+/).filter(Boolean), rows = readJsonl(log);
    let reached = 0, ok = 0;
    labels.forEach((l, i) => { if (rows[i] && !rows[i].failOpen) { reached++; if (l === expect) ok++; } });
    return { labels, runs: labels.length, reached, ok };
  };
  const w = check(winOut, winLog), d = check(dockOut, dockLog);
  const pass = w.reached > 0 && d.reached > 0 && w.ok === w.reached && d.ok === d.reached && git === 'clean';
  record('k3', { expect, windows: w, docker: d, git, pass });
  console.log(`K3 expect=${expect} windows=[${w.labels}] (${w.ok}/${w.reached} that reached Flagsmith) docker=[${d.labels}] (${d.ok}/${d.reached}) git status ${git} -> ${pass ? 'PASS' : 'FAIL'}`);
} else if (cmd === 'smoke') {  // a real agent ran: some run took >= 20 s or solved its task
  const rows = readJsonl(a[0]);
  rows.forEach((r, i) => console.log(`SMOKE run ${i + 1}: variant=${r.variant} exit=${r.exitCode} ${Math.round(r.durationMs / 1000)}s task_success=${metricOf(r, 'task_success')}`));
  const ok = rows.some((r) => r.durationMs >= 20000 || metricOf(r, 'task_success') === 1);
  console.log(`SMOKE ${ok ? 'PASS' : 'FAIL'}`);
  process.exit(ok ? 0 : 1);
} else if (cmd === 'verdict') {
  const j = existsSync(VERDICT) ? JSON.parse(readFileSync(VERDICT, 'utf8')) : {};
  const oh = ['overhead_underload', 'overhead_quiet'].filter((k) => j[k]);
  const ohPass = oh.length > 0 && oh.every((k) => j[k].pass);
  const k1 = !!j.k1?.pass, k2 = !!j.k2?.pass, k3 = !!j.k3?.pass;
  const pf = (x) => (x ? 'PASS' : 'FAIL');
  console.log(`VERDICT inputs: overhead ${pf(ohPass)} (${oh.map((k) => `${k} median ${j[k].median} ms`).join(', ')}), K1 ${pf(k1)}, K2 ${pf(k2)}, K3 ${pf(k3)}`);
  console.log(!(ohPass && k2 && k3) ? 'VERDICT: KILL' : k1 ? 'VERDICT: KEEP' : 'VERDICT: KEEP only if the README has >= 3 command-backed rows (K1 failed)');
} else {
  console.error(`unknown command: ${cmd}`);
  process.exit(2);
}
