#!/usr/bin/env node
// exp/drift/analyze.mjs - Analyze hyperfine and/or xp.jsonl drift results
// All analysis is computed only from raw data files. Computes Welch 95% CI for
// difference of means (B vs A / variant vs control) and Spearman correlation
// between run order and duration (drift). Outputs a markdown table.
// --dry-run prints the plan and runs nothing.
import { readFileSync, existsSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const SCRIPT_DIR = dirname(fileURLToPath(import.meta.url));

// ---------- Statistics primitives ----------

// Sample mean
function mean(xs) {
  if (xs.length === 0) return 0;
  let s = 0;
  for (const x of xs) s += x;
  return s / xs.length;
}

// Sample variance (unbiased, denominator n-1)
function variance(xs) {
  const n = xs.length;
  if (n < 2) return 0;
  const m = mean(xs);
  let s = 0;
  for (const x of xs) s += (x - m) ** 2;
  return s / (n - 1);
}

// Lanczos approximation of the natural log gamma function (for Node < 22)
// which lacks Math.lgamma.
const LANCZOS_G = 7;
const LANCZOS_P = [
  0.99999999999980993,
  676.5203681218851,
  -1259.1392167224028,
  771.32342877765313,
  -176.61502916214059,
  12.507343278686905,
  -0.13857109526572012,
  9.9843695780195716e-6,
  1.5056327351493116e-7,
];
function lgamma(z) {
  // Reflection for z < 0.5: log Γ(z) = log π - log sin(πz) - log Γ(1-z)
  if (z < 0.5) {
    return Math.log(Math.PI) - Math.log(Math.abs(Math.sin(Math.PI * z))) - lgamma(1 - z);
  }
  const zz = z - 1;
  let x = LANCZOS_P[0];
  for (let i = 1; i < LANCZOS_P.length; i++) x += LANCZOS_P[i] / (zz + i);
  const t = zz + LANCZOS_G + 0.5;
  return 0.5 * Math.log(2 * Math.PI) + (zz + 0.5) * Math.log(t) - t + Math.log(x);
}

// Regularized incomplete beta I_x(a, b) via continued fraction (Numerical Recipes betacf)
function betacf(a, b, x) {
  const MAXIT = 200;
  const EPS = 3e-14;
  const FPMIN = 1e-300;
  let qab = a + b;
  let qap = a + 1;
  let qam = a - 1;
  let c = 1;
  let d = 1 - qab * x / qap;
  if (Math.abs(d) < FPMIN) d = FPMIN;
  d = 1 / d;
  let h = d;
  for (let m = 1; m <= MAXIT; m++) {
    const m2 = 2 * m;
    let aa = m * (b - m) * x / ((qam + m2) * (a + m2));
    d = 1 + aa * d;
    if (Math.abs(d) < FPMIN) d = FPMIN;
    c = 1 + aa / c;
    if (Math.abs(c) < FPMIN) c = FPMIN;
    d = 1 / d;
    h *= d * c;
    aa = -(a + m) * (qab + m) * x / ((qap + m2) * (a + m2));
    d = 1 + aa * d;
    if (Math.abs(d) < FPMIN) d = FPMIN;
    c = 1 + aa / c;
    if (Math.abs(c) < FPMIN) c = FPMIN;
    d = 1 / d;
    const delta = d * c;
    h *= delta;
    if (Math.abs(delta - 1) < EPS) break;
  }
  return h;
}

// Regularized incomplete beta I_x(a, b)
function betai(a, b, x) {
  if (x <= 0) return 0;
  if (x >= 1) return 1;
  const bt = Math.exp(
    lgamma(a + b) - lgamma(a) - lgamma(b) + a * Math.log(x) + b * Math.log(1 - x)
  );
  if (x < (a + 1) / (a + b + 2)) {
    return bt * betacf(a, b, x) / a;
  }
  return 1 - bt * betacf(b, a, 1 - x) / b;
}

// Student t CDF
function tCDF(t, df) {
  if (df === Infinity) {
    // normal approximation
    return 0.5 * (1 + erfcApprox(t / Math.sqrt(2)));
  }
  const x = df / (df + t * t);
  if (t > 0) return 1 - 0.5 * betai(0.5 * df, 0.5, x);
  return 0.5 * betai(0.5 * df, 0.5, x);
}

// erf proper (A&S 7.1.26)
function erfcApprox(x) {
  const sign = x < 0 ? -1 : 1;
  x = Math.abs(x);
  const a = 0.147;
  const t = 1 / (1 + a * x);
  const inner = t * Math.exp(-x * x - 0.147 * x * x + (Math.log(t) / a));
  // A&S: erf(x) = 1 - (((((a5 t + a4) t + a3) t + a2) t + a1) t) * exp(-x*x)
  const p = 0.3275911;
  const a1 = 0.254829592;
  const a2 = -0.284496736;
  const a3 = 1.421413741;
  const a4 = -1.453152027;
  const a5 = 1.061405429;
  const tt = 1 / (1 + p * x);
  const cx = 1 - (((((a5 * tt + a4) * tt + a3) * tt + a2) * tt + a1) * tt) * Math.exp(-x * x);
  return sign * cx;
}

function normalQuantile(p) {
  // Acklam's approximation for the inverse standard normal CDF
  if (p <= 0) return -Infinity;
  if (p >= 1) return Infinity;
  const a = [
    -3.969683028665376e01, 2.209460984245205e02, -2.759285104469687e02,
    1.383577518672690e03, -3.066479806614716e03, 2.506628277459239e03,
  ];
  const b = [
    -5.447609879822406e01, 1.615858368580409e02, -1.556989798598866e02,
    6.680131188771972e02, -1.328068155288572e03,
  ];
  const c = [
    -7.784894002430293e-03, -3.223964580411365e-01, -2.400758277161838e00,
    -2.549732539343734e00, 4.374664141464968e00, 2.938163982698783e00,
  ];
  const d = [
    7.784695709041462e-03, 3.224671290700398e-01, 2.445134137142996e00,
    3.754408661907416e00,
  ];
  const pLow = 0.02425;
  const pHigh = 1 - pLow;
  let q, r, val;
  if (p < pLow) {
    q = Math.sqrt(-2 * Math.log(p));
    val = (((((c[0] * q + c[1]) * q + c[2]) * q + c[3]) * q + c[4]) * q + c[5]) /
      (((((d[0] * q + d[1]) * q + d[2]) * q + d[3]) * q + 1));
  } else if (p <= pHigh) {
    q = p - 0.5;
    r = q * q;
    val = (((((a[0] * r + a[1]) * r + a[2]) * r + a[3]) * r + a[4]) * r + a[5]) * q /
      (((((b[0] * r + b[1]) * r + b[2]) * r + b[3]) * r + b[4]) * r + 1);
  } else {
    q = Math.sqrt(-2 * Math.log(1 - p));
    val = -(((((c[0] * q + c[1]) * q + c[2]) * q + c[3]) * q + c[4]) * q + c[5]) /
      (((((d[0] * q + d[1]) * q + d[2]) * q + d[3]) * q + 1));
  }
  return val;
}

// Student t quantile (two-sided critical value for probability p in each tail)
// Uses bisection on tCDF.
function tQuantile(pTail, df) {
  let lo = 0;
  let hi = 1;
  while (tCDF(hi, df) < 1 - pTail) hi *= 2;
  for (let i = 0; i < 100; i++) {
    const mid = (lo + hi) / 2;
    if (tCDF(mid, df) < 1 - pTail) lo = mid; else hi = mid;
  }
  return (lo + hi) / 2;
}

// Welch 95% CI for difference of means (meanB - meanA)
export function welchMeanDiff(groupA, groupB) {
  const nA = groupA.length;
  const nB = groupB.length;
  const mA = mean(groupA);
  const mB = mean(groupB);
  const vA = variance(groupA);
  const vB = variance(groupB);
  const diff = mB - mA;
  const se = Math.sqrt(vA / nA + vB / nB);
  let df;
  if (se === 0) {
    df = Infinity;
  } else {
    const s1 = vA / nA;
    const s2 = vB / nB;
    df = (s1 + s2) ** 2 / (s1 ** 2 / (nA - 1) + s2 ** 2 / (nB - 1));
    if (!Number.isFinite(df) || df < 1) df = nA + nB - 2;
  }
  const t = tQuantile(0.025, df);
  const ciLow = diff - t * se;
  const ciHigh = diff + t * se;
  return { diff, ciLow, ciHigh, se, df, meanA: mA, meanB: mB, nA, nB, t };
}

// Spearman rank correlation between x and y
export function spearmanRank(xs, ys) {
  const n = xs.length;
  if (n !== ys.length || n < 2) return 0;
  // rank with average ties
  function rank(vals) {
    const order = vals.map((v, i) => ({ v, i })).sort((a, b) => a.v - b.v);
    const ranks = new Array(n);
    for (let i = 0; i < n; ) {
      let j = i;
      while (j < n && order[j].v === order[i].v) j++;
      const avg = (i + j - 1) / 2;
      for (let k = i; k < j; k++) ranks[order[k].i] = avg;
      i = j;
    }
    return ranks;
  }
  const rx = rank(xs);
  const ry = rank(ys);
  const mx = mean(rx);
  const my = mean(ry);
  let num = 0;
  let dx = 0;
  let dy = 0;
  for (let i = 0; i < n; i++) {
    const a = rx[i] - mx;
    const b = ry[i] - my;
    num += a * b;
    dx += a * a;
    dy += b * b;
  }
  const den = Math.sqrt(dx * dy);
  return den === 0 ? 0 : num / den;
}

// ---------- Parsers ----------

// Parse hyperfine export JSON -> { name: string, times: number[] }[]
export function readHyperfine(path) {
  if (!existsSync(path)) return [];
  const raw = JSON.parse(readFileSync(path, 'utf8'));
  const results = raw.results || raw;
  return results.map((r) => ({ name: r.command ?? r.name, times: Array.isArray(r.times) ? r.times
    : (r.measurements ?? []).map((m) => m?.time_wall_clock?.value).filter(Number.isFinite) })); // hyperfine >= 2 exports measurements[]
}

// Parse xp jsonl -> array of run records
export function readXpJsonl(path) {
  if (!existsSync(path)) return [];
  const lines = readFileSync(path, 'utf8').split('\n');
  const out = [];
  for (const line of lines) {
    const trimmed = line.trim();
    if (!trimmed) continue;
    try { out.push(JSON.parse(trimmed)); } catch { /* skip malformed */ }
  }
  return out;
}

// ---------- Analysis ----------

export function analyze({ hfPath, xpPath }) {
  const hfGroups = readHyperfine(hfPath);
  const xpRuns = readXpJsonl(xpPath) // xp logs durationMs; fail-open rows carry no assignment
    .filter((r) => !r.failOpen && r.inExperiment !== false)
    .map((r) => ({ ...r, duration_ms: r.duration_ms ?? r.durationMs }));

  // Welch on hyperfine A vs B
  let welch = null;
  const byName = {};
  for (const g of hfGroups) byName[g.name] = g.times;
  if (byName.A && byName.B) {
    welch = welchMeanDiff(byName.A, byName.B);
  }

  // Welch on xp variant vs control
  let xpWelch = null;
  const control = xpRuns.filter((r) => r.variant === 'control').map((r) => r.duration_ms);
  const variants = {};
  for (const r of xpRuns) {
    if (r.variant && r.variant !== 'control') {
      if (!variants[r.variant]) variants[r.variant] = [];
      variants[r.variant].push(r.duration_ms);
    }
  }
  if (control.length >= 2) {
    for (const [key, times] of Object.entries(variants)) {
      if (times.length >= 2) {
        xpWelch = welchMeanDiff(control, times);
        xpWelch.variant = key;
        break;
      }
    }
  }

  // Spearman drift: run order vs duration (from xp runs in file order)
  let drift = null;
  if (xpRuns.length >= 2) {
    const orders = xpRuns.map((_, i) => i);
    const durations = xpRuns.map((r) => r.duration_ms);
    drift = spearmanRank(orders, durations);
  }

  // Spearman drift for hyperfine groups (run order vs time within each group)
  let hfDrift = null;
  if (hfGroups.length >= 2) {
    const byName = {};
    for (const g of hfGroups) byName[g.name] = g.times;
    const drifts = {};
    for (const [name, times] of Object.entries(byName)) {
      if (times.length >= 2) {
        const orders = times.map((_, i) => i);
        drifts[name] = spearmanRank(orders, times);
      }
    }
    hfDrift = drifts;
  }

  return { hfGroups, xpRuns, welch, xpWelch, drift, hfDrift };
}

export function toMarkdown(analysis) {
  const lines = [];
  lines.push('| source | n | mean (ms) | diff (ms) | 95% CI low | 95% CI high |');
  lines.push('|--------|---|-----------|-----------|------------|-------------|');
  if (analysis.welch) {
    const w = analysis.welch;
    // hyperfine times are in seconds; the table labels milliseconds, so convert.
    const ms = (v) => (v * 1000).toFixed(2);
    lines.push(`| hyperfine A vs B | ${w.nA + w.nB} | A=${ms(w.meanA)} B=${ms(w.meanB)} | ${ms(w.diff)} | ${ms(w.ciLow)} | ${ms(w.ciHigh)} |`);
  }
  if (analysis.xpWelch) {
    const w = analysis.xpWelch;
    lines.push(`| xp ${w.variant} vs control | ${w.nA + w.nB} | control=${w.meanA.toFixed(2)} ${w.variant}=${w.meanB.toFixed(2)} | ${w.diff.toFixed(2)} | ${w.ciLow.toFixed(2)} | ${w.ciHigh.toFixed(2)} |`);
  }
  lines.push('');
  lines.push('| metric | value |');
  lines.push('|--------|-------|');
  lines.push(`| xp runs analyzed | ${analysis.xpRuns.length} |`);
  lines.push(`| drift (Spearman order vs duration) | ${analysis.drift !== null ? analysis.drift.toFixed(3) : '-'} |`);
  if (analysis.hfDrift) {
    for (const [name, d] of Object.entries(analysis.hfDrift)) {
      lines.push(`| drift (hyperfine ${name}) | ${d !== null ? d.toFixed(3) : '-'} |`);
    }
  }
  return lines.join('\n');
}

function parseArgs(argv) {
  const o = {};
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === '--dry-run') { o.dryRun = true; continue; }
    if (a === '--hf') { o.hfPath = argv[++i]; continue; }
    if (a === '--xp') { o.xpPath = argv[++i]; continue; }
    if (a === '--out') { o.outPath = argv[++i]; continue; }
  }
  return o;
}

async function main(argv) {
  const o = parseArgs(argv);
  const hfPath = o.hfPath || resolve(SCRIPT_DIR, 'out', 'hf.json');
  const xpPath = o.xpPath || resolve(SCRIPT_DIR, 'out', 'xp.jsonl');
  if (o.dryRun) {
    console.log('[dry-run] would analyze: hf=' + hfPath + ' xp=' + xpPath);
    if (o.outPath) console.log('[dry-run] would write: ' + o.outPath);
    console.log('[dry-run] touched nothing.');
    return 0;
  }
  const analysis = analyze({ hfPath, xpPath });
  const md = toMarkdown(analysis);
  console.log(md);
  if (o.outPath) {
    import('node:fs').then(({ writeFileSync }) => {
      writeFileSync(o.outPath, md, 'utf8');
    });
  }
  return 0;
}

const IS_MAIN = import.meta.url === pathToFileURL(process.argv[1]).href;
if (IS_MAIN) {
  const code = await main(process.argv.slice(2));
  process.exitCode = code;
}
