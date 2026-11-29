/**
 * Flagsmith management API client used by `xp init`, `xp results` and
 * `xp ship`.
 */

/** An error returned by the management API. */
export class AdminError extends Error {
  /**
   * @param {number} status
   * @param {string} message
   */
  constructor(status, message) {
    super(message);
    this.name = 'AdminError';
    this.status = status;
  }
}

const AGGREGATIONS = new Set(['count', 'sum', 'mean', 'occurrence']);
const DIRECTIONS = new Set(['up', 'down', 'informational']);
const EXPECTED_DIRECTIONS = new Set([
  'increase',
  'decrease',
  'not_increase',
  'not_decrease',
]);

/**
 * @param {unknown} value
 * @returns {string}
 */
function asJsonString(value) {
  if (typeof value === 'string') return value;
  return JSON.stringify(value);
}

/**
 * @param {string|number|undefined} direction
 * @returns {string}
 */
function expectedDirection(direction) {
  const mapped = direction === 'up' ? 'increase' : direction === 'down' ? 'decrease' : direction;
  if (!EXPECTED_DIRECTIONS.has(mapped)) {
    throw new AdminError(0, `invalid expected direction ${direction}`);
  }
  return mapped;
}

/**
 * Extract a useful error message from a management API error response.
 *
 * @param {unknown} payload
 * @param {number} status
 * @returns {string}
 */
function errorMessage(payload, status) {
  if (payload && typeof payload === 'object') {
    const record = /** @type {Record<string, unknown>} */ (payload);
    for (const key of ['detail', 'message', 'error', 'non_field_errors']) {
      const value = record[key];
      if (typeof value === 'string' && value) return value;
      if (value && typeof value === 'object') return JSON.stringify(value);
    }
  }
  if (typeof payload === 'string' && payload) return payload;
  return `Flagsmith admin request failed with status ${status}`;
}

/**
 * Create a management API client.
 *
 * @param {{ apiUrl: string, masterKey: string, envKey: string, projectId: string|number, fetchImpl?: typeof fetch }} options
 */
export function createAdmin({
  apiUrl,
  masterKey,
  envKey,
  projectId,
  fetchImpl = globalThis.fetch,
}) {
  const baseUrl = apiUrl.endsWith('/') ? apiUrl : `${apiUrl}/`;
  const headers = {
    Authorization: `Api-Key ${masterKey}`,
    'Content-Type': 'application/json',
  };

  /**
   * @param {string} method
   * @param {string} path Absolute URL or a path relative to the API base.
   * @param {unknown} [body]
   * @returns {Promise<any>}
   */
  async function request(method, path, body) {
    const url = /^https?:\/\//i.test(path) ? path : `${baseUrl}${path}`;
    let response;
    try {
      response = await fetchImpl(url, {
        method,
        headers,
        ...(body === undefined ? {} : { body: JSON.stringify(body) }),
      });
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      throw new AdminError(0, `Flagsmith admin request failed: ${message}`);
    }

    let payload = null;
    const text = await response.text();
    if (text) {
      try {
        payload = JSON.parse(text);
      } catch {
        payload = text;
      }
    }

    if (!response.ok) {
      throw new AdminError(response.status, errorMessage(payload, response.status));
    }
    return payload;
  }

  async function list(path) {
    const base = new URL(baseUrl);
    const items = [];
    const visited = new Set();
    let next = new URL(path, base);
    while (next) {
      if (next.origin !== base.origin || !next.pathname.startsWith(base.pathname) || visited.has(next.href)) {
        throw new AdminError(0, 'Invalid Flagsmith pagination URL');
      }
      visited.add(next.href);
      const page = await request('GET', next.href);
      if (Array.isArray(page)) return items.concat(page);
      if (!Array.isArray(page?.results)) throw new AdminError(0, 'Invalid Flagsmith list response');
      items.push(...page.results);
      next = page.next ? new URL(page.next, next) : null;
    }
    return items;
  }

  return {
    listProjects: () => list('projects/'),
    listEnvironments: id => list('projects/' + encodeURIComponent(id) + '/environments/'),
    /**
     * @param {{ name: string, initialValue: unknown, description?: string }} options
     */
    async createFeature({ name, initialValue, description = '' }) {
      return request('POST', `projects/${projectId}/features/`, {
        name,
        initial_value: asJsonString(initialValue),
        default_enabled: true,
        description,
      });
    },

    /**
     * @param {{ featureId: string|number, value: unknown, key: string }} options
     */
    async createMvOption({ featureId, value, key }) {
      return request('POST', `projects/${projectId}/features/${featureId}/mv-options/`, {
        feature: featureId,
        type: 'unicode',
        string_value: asJsonString(value),
        default_percentage_allocation: 0,
        key,
      });
    },

    /**
     * @param {{ name: string, event: string, aggregation: string, direction: string, description?: string }} options
     */
    async createMetric({ name, event, aggregation, direction, description = '' }) {
      if (!AGGREGATIONS.has(aggregation)) {
        throw new AdminError(0, `invalid metric aggregation ${aggregation}`);
      }
      if (!DIRECTIONS.has(direction)) {
        throw new AdminError(0, `invalid metric direction ${direction}`);
      }
      return request('POST', `environments/${envKey}/experiment-metrics/`, {
        name,
        description,
        aggregation,
        direction,
        definition: { version: 1, event },
      });
    },

    /**
     * @param {{ featureId: string|number, name: string, hypothesis: string, metrics: Array<{metricId: string|number, expectedDirection: string}>, controlValue: unknown, options: Array<{optionId: string|number, percentage: number}> }} options
     */
    async createExperiment({
      featureId,
      name,
      hypothesis,
      metrics,
      controlValue,
      options,
    }) {
      return request('POST', `environments/${envKey}/experiments/`, {
        feature: featureId,
        name,
        hypothesis,
        metrics: metrics.map(({ metricId, expectedDirection: direction }) => ({
          metric: metricId,
          expected_direction: expectedDirection(direction),
        })),
        experiment_rollout: {
          enabled: false,
          rollout_percentage: 100,
          feature_state_value: {
            type: 'string',
            value: asJsonString(controlValue),
          },
          multivariate_feature_state_values: options.map(({ optionId, percentage }) => ({
            multivariate_feature_option: optionId,
            percentage_allocation: percentage,
          })),
        },
      });
    },

    /** @param {string|number} id */
    async startExperiment(id) {
      return request('POST', `environments/${envKey}/experiments/${id}/start/`, {});
    },

    /** @param {string|number} id */
    async pauseExperiment(id) {
      return request('POST', `environments/${envKey}/experiments/${id}/pause/`, {});
    },

    /**
     * Find an experiment for a feature. A running experiment wins; otherwise
     * the newest experiment for that feature is returned.
     *
     * @param {string} flagName
     * @returns {Promise<any|null>}
     */
    async findExperimentByFlag(flagName) {
      /** @type {any[]} */
      let experiments = [];
      let next = `${baseUrl}environments/${envKey}/experiments/`;

      while (next) {
        const page = await request('GET', next);
        if (!page || !Array.isArray(page.results)) break;
        experiments.push(...page.results);
        next = typeof page.next === 'string' && page.next ? page.next : null;
      }

      const matches = experiments.filter(
        (experiment) => experiment?.feature?.name === flagName,
      );
      if (!matches.length) return null;

      const running = matches.filter((experiment) => experiment?.status === 'running');
      const candidates = running.length ? running : matches;
      candidates.sort((left, right) => {
        const leftTime = Date.parse(left?.created_at ?? '') || 0;
        const rightTime = Date.parse(right?.created_at ?? '') || 0;
        return rightTime - leftTime;
      });
      return candidates[0] ?? null;
    },

    /** @param {string|number} id */
    async refreshResults(id) {
      return request('POST', `environments/${envKey}/experiments/${id}/results/refresh/`, {});
    },

    /** @param {string|number} id */
    async getResults(id) {
      return request('GET', `environments/${envKey}/experiments/${id}/results/`);
    },

    /** @param {string|number} id */
    async getExposures(id) {
      return request('GET', `environments/${envKey}/experiments/${id}/exposures/`);
    },

    /**
     * Complete an experiment and roll out either the control or a variant.
     *
     * @param {string|number} id
     * @param {{ decision: 'ship'|'keep_control', variant?: string }} options
     */
    async completeExperiment(id, { decision, variant }) {
      if (decision === 'keep_control') {
        return request('POST', `environments/${envKey}/experiments/${id}/complete/`, {
          rollout_decision: 'control',
        });
      }

      if (decision !== 'ship') {
        throw new AdminError(0, `invalid rollout decision ${decision}`);
      }

      const experiment = await request(
        'GET',
        `environments/${envKey}/experiments/${id}/`,
      );
      const option = experiment?.feature?.multivariate_options?.find(
        (candidate) => candidate?.key === variant,
      );
      if (!option) {
        throw new AdminError(0, `unknown variant ${variant}`);
      }

      return request('POST', `environments/${envKey}/experiments/${id}/complete/`, {
        rollout_decision: 'variant',
        rollout_variant: option.id,
      });
    },
  };
}
