import { test } from 'node:test';
import assert from 'node:assert/strict';
import { styler, bar } from '../src/style.mjs';
import { renderResults, formatVerdict, renderMarkdown } from '../src/format.mjs';

const tty = { isTTY: true };

test('colour is on for a terminal and off for pipes, NO_COLOR and TERM=dumb', () => {
  assert.equal(styler(tty, {}).on, true);
  assert.equal(styler({}, {}).on, false);
  assert.equal(styler(tty, { NO_COLOR: '' }).on, false);
  assert.equal(styler(tty, { TERM: 'dumb' }).on, false);
  assert.equal(styler({}, { FORCE_COLOR: '1' }).on, true);
  assert.equal(styler(tty, { FORCE_COLOR: '0' }).on, false);
  assert.equal(styler({}, {}).green('x'), 'x');
  assert.equal(styler(tty, {}).green('x'), '\x1b[32mx\x1b[39m');
});

test('the progress bar fills in proportion', () => {
  assert.equal(bar(0, 10, 4), '▕░░░░▏');
  assert.equal(bar(5, 10, 4), '▕██░░▏');
  assert.equal(bar(10, 10, 4), '▕████▏');
});

const definitions = [{ metric: 10, metric_name: 'duration_ms', expected_direction: 'decrease' }];
function results(variantSum, inference) {
  return { results: { payload: { metrics: [{
    metric_id: 10,
    variants: { control: { n: 60, sum: 6000 }, level_1: { n: 60, sum: variantSum } },
    inference: { level_1: inference },
  }] } } };
}
const shipped = results(5400, { chance_to_win: 0.999, ci_low: -0.13, ci_high: -0.06 });
const lost = results(6600, { chance_to_win: 0.01, ci_low: 0.05, ci_high: 0.15 });
const unclear = results(5990, { chance_to_win: 0.6, ci_low: -0.05, ci_high: 0.04 });

test('the verdict line names the decision and the primary numbers', () => {
  const { verdict } = renderResults(shipped, { experimentMetrics: definitions });
  assert.equal(formatVerdict(verdict),
    'SHIP level_1  Flagsmith verdict\nduration_ms: level_1 -10.00% (95% CI -13.00% to -6.00%), chance to win 99.90%');
  assert.match(formatVerdict(renderResults(lost, { experimentMetrics: definitions }).verdict),
    /^KEEP control {2}Flagsmith verdict: the variant lost\nduration_ms: level_1 \+10\.00%/);
  assert.match(formatVerdict(renderResults(unclear, { experimentMetrics: definitions }).verdict), /^NO VERDICT YET/);
});

test('plain tables are unchanged by styling, coloured ones mark significant lifts', () => {
  const plainTable = renderResults(shipped, { experimentMetrics: definitions }).table;
  assert.ok(!plainTable.includes('\x1b['));
  const coloured = renderResults(shipped, { experimentMetrics: definitions, style: styler(tty, {}) }).table;
  assert.ok(coloured.includes('\x1b[32m'), 'a significant improvement is green');
  assert.equal(coloured.replace(/\x1b\[\d+m/g, ''), plainTable);
  const [header, rule, control, variant] = plainTable.split('\n').slice(1, 5);
  assert.equal(header.indexOf('lift') + 4, variant.indexOf('-10.00%') + 7, 'header and rows line up');
  assert.equal(rule.length, control.length);
  const red = renderResults(lost, { experimentMetrics: definitions, style: styler(tty, {}) }).table;
  assert.ok(red.includes('\x1b[31m'), 'a significant regression is red');
});

test('Markdown output has the decision, the numbers and one row per arm', () => {
  const md = renderMarkdown(shipped, { flag: 'gzip_level', experimentMetrics: definitions });
  assert.match(md, /^### xp · `gzip_level`: ship `level_1`$/m);
  assert.match(md, /^\| duration_ms \| control \| 60 \| 100\.00 \| {2}\| {2}\| {2}\|$/m);
  assert.match(md, /^\| duration_ms \| level_1 \| 60 \| 90\.00 \| -10\.00% \| -13\.00% to -6\.00% \| 99\.90% \|$/m);
  assert.match(renderMarkdown(lost, { flag: 'f', experimentMetrics: definitions }), /keep `control` \(the variant lost\)/);
  assert.match(renderMarkdown({}, { flag: 'f' }), /No results data available/);
});
