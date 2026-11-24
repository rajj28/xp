/**
 * src/units.mjs - T1 interface stubs
 * These are lazy-loaded by CLI, tests inject fakes
 */

export function sha16(str) {
  // Stub - tests inject real implementation
  return '0'.repeat(16);
}

export function resolveUnit(kind, opts = {}) {
  // Stub - tests inject real implementation
  return {
    identifier: `xp-${kind}-${sha16('stub')}`,
    transient: kind === 'run',
    kind,
    source: 'stub',
  };
}