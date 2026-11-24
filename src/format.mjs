/**
 * src/format.mjs - Results formatter
 * @module format
 */

/**
 * Format experiment results for CLI output
 * @param {Object} results - Raw results from Flagsmith
 * @returns {string}
 */
export function formatResults(results) {
  if (!results || !results.results || !results.results.payload || !results.results.payload.metrics) {
    return 'No results data available.\n';
  }

  const { metrics, exposures_timeseries } = results.results.payload;
  const experimentMetrics = results.results.metrics || []; // For metric names

  // Build variant data
  const variants = new Map(); // variantKey -> { n, metrics: Map<metricId, {sum, sum_squares, n}> }
  const controlKey = 'control';

  for (const metric of metrics) {
    const metricId = metric.metric_id;
    const metricName = findMetricName(experimentMetrics, metricId);

    const variantsData = metric.variants || {};
    for (const [variantKey, data] of Object.entries(variantsData)) {
      if (!variants.has(variantKey)) {
        variants.set(variantKey, { n: data.n, metrics: new Map() });
      }
      const v = variants.get(variantKey);
      v.metrics.set(metricId, { sum: data.sum, sum_squares: data.sum_squares, n: data.n, name: metricName });
    }
  }

  // Ensure control exists
  if (!variants.has(controlKey)) {
    return 'No control variant found in results.\n';
  }

  const control = variants.get(controlKey);
  const variantKeys = Array.from(variants.keys()).filter(k => k !== controlKey);

  // Select a single metric for the comparison table (prefer mean aggregation)
  let tableMetricId = null;
  for (const metric of metrics) {
    const expMetric = experimentMetrics.find(m => m.metric === metric.metric_id || m.id === metric.metric_id);
    if (expMetric?.aggregation === 'mean') {
      tableMetricId = metric.metric_id;
      break;
    }
  }
  if (!tableMetricId && metrics.length > 0) {
    tableMetricId = metrics[0].metric_id;
  }

  let output = '';
  output += formatHeader(metrics, experimentMetrics);
  output += '\n';

  // One row per variant (including control)
  for (const [variantKey, v] of variants) {
    output += formatVariantRow(variantKey, v, control, metrics, experimentMetrics, tableMetricId);
    output += '\n';
  }

  // Statistics line
  output += formatStatistics(metrics, experimentMetrics, exposures_timeseries);

  return output;
}

function findMetricName(experimentMetrics, metricId) {
  for (const m of experimentMetrics) {
    if (m.metric === metricId || m.id === metricId) {
      return m.metric_name || m.name || `metric_${metricId}`;
    }
  }
  return `metric_${metricId}`;
}

function formatHeader(metrics, experimentMetrics) {
  const lines = [];
  lines.push('Variant        n      mean     lift      CI (95%)       chance_to_win');
  lines.push('───────────────────────────────────────────────────────────────────────────');
  return lines.join('\n');
}

function formatVariantRow(variantKey, v, control, metrics, experimentMetrics, tableMetricId) {
  const parts = [];
  // Variant name (truncate if too long)
  const name = variantKey.padEnd(14).slice(0, 14);
  parts.push(name);

  // n
  parts.push(String(v.n).padStart(6));

  if (tableMetricId) {
    const data = v.metrics.get(tableMetricId);
    const controlData = control.metrics.get(tableMetricId);
    
    if (data && data.n > 0) {
      const mean = data.sum / data.n;
      parts.push(mean.toFixed(2).padStart(8));

      // Lift vs control
      let liftStr = '-'.padStart(8);
      let ciStr = '-'.padStart(18);
      let chanceStr = '-'.padStart(14);

      if (controlData && controlData.n > 0) {
        const controlMean = controlData.sum / controlData.n;
        if (controlMean !== 0) {
          const lift = (mean - controlMean) / controlMean;
          liftStr = (lift * 100).toFixed(2).padStart(7) + '%';
        }

        // Find inference for this metric/variant
        for (const metric of metrics) {
          if (metric.metric_id === tableMetricId && metric.inference && metric.inference[variantKey]) {
            const inf = metric.inference[variantKey];
            if (inf) {
              const ciLow = (inf.ci_low * 100).toFixed(2);
              const ciHigh = (inf.ci_high * 100).toFixed(2);
              ciStr = `[${ciLow}%, ${ciHigh}%]`.padStart(18);
              chanceStr = (inf.chance_to_win * 100).toFixed(2).padStart(13) + '%';
            }
            break;
          }
        }
      }

      parts.push(liftStr);
      parts.push(ciStr);
      parts.push(chanceStr);
    } else {
      parts.push('-'.padStart(8));
      parts.push('-'.padStart(8));
      parts.push('-'.padStart(18));
      parts.push('-'.padStart(14));
    }
  } else {
    parts.push('-'.padStart(8));
    parts.push('-'.padStart(8));
    parts.push('-'.padStart(18));
    parts.push('-'.padStart(14));
  }

  return parts.join('  ');
}

function formatStatistics(metrics, experimentMetrics, exposuresTimeseries) {
  let output = '\nStatistics:\n';
  
  // Find winner and significance
  let winner = '-';
  let significant = 'unknown';
  let pValue = '-';
  let recommendation = '-';
  let sampleSizeWarning = '';

  // Check SRM
  let totalExposures = 0;
  let srmPValue = null;
  for (const metric of metrics) {
    if (metric.srm_p_value !== null && metric.srm_p_value !== undefined) {
      srmPValue = metric.srm_p_value;
      break;
    }
  }

  // For each variant, check if any metric has significant inference
  let hasSignificant = false;
  let bestVariant = null;
  let bestChance = 0.5; // Require positive evidence (> 0.5)

  for (const metric of metrics) {
    if (metric.inference) {
      for (const [variantKey, inf] of Object.entries(metric.inference)) {
        if (inf && inf.chance_to_win !== undefined) {
          if (inf.chance_to_win > bestChance) {
            bestChance = inf.chance_to_win;
            bestVariant = variantKey;
          }
          // Consider significant if chance_to_win > 0.95 or < 0.05
          if (inf.chance_to_win > 0.95 || inf.chance_to_win < 0.05) {
            hasSignificant = true;
          }
        }
      }
    }
  }

  if (bestVariant) winner = bestVariant;
  if (hasSignificant) significant = 'yes'; else significant = 'no';
  
  if (srmPValue !== null) {
    pValue = srmPValue.toFixed(6);
    if (srmPValue < 0.01) {
      sampleSizeWarning = ' ⚠ SRM detected (p < 0.01)';
    }
  }

  // Sample size check
  let minN = Infinity;
  for (const metric of metrics) {
    for (const [variantKey, data] of Object.entries(metric.variants || {})) {
      if (data.n < minN) minN = data.n;
    }
  }
  if (minN < 50) {
    sampleSizeWarning += (sampleSizeWarning ? '; ' : ' ⚠ ') + `minimum n=${minN} < 50 (below inference floor)`;
  }

  output += `  winner: ${winner}\n`;
  output += `  significant: ${significant}\n`;
  output += `  p-value: ${pValue}\n`;
  // Recommend shipping only on strong positive evidence for the winner itself, and never
  // while a sample ratio mismatch makes the split suspect.
  const winnerSignificant = bestVariant !== null && bestChance > 0.95;
  const srmOk = srmPValue === null || srmPValue >= 0.01;
  output += `  recommendation: ${winner !== 'control' && winnerSignificant && srmOk ? 'ship ' + winner : 'keep control'}\n`;
  if (sampleSizeWarning) {
    output += `  ${sampleSizeWarning.trim()}\n`;
  }

  return output;
}

/**
 * Format results as JSON
 * @param {Object} results
 * @returns {string}
 */
export function formatResultsJson(results) {
  return JSON.stringify(results, null, 2);
}