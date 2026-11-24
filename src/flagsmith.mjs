/**
 * Runtime Flagsmith client for xp.
 *
 * The Flagsmith SDK is loaded lazily so commands which do not need flag
 * evaluation (for example `xp help`) do not pay the import cost.
 */

/** @typedef {{ ok: true, found: boolean, enabled: boolean, value: string|null, variant: string, inExperiment: boolean, session: object }} EvaluationResult */
/** @typedef {{ ok: false, error: string }} EvaluationError */

const DEFAULT_TIMEOUT_MS = 2000;

/**
 * Race a promise against a timeout without leaving a timer behind.
 *
 * @template T
 * @param {Promise<T>} promise
 * @param {number} timeoutMs
 * @param {string} label
 * @returns {Promise<T>}
 */
function withTimeout(promise, timeoutMs, label) {
  let timer;
  const timeout = new Promise((_, reject) => {
    timer = setTimeout(
      () => reject(new Error(`${label} timed out after ${timeoutMs}ms`)),
      timeoutMs,
    );
  });
  return Promise.race([promise, timeout]).finally(() => clearTimeout(timer));
}

/**
 * Convert a SDK flag value to the stable string|null shape exposed by xp.
 *
 * @param {unknown} value
 * @returns {string|null}
 */
function normaliseValue(value) {
  if (value === null || value === undefined) return null;
  if (typeof value === 'string') return value;
  if (typeof value === 'number' || typeof value === 'boolean') return String(value);
  return JSON.stringify(value);
}

/**
 * Evaluate one flag for one identity.
 *
 * Never throws: transport, timeout and SDK errors are returned as
 * `{ ok: false, error }` so callers can fail open.
 *
 * @param {{ apiUrl: string, eventsUrl: string, envKey: string, flag: string, identity: string, transient: boolean, traits?: Record<string, string>, timeoutMs?: number }} options
 * @returns {Promise<EvaluationResult|EvaluationError>}
 */
export async function evaluate({
  apiUrl,
  eventsUrl,
  envKey,
  flag,
  identity,
  transient,
  traits = {},
  timeoutMs = DEFAULT_TIMEOUT_MS,
}) {
  try {
    const { createFlagsmithInstance } = await import('@flagsmith/flagsmith/isomorphic');
    const instance = createFlagsmithInstance();
    const session = { instance, identity, transient };

    await withTimeout(
      instance.init({
        environmentID: envKey,
        api: apiUrl,
        enableEvents: true,
        eventProcessorConfig: { eventsApiUrl: eventsUrl },
        evaluationContext: {
          identity: { identifier: identity, transient: Boolean(transient), traits },
        },
      }),
      timeoutMs,
      'flag evaluation',
    );

    const sdkFlag = instance.getAllFlags()[flag];
    if (!sdkFlag) {
      return {
        ok: true,
        found: false,
        enabled: false,
        value: null,
        variant: 'control',
        inExperiment: false,
        session,
      };
    }

    return {
      ok: true,
      found: true,
      enabled: Boolean(sdkFlag.enabled),
      value: normaliseValue(sdkFlag.value),
      variant: sdkFlag.variant || 'control',
      inExperiment: Boolean(sdkFlag.experiment?.inExperiment),
      session,
    };
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    return { ok: false, error: message || 'flag evaluation failed' };
  }
}

/**
 * Record the reserved exposure event. Never throws.
 *
 * @param {object} session
 * @param {string} flag
 * @param {string} variant
 * @returns {void}
 */
export function recordExposure(session, flag, variant) {
  try {
    session?.instance?.trackExposureEvent(flag, { value: variant });
  } catch {
    // Event delivery is best-effort and must never break the wrapped command.
  }
}

/**
 * Record duration/custom metrics and, for a successful command, the
 * occurrence event. Never throws.
 *
 * @param {object} session
 * @param {string} flag
 * @param {Record<string, number>} metrics
 * @param {{ success: boolean }} options
 * @returns {void}
 */
export function recordMetrics(session, flag, metrics, { success }) {
  try {
    const instance = session?.instance;
    if (!instance) return;

    for (const [name, value] of Object.entries(metrics ?? {})) {
      instance.trackEvent(`${flag}.${name}`, { value });
    }
    if (success === true) instance.trackEvent(`${flag}.success`);
  } catch {
    // Event delivery is best-effort and must never break the wrapped command.
  }
}

/**
 * Flush queued SDK events. Never throws.
 *
 * @param {object} session
 * @param {{ timeoutMs?: number }} [options]
 * @returns {Promise<{ ok: boolean, error?: string }>}
 */
export async function flush(session, { timeoutMs = 3000 } = {}) {
  try {
    if (!session?.instance?.flushEvents) {
      return { ok: false, error: 'invalid Flagsmith session' };
    }
    await withTimeout(session.instance.flushEvents(), timeoutMs, 'event flush');
    return { ok: true };
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    return { ok: false, error: message || 'event flush failed' };
  }
}
