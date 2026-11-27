/**
 * Formats results for the CLI. Exports formatResults, formatResultsJson and renderResults.
 * SPEC 4.7 and 4.8.
 */

import { plain } from './style.mjs';

// Column widths shared by the header and the rows, so they always line up.
const COLUMNS = [['Variant', 14, 'end'], ['n', 6], ['mean', 10], ['lift', 8], ['CI (95%)', 18], ['chance_to_win', 14]];
const cells = values => values.map((v, i) => (COLUMNS[i][2] === 'end' ? v.padEnd(COLUMNS[i][1]).slice(0, COLUMNS[i][1]) : v.padStart(COLUMNS[i][1])));
const tableHeader = [cells(COLUMNS.map(([name]) => name)).join('  '), '─'.repeat(COLUMNS.reduce((n, [, w]) => n + w + 2, -2))];

export function formatResults(results, options) {
  return renderResults(results, options).table;
}

export function renderResults(results, {
  primary = 'duration_ms',
  experimentMetrics = results?.results?.metrics ?? [],
  style = plain,
} = {}) {
  const payload = results?.results?.payload;
  if (!Array.isArray(payload?.metrics)) {
    return { table: 'No results data available.\n', recommendation: null };
  }

  const { metrics, srm_p_value: payloadSrmPValue } = payload;
  const arms = [...new Set(metrics.flatMap(metric => Object.keys(metric.variants ?? {})))];
  if (!arms.includes('control')) {
    return { table: 'No control variant found in results.\n', recommendation: null };
  }

  const resultsById = new Map(metrics.map(metric => [metric.metric_id, metric]));
  const definitions = new Map(experimentMetrics.map(definition => [definition.metric ?? definition.id, definition]));
  const primaryId = [...definitions].find(([, definition]) =>
    (definition.metric_name ?? definition.name) === primary,
  )?.[0];
  for (const id of resultsById.keys()) {
    if (!definitions.has(id)) definitions.set(id, {});
  }

  const tables = [];
  for (const [id, definition] of definitions) {
    const name = definition.metric_name ?? definition.name ?? `metric_${id}`;
    const marker = primaryId !== undefined && id === primaryId ? ' [primary]' : '';
    const metric = resultsById.get(id);
    const controlMean = metricMean(metric?.variants?.control);
    const direction = formatDirection(definition);
    const rows = arms.map(key => formatVariantRow(key, metric, controlMean, style, direction));
    tables.push([style.bold(style.cyan(`${name} (${direction})${marker}`)), ...tableHeader.map(style.dim), ...rows].join('\n'));
  }

  const primaryMetric = resultsById.get(primaryId);
  const variants = arms.filter(key => key !== 'control');
  const statistics = formatStatistics(primaryMetric, variants, metrics, payloadSrmPValue, style);
  const primaryDefinition = definitions.get(primaryId) ?? {};
  const verdict = verdictFor(statistics, primaryMetric, variants,
    primaryDefinition.metric_name ?? primaryDefinition.name ?? primary);
  return { table: [...tables, statistics.text].join('\n\n'), recommendation: statistics.recommendation, verdict };
}

/** The headline of a result: the recommendation plus the primary metric's numbers for the arm it is about. */
function verdictFor({ recommendation, winner }, primaryMetric, variants, metric) {
  const controlMean = metricMean(primaryMetric?.variants?.control);
  let arm = winner && winner !== 'control' ? winner : null;
  if (!arm) {
    let best = -1;
    for (const key of variants) {
      const chance = primaryMetric?.inference?.[key]?.chance_to_win;
      if (Number.isFinite(chance) && chance > best) { best = chance; arm = key; }
    }
  }
  const mean = metricMean(primaryMetric?.variants?.[arm]);
  const { ci_low: ciLow, ci_high: ciHigh, chance_to_win: chance } = primaryMetric?.inference?.[arm] ?? {};
  return {
    recommendation, winner, metric, arm,
    lift: mean !== null && controlMean ? (mean - controlMean) / controlMean : null,
    ciLow: Number.isFinite(ciLow) ? ciLow : null,
    ciHigh: Number.isFinite(ciHigh) ? ciHigh : null,
    chance: Number.isFinite(chance) ? chance : null,
  };
}

const pct = (x, sign = true) => `${sign && x > 0 ? '+' : ''}${(x * 100).toFixed(2)}%`;

function verdictNumbers({ metric, arm, lift, ciLow, ciHigh, chance }) {
  if (!arm || lift === null) return '';
  return `${metric}: ${arm} ${pct(lift)}${ciLow !== null ? ` (95% CI ${pct(ciLow)} to ${pct(ciHigh)})` : ''}`
    + `${chance !== null ? `, chance to win ${pct(chance, false)}` : ''}`;
}

/** One line for the end of a run, e.g. " SHIP level_1  Flagsmith verdict  duration_ms: level_1 -9.78% (...)". */
export function formatVerdict(verdict, style = plain) {
  if (!verdict) return '';
  const numbers = verdictNumbers(verdict);
  if (verdict.recommendation?.startsWith('ship ')) {
    return `${style.badge(`SHIP ${verdict.recommendation.slice(5)}`, 'green')}  ${style.green('Flagsmith verdict')}${numbers ? `
${numbers}` : ''}`;
  }
  if (verdict.winner === 'control') {
    return `${style.badge('KEEP control', 'yellow')}  ${style.yellow('Flagsmith verdict: the variant lost')}${numbers ? `
${numbers}` : ''}`;
  }
  return `${style.badge('NO VERDICT YET', 'grey')}  ${style.dim('no significant difference')}${numbers ? `
${numbers}` : ''}`;
}

/** Results as GitHub-flavoured Markdown, for job summaries and pull request comments. */
export function renderMarkdown(results, { flag = 'experiment', primary = 'duration_ms', experimentMetrics = results?.results?.metrics ?? [] } = {}) {
  const payload = results?.results?.payload;
  const { verdict } = renderResults(results, { primary, experimentMetrics });
  if (!verdict || !Array.isArray(payload?.metrics)) return `### xp · \`${flag}\`\n\nNo results data available.\n`;
  const head = verdict.recommendation?.startsWith('ship ')
    ? `ship \`${verdict.recommendation.slice(5)}\``
    : verdict.winner === 'control' ? 'keep `control` (the variant lost)' : 'no verdict yet';
  const definitions = new Map(experimentMetrics.map(d => [d.metric ?? d.id, d]));
  const lines = [`### xp · \`${flag}\`: ${head}`, '', verdictNumbers(verdict), '',
    '| metric | variant | n | mean | lift | 95% CI | chance to win |', '|---|---|---:|---:|---:|---:|---:|'];
  for (const metric of payload.metrics) {
    const d = definitions.get(metric.metric_id) ?? {};
    const name = d.metric_name ?? d.name ?? `metric_${metric.metric_id}`;
    const controlMean = metricMean(metric.variants?.control);
    for (const [key, data] of Object.entries(metric.variants ?? {})) {
      const mean = metricMean(data);
      const inf = metric.inference?.[key] ?? {};
      const lift = key === 'control' || mean === null || !controlMean ? '' : pct((mean - controlMean) / controlMean);
      const ci = Number.isFinite(inf.ci_low) ? `${pct(inf.ci_low)} to ${pct(inf.ci_high)}` : '';
      const chance = Number.isFinite(inf.chance_to_win) ? pct(inf.chance_to_win, false) : '';
      lines.push(`| ${name} | ${key} | ${data?.n ?? ''} | ${mean?.toFixed(2) ?? ''} | ${lift} | ${ci} | ${chance} |`);
    }
  }
  lines.push('', '_Statistics by Flagsmith Experimentation, read back by xp._', '');
  return lines.join('\n');
}

function formatDirection({ expected_direction, direction }) {
  switch (expected_direction ?? direction) {
    case 'decrease':
    case 'not_increase':
    case 'down':
      return 'lower is better';
    case 'increase':
    case 'not_decrease':
    case 'up':
      return 'higher is better';
    default:
      return '-';
  }
}

function metricMean(data) {
  return data?.n > 0 && Number.isFinite(data.sum) ? data.sum / data.n : null;
}

function formatVariantRow(key, metric, controlMean, style = plain, direction = '-') {
  const data = metric?.variants?.[key];
  const mean = metricMean(data);
  const lift = mean !== null && controlMean !== null && controlMean !== 0
    ? `${((mean - controlMean) / controlMean * 100).toFixed(2)}%`
    : '-';
  const { ci_low: ciLow, ci_high: ciHigh, chance_to_win: chance } = metric?.inference?.[key] ?? {};
  const ci = Number.isFinite(ciLow) && Number.isFinite(ciHigh)
    ? `[${(ciLow * 100).toFixed(2)}%, ${(ciHigh * 100).toFixed(2)}%]`
    : '-';
  const chanceText = Number.isFinite(chance) ? `${(chance * 100).toFixed(2)}%` : '-';

  // Colour a lift only when its 95% interval excludes zero: green in the good direction, red in the bad one.
  let paint = text => text;
  if (Number.isFinite(ciLow) && Number.isFinite(ciHigh) && (ciLow > 0 || ciHigh < 0) && direction !== '-') {
    paint = (ciHigh < 0) === (direction === 'lower is better') ? style.green : style.red;
  }
  const [k, n, m, l, c, w] = cells([key, String(data?.n ?? '-'), mean?.toFixed(2) ?? '-', lift, ci, chanceText]);
  return [style.bold(k), n, m, paint(l), c, w].join('  ');
}

function formatStatistics(primaryMetric, variants, metrics, payloadSrmPValue, style = plain) {
  let output = 'Statistics:\n';
  let winner = null;
  let bestChance = 0.95;
  let controlWins = variants.length > 0;
  for (const key of variants) {
    const chance = primaryMetric?.inference?.[key]?.chance_to_win;
    controlWins &&= Number.isFinite(chance) && chance < 0.05;
    if (Number.isFinite(chance) && chance > bestChance) {
      winner = key;
      bestChance = chance;
    }
  }
  if (controlWins) winner = 'control';

  let pValue = '-';
  let sampleSizeWarning = '';
  const srmPValue = payloadSrmPValue ?? metrics.find(metric => metric.srm_p_value != null)?.srm_p_value ?? null;
  if (srmPValue !== null) {
    pValue = srmPValue.toFixed(6);
    if (srmPValue < 0.01) {
      sampleSizeWarning = ' ⚠ SRM detected (p < 0.01)';
    }
  }

  // Sample size check
  let minN = Infinity;
  for (const metric of metrics) {
    for (const data of Object.values(metric.variants ?? {})) {
      if (data?.n < minN) minN = data.n;
    }
  }
  if (minN < 50) {
    sampleSizeWarning += (sampleSizeWarning ? '; ' : ' ⚠ ') + `minimum n=${minN} < 50 (below inference floor)`;
  }

  output += `  winner: ${winner ?? '-'}\n`;
  output += `  significant: ${winner === null ? 'no' : 'yes'}\n`;
  output += `  p-value: ${pValue}\n`;
  const srmOk = srmPValue === null || srmPValue >= 0.01;
  const recommendation = winner !== null && winner !== 'control' && srmOk ? `ship ${winner}` : 'keep control';
  output += `  recommendation: ${(recommendation === 'keep control' ? style.yellow : style.green)(style.bold(recommendation))}\n`;
  if (sampleSizeWarning) {
    output += `  ${sampleSizeWarning.trim()}\n`;
  }

  return { text: output, recommendation, winner };
}

/**
 * Format results as JSON
 * @param {Object} results
 * @returns {string}
 */
export function formatResultsJson(results) {
  return JSON.stringify(results, null, 2);
}
