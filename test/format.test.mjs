import { test } from 'node:test';
import assert from 'node:assert/strict';
import { renderResults } from '../src/format.mjs';

const definitions = [
  { metric: 10, metric_name: 'duration_ms', expected_direction: 'decrease' },
  { metric: 11, metric_name: 'success', expected_direction: 'increase' },
  { metric: 12, metric_name: 'fixed', direction: 'up' },
  { metric: 13, metric_name: 'tokens', direction: 'down' },
  { metric: 14, metric_name: 'agent_s', direction: 'down' },
];

// The reported duration lift and two chances are reproduced with simulated arm data.
function experimentResults(durationChance = 0.0097, successChance = 0.742) {
  return {
    results: {
      payload: {
        metrics: [
          {
            metric_id: 11,
            variants: { control: { n: 60, sum: 40 }, fresh: { n: 60, sum: 50 } },
            inference: { fresh: { chance_to_win: successChance } },
          },
          {
            metric_id: 10,
            variants: { control: { n: 100, sum: 10000 }, fresh: { n: 100, sum: 14360 } },
            inference: { fresh: { chance_to_win: durationChance } },
          },
          { metric_id: 14 },
          { metric_id: 12 },
          { metric_id: 13 },
        ],
      },
    },
  };
}

function assertDecision({ table, recommendation }, winner, significant, expectedRecommendation) {
  assert.ok(table.includes(`  winner: ${winner}\n  significant: ${significant}\n`), table);
  assert.ok(table.includes(`  recommendation: ${expectedRecommendation}\n`), table);
  assert.equal(recommendation, expectedRecommendation);
}

test('reports a significant control win from duration in the five-metric regression', () => {
  const rendered = renderResults(experimentResults(), { experimentMetrics: definitions });

  assertDecision(rendered, 'control', 'yes', 'keep control');
  assert.match(rendered.table, /^fresh\s+100\s+143\.60\s+43\.60%\s+-\s+0\.97%$/m);
  assert.match(rendered.table, /^fresh\s+60\s+0\.83\s+25\.00%\s+-\s+74\.20%$/m);
});

test('prints a table per metric in definition order with its direction', () => {
  const { table } = renderResults(experimentResults(), { experimentMetrics: definitions });

  assert.deepEqual(table.match(/^.+ \((?:lower|higher) is better\)(?: \[primary\])?(?=\nVariant\s+n\s+mean\s+lift\s+CI \(95%\)\s+chance_to_win\n)/gm), [
    'duration_ms (lower is better) [primary]',
    'success (higher is better)',
    'fixed (higher is better)',
    'tokens (lower is better)',
    'agent_s (lower is better)',
  ]);
  assert.ok(table.indexOf('Statistics:') > table.indexOf('agent_s (lower is better)'));
});

test('ships the strongest variant when its primary chance is above 0.95', () => {
  const response = experimentResults(0.97);
  const duration = response.results.payload.metrics[1];
  duration.variants.other = { n: 100, sum: 14600 };
  duration.inference.other = { chance_to_win: 0.96 };

  assertDecision(renderResults(response, { experimentMetrics: definitions }), 'fresh', 'yes', 'ship fresh');
});

test('ignores a non-primary chance above 0.95 and treats exact thresholds as inconclusive', () => {
  for (const chance of [0.05, 0.95]) {
    const rendered = renderResults(experimentResults(chance, 0.97), { experimentMetrics: definitions });
    assertDecision(rendered, '-', 'no', 'keep control');
  }
});

test('requires evidence against every variant to call a control win', () => {
  const response = experimentResults();
  const duration = response.results.payload.metrics[1];
  duration.variants.other = { n: 100, sum: 14360 };
  duration.inference.other = null;
  assertDecision(renderResults(response, { experimentMetrics: definitions }), '-', 'no', 'keep control');

  duration.inference.other = { chance_to_win: 0.03 };
  assertDecision(renderResults(response, { experimentMetrics: definitions }), 'control', 'yes', 'keep control');
});

test('keeps the SRM shipping veto and the minimum sample size warning', () => {
  const response = experimentResults(0.97);
  response.results.payload.srm_p_value = 0.001;
  response.results.payload.metrics[0].variants.fresh.n = 49;
  const rendered = renderResults(response, { experimentMetrics: definitions });

  assertDecision(rendered, 'fresh', 'yes', 'keep control');
  assert.match(rendered.table, /p-value: 0\.001000/);
  assert.match(rendered.table, /SRM detected \(p < 0\.01\); minimum n=49 < 50/);
});
