/**
 * src/runner.mjs - T1 interface stubs
 */

export function quoteWindowsArg(arg) {
  // Stub
  return arg;
}

export function resolveWindowsCommand(name, env) {
  // Stub
  return null;
}

export async function runCommand({ cmd, env = {}, cwd = process.cwd(), files = [], metricRules = [], metricsFile = null }) {
  // Stub - tests inject real implementation
  return {
    exitCode: 0,
    signal: null,
    durationMs: 10,
    metrics: {},
    warnings: [],
  };
}