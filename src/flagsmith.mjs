/**
 * src/flagsmith.mjs - T2 interface stubs
 */

export async function evaluate({ apiUrl, eventsUrl, envKey, flag, identity, transient, traits = {}, timeoutMs = 2000 }) {
  // Stub - tests inject real implementation
  return {
    ok: true,
    found: true,
    enabled: true,
    value: '{}',
    variant: 'control',
    inExperiment: false,
    session: null,
  };
}

export function recordExposure(session, flag, variant) {
  // Stub - tests inject real implementation
}

export function recordMetrics(session, flag, metrics, { success }) {
  // Stub - tests inject real implementation
}

export async function flush(session, { timeoutMs = 3000 } = {}) {
  // Stub - tests inject real implementation
  return { ok: true };
}