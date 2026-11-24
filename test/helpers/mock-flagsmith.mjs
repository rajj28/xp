/**
 * Local mock of the Flagsmith runtime and management APIs.
 *
 * SIMULATED QA FIXTURE: every response and record produced by this helper is
 * synthetic. Importing the module does not start a server.
 */

import http from 'node:http';

const JSON_HEADERS = { 'content-type': 'application/json' };

/**
 * @param {unknown} value
 * @returns {string}
 */
function jsonText(value) {
  return JSON.stringify(value);
}

/**
 * @param {http.IncomingMessage} request
 * @returns {Promise<{ raw: string, parsed: unknown }>}
 */
async function readBody(request) {
  const raw = await new Promise((resolve, reject) => {
    let text = '';
    request.setEncoding('utf8');
    request.on('data', (chunk) => {
      text += chunk;
    });
    request.on('end', () => resolve(text));
    request.on('error', reject);
  });

  let parsed = null;
  if (raw) {
    try {
      parsed = JSON.parse(raw);
    } catch {
      parsed = raw;
    }
  }
  return { raw, parsed };
}

/**
 * @param {Record<string, any> | Array<any> | undefined} flags
 * @returns {Array<Record<string, any>>}
 */
function normaliseFlagDefinitions(flags) {
  if (!flags) return [];
  if (Array.isArray(flags)) {
    return flags.map((flag) => ({ ...flag }));
  }
  return Object.entries(flags).map(([name, flag]) => ({
    name,
    ...(flag ?? {}),
  }));
}

/**
 * Start a mock Flagsmith server on 127.0.0.1 with an ephemeral port.
 *
 * @param {{ flags?: Record<string, any>|Array<any>, delayMs?: number }} [options]
 * @returns {Promise<{ apiUrl: string, eventsUrl: string, requests: Array<{method: string, path: string, headers: Record<string, any>, body: unknown}>, events: Array<any>, close: () => Promise<void> }>}
 */
export async function startMock({ flags = {}, delayMs = 0 } = {}) {
  const definitions = normaliseFlagDefinitions(flags);
  /** @type {Array<{method: string, path: string, headers: Record<string, any>, body: unknown}>} */
  const requests = [];
  /** @type {any[]} */
  const events = [];
  /** @type {Map<string, any>} */
  const features = new Map();
  /** @type {Map<string, any>} */
  const options = new Map();
  /** @type {Map<string, any>} */
  const metrics = new Map();
  /** @type {Map<string, any>} */
  const experiments = new Map();
  let featureId = 100;
  let optionId = 200;
  let metricId = 300;
  let experimentId = 400;

  const server = http.createServer(async (request, response) => {
    const { raw, parsed } = await readBody(request);
    const path = request.url ?? '/';
    requests.push({
      method: request.method ?? 'GET',
      path,
      headers: { ...request.headers },
      body: parsed ?? (raw || null),
    });

    const send = (status, payload) => {
      response.writeHead(status, JSON_HEADERS);
      response.end(jsonText(payload));
    };

    const url = new URL(path, 'http://127.0.0.1');
    const pathname = url.pathname;

    // Runtime identities endpoint (the SDK may use GET or POST).
    if (pathname.endsWith('/identities/')) {
      if (delayMs > 0) {
        await new Promise((resolve) => setTimeout(resolve, delayMs));
      }
      const identity = parsed?.identifier ?? url.searchParams.get('identifier') ?? 'xp-mock';
      const identityFlags = definitions.map((definition, index) => {
        const inExperiment = Boolean(definition.inExperiment);
        const value = definition.value ?? null;
        const stateValue = typeof value === 'string' ? value : jsonText(value);
        return {
          id: 10 + index,
          feature: {
            id: 5 + index,
            name: definition.name,
            type: 'MULTIVARIATE',
            initial_value: stateValue,
            default_enabled: definition.enabled !== false,
            description: definition.description ?? 'simulated QA flag',
          },
          feature_state_value: stateValue,
          environment: 1,
          identity: null,
          feature_segment: 5,
          enabled: definition.enabled !== false,
          reason: inExperiment ? 'SPLIT; weight=50.0' : 'SIMULATED',
          variant: definition.variant ?? 'control',
          ...(inExperiment
            ? {
                metadata: {
                  experiment: {
                    id: 50 + index,
                    name: `simulated ${definition.name}`,
                    in_experiment: true,
                  },
                },
              }
            : {}),
        };
      });
      send(200, { identifier: identity, traits: [], flags: identityFlags });
      return;
    }

    // Runtime events endpoint.
    if (pathname.endsWith('/events')) {
      const incoming = Array.isArray(parsed?.events) ? parsed.events : [];
      events.push(...incoming);
      send(200, { success: true });
      return;
    }

    const featureMatch = pathname.match(/^\/api\/v1\/projects\/([^/]+)\/features\/$/);
    if (featureMatch && request.method === 'POST') {
      const id = featureId++;
      const feature = {
        id,
        name: parsed?.name,
        type: 'MULTIVARIATE',
        initial_value: parsed?.initial_value,
        default_enabled: parsed?.default_enabled ?? true,
        description: parsed?.description ?? '',
        multivariate_options: [],
      };
      features.set(String(id), feature);
      send(201, feature);
      return;
    }

    const featureListMatch = pathname.match(/^\/api\/v1\/projects\/([^/]+)\/features\/$/);
    if (featureListMatch && request.method === 'GET') {
      const search = url.searchParams.get('search');
      const results = [...features.values()].filter(
        (feature) => !search || feature.name === search,
      );
      send(200, { count: results.length, next: null, previous: null, results });
      return;
    }

    const optionMatch = pathname.match(
      /^\/api\/v1\/projects\/([^/]+)\/features\/([^/]+)\/mv-options\/$/,
    );
    if (optionMatch && request.method === 'POST') {
      const id = optionId++;
      const option = {
        id,
        feature: Number(optionMatch[2]),
        type: parsed?.type ?? 'unicode',
        string_value: parsed?.string_value,
        default_percentage_allocation: parsed?.default_percentage_allocation ?? 0,
        key: parsed?.key,
      };
      options.set(String(id), option);
      const feature = features.get(String(option.feature));
      if (feature) feature.multivariate_options.push(option);
      send(201, option);
      return;
    }

    const metricMatch = pathname.match(/^\/api\/v1\/environments\/([^/]+)\/experiment-metrics\/$/);
    if (metricMatch && request.method === 'POST') {
      const id = metricId++;
      const metric = {
        id,
        name: parsed?.name,
        description: parsed?.description ?? '',
        aggregation: parsed?.aggregation,
        direction: parsed?.direction,
        definition: parsed?.definition,
      };
      metrics.set(String(id), metric);
      send(201, metric);
      return;
    }

    const experimentCollectionMatch = pathname.match(
      /^\/api\/v1\/environments\/([^/]+)\/experiments\/$/,
    );
    if (experimentCollectionMatch && request.method === 'POST') {
      const id = experimentId++;
      const feature = features.get(String(parsed?.feature));
      const experimentMetrics = (parsed?.metrics ?? []).map((entry) => {
        const metric = metrics.get(String(entry.metric));
        return {
          id: metricId++,
          metric: entry.metric,
          metric_name: metric?.name ?? null,
          aggregation: metric?.aggregation ?? null,
          direction: metric?.direction ?? null,
          expected_direction: entry.expected_direction,
        };
      });
      const experiment = {
        id,
        name: parsed?.name,
        hypothesis: parsed?.hypothesis,
        status: 'created',
        feature: feature
          ? { ...feature }
          : { id: parsed?.feature, name: null, type: 'MULTIVARIATE', multivariate_options: [] },
        metrics: experimentMetrics,
        experiment_rollout: parsed?.experiment_rollout,
        created_at: new Date().toISOString(),
        updated_at: new Date().toISOString(),
        started_at: null,
        ended_at: null,
      };
      experiments.set(String(id), experiment);
      send(201, experiment);
      return;
    }

    if (experimentCollectionMatch && request.method === 'GET') {
      const results = [...experiments.values()];
      send(200, {
        count: results.length,
        next: null,
        previous: null,
        results,
        status_counts: {},
      });
      return;
    }

    const experimentActionMatch = pathname.match(
      /^\/api\/v1\/environments\/([^/]+)\/experiments\/([^/]+)\/(.*)$/,
    );
    if (experimentActionMatch) {
      const id = experimentActionMatch[2];
      const action = experimentActionMatch[3];
      let experiment = experiments.get(String(id));
      if (!experiment && action !== '') {
        // SIMULATED QA FIXTURE: action routes accept any numeric experiment id.
        experiment = {
          id: Number(id),
          name: `simulated experiment ${id}`,
          hypothesis: '',
          status: 'created',
          feature: {
            id: 900,
            name: 'simulated-flag',
            type: 'MULTIVARIATE',
            initial_value: '{}',
            multivariate_options: [],
          },
          metrics: [],
          experiment_rollout: null,
          created_at: new Date().toISOString(),
          updated_at: new Date().toISOString(),
          started_at: null,
          ended_at: null,
        };
        experiments.set(String(id), experiment);
      }
      if (!experiment) {
        send(404, { detail: 'Not found.' });
        return;
      }
      if (action === '' && request.method === 'GET') {
        send(200, experiment);
        return;
      }
      if (action === 'start/' && request.method === 'POST') {
        experiment.status = 'running';
        experiment.started_at = new Date().toISOString();
        send(200, experiment);
        return;
      }
      if (action === 'pause/' && request.method === 'POST') {
        experiment.status = 'paused';
        send(200, experiment);
        return;
      }
      if (action === 'results/refresh/' && request.method === 'POST') {
        send(200, { ...experiment, results_refresh_requested: true });
        return;
      }
      if (action === 'exposures/refresh/' && request.method === 'POST') {
        send(200, { ...experiment, exposures_refresh_requested: true });
        return;
      }
      if (action === 'complete/' && request.method === 'POST') {
        experiment.status = 'completed';
        experiment.rollout_decision = parsed?.rollout_decision ?? null;
        experiment.rollout_variant = parsed?.rollout_variant ?? null;
        experiment.ended_at = new Date().toISOString();
        send(200, experiment);
        return;
      }
    }

    const resultsMatch = pathname.match(
      /^\/api\/v1\/environments\/([^/]+)\/experiments\/([^/]+)\/results\/$/,
    );
    if (resultsMatch && request.method === 'GET') {
      send(200, {
        results: {
          as_of: new Date().toISOString(),
          refresh_requested_at: null,
          last_error_at: null,
          is_final: false,
          payload: { srm_p_value: null, metrics: [], exposures_timeseries: null },
        },
      });
      return;
    }

    const exposuresMatch = pathname.match(
      /^\/api\/v1\/environments\/([^/]+)\/experiments\/([^/]+)\/exposures\/$/,
    );
    if (exposuresMatch && request.method === 'GET') {
      send(200, { exposures: null });
      return;
    }

    send(404, { detail: `No mock route for ${request.method} ${pathname}` });
  });

  await new Promise((resolve, reject) => {
    server.once('error', reject);
    server.listen(0, '127.0.0.1', resolve);
  });

  const address = server.address();
  const port = typeof address === 'object' && address ? address.port : 0;
  const origin = `http://127.0.0.1:${port}`;

  return {
    apiUrl: `${origin}/api/v1/`,
    eventsUrl: `${origin}/api/`,
    requests,
    events,
    close: () =>
      new Promise((resolve, reject) => {
        server.close((error) => (error ? reject(error) : resolve()));
        server.closeAllConnections?.();
      }),
  };
}
