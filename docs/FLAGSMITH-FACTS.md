# Flagsmith facts for xp

Verified on 24 Nov 2026 against a local QA instance of self-hosted Flagsmith 2.295.2 and `@flagsmith/flagsmith` 12.6.0.
All sample values are **simulated QA data**. Code against these facts. Do not guess other shapes.

## 1. SDK (runtime). Used only in `src/flagsmith.mjs`

```js
const { createFlagsmithInstance } = await import('@flagsmith/flagsmith/isomorphic');
const f = createFlagsmithInstance();
await f.init({
  environmentID: envKey,
  api: apiUrl,                                       // must end with /api/v1/, e.g. http://localhost:8000/api/v1/
  enableEvents: true,                                // events are no-ops without this
  eventProcessorConfig: { eventsApiUrl: eventsUrl }, // e.g. http://localhost:8000/api/  (SDK appends "v1/events")
  evaluationContext: { identity: { identifier, transient: true, traits: { xp_os: 'win32', xp_ci: 'false' } } },
});
const flag = f.getAllFlags()[flagName];  // undefined when the flag does not exist
// flag = { id, enabled: boolean, value: string|number|boolean|null, variant?: string, reason?: string,
//          experiment?: { id: number, name: string, inExperiment: boolean } }
f.trackExposureEvent(flagName, { value: flag.variant });  // reserved event name "$flag_exposure"
f.trackEvent(`${flagName}.duration_ms`, { value: 1234.5 }); // name string FIRST, options second
f.trackEvent(`${flagName}.success`);                         // occurrence event: no value
await f.flushEvents();                                       // Promise<void>
```

- `trackEvent({ event, value })` (an object as the first argument) **throws** `TypeError: t.startsWith is not a function`. This was observed.
- The SDK sends `value` as `String(value)`. The server still aggregates numeric strings for `mean`/`sum`; this was observed.
- Event transport: `POST {eventsUrl}v1/events`. Each item is `{ event, feature_name, identifier, value, traits, metadata: { sdk_version }, timestamp }`. The SDK retries on statuses 408, 429, 502, 503 and 504.
- Flag fetch: the SDK calls the identities endpoint under `api` (`identities/`, GET with `?identifier=…&transient=true`, or POST with traits). T2: log the exact request in the mock server and assert on it.
- `init` makes a network call. Bound every SDK call with `Promise.race` timeouts. After flushing, `bin/xp.mjs` must `process.exit(code)` so SDK timers cannot keep the process alive.

Raw identities response (what a mock server must return), captured from the server:

```json
{ "identifier": "xp-shape-1", "traits": [], "flags": [
  { "id": 10, "feature": { "id": 5, "name": "xp_probe_mwuozzef", "type": "MULTIVARIATE",
      "initial_value": "{\"env\":{\"MODE\":\"a\"}}", "default_enabled": true, "description": "...", "created_date": "..." },
    "feature_state_value": "{\"env\":{\"MODE\":\"b\"}}", "environment": 1, "identity": null, "feature_segment": 5,
    "enabled": true, "reason": "SPLIT; weight=50.0", "variant": "b",
    "metadata": { "experiment": { "id": 5, "name": "probe mwuozzef", "in_experiment": true } } } ] }
```

- A control assignment looks the same but has `"variant": "control"` and the control value in `feature_state_value`.
- With no running experiment, there is no `metadata.experiment`. Treat this as `inExperiment = false`, so no exposure is sent.

## 2. Randomisation and inference rules (server constants)

- The identity identifier is the unit. `transient: true` identities are evaluated without being stored, and their exposures and events still count per identifier.
- `RESULTS_MIN_IDENTITIES_PER_VARIANT = 50`: below this, `inference.<variant>` is `null` (the UI says "collecting data").
- `RESULTS_MIN_CONVERSIONS_PER_VARIANT = 5`: applies to `occurrence` metrics only.
- `SRM_MIN_TOTAL_IDENTITIES = 100`.
- For `direction: "down"` metrics the server flips `chance_to_win`, so it always means "chance this variant is better".
- xp consequence: one `run` unit is one identity, so Flagsmith shows inference only after at least 50 runs per arm.

## 3. Management API (`src/admin.mjs`)

Headers: `Authorization: Api-Key <masterKey>` and `Content-Type: application/json`. Paths are relative to `apiUrl` (which ends with `/api/v1/`). `{env}` is the environment key and `{pid}` is the project id.

| Method | Path | Body |
|---|---|---|
| POST | `projects/{pid}/features/` | `{ name, initial_value: <control JSON string>, default_enabled: true, description }` |
| POST | `projects/{pid}/features/{fid}/mv-options/` | `{ feature: fid, type: "unicode", string_value: <variant JSON string>, default_percentage_allocation: 0, key }` |
| GET | `projects/{pid}/features/?search=<name>` | (none). Returns `{ count, next, previous, results: [feature] }` |
| POST | `environments/{env}/experiment-metrics/` | `{ name, description, aggregation, direction, definition: { version: 1, event: "<event name>" } }` |
| POST | `environments/{env}/experiments/` | see the create body below |
| GET | `environments/{env}/experiments/` | (none). Returns `{ count, next, previous, results: [experiment], status_counts }` |
| GET | `environments/{env}/experiments/{id}/` | (none) |
| POST | `environments/{env}/experiments/{id}/start/` | `{}` |
| POST | `environments/{env}/experiments/{id}/pause/` | `{}` |
| POST | `environments/{env}/experiments/{id}/results/refresh/` | `{}` |
| GET | `environments/{env}/experiments/{id}/results/` | (none). See section 4 |
| POST | `environments/{env}/experiments/{id}/exposures/refresh/` | `{}` |
| GET | `environments/{env}/experiments/{id}/exposures/` | (none). Returns `{ "exposures": null }` until a refresh has run |
| POST | `environments/{env}/experiments/{id}/complete/` | `{ rollout_decision, rollout_variant }` |

Enums (from the server's swagger):
- metric `aggregation`: `count | sum | mean | occurrence`
- metric `direction`: `up | down | informational`
- experiment metric `expected_direction`: `increase | decrease | not_increase | not_decrease`. Map `down` to `decrease` and `up` to `increase`.
- experiment `status`: `created | running | paused | completed`
- `rollout_decision`: `control | variant | disable`. `rollout_variant` is the **MV option id (integer)**.

Experiment create body (verified working):

```json
{ "feature": 5, "name": "probe", "hypothesis": "QA probe",
  "metrics": [ { "metric": 7, "expected_direction": "decrease" }, { "metric": 8, "expected_direction": "increase" } ],
  "experiment_rollout": { "enabled": false, "rollout_percentage": 100,
    "feature_state_value": { "type": "string", "value": "<control JSON string>" },
    "multivariate_feature_state_values": [ { "multivariate_feature_option": 5, "percentage_allocation": 50 } ] } }
```

- Control receives the remainder: 100 minus the sum of `percentage_allocation`.
- An experiment object (from GET) embeds its feature: `{ id, name, hypothesis, status, feature: { id, name, type, initial_value, multivariate_options: [ { id, key, string_value, … } ] }, metrics: [ { id, metric, metric_name, aggregation, direction, expected_direction } ], experiment_rollout, created_at, updated_at, started_at, ended_at }`.
- `findExperimentByFlag(flag)`: list the experiments (follow `next` when it is non-null) and keep those with `feature.name === flag`. Prefer `status === "running"`; otherwise take the newest `created_at`.
- `completeExperiment(id, { decision: "ship", variant: key })`: GET the experiment, find `feature.multivariate_options[*]` where `key === variant`, then POST `{ rollout_decision: "variant", rollout_variant: option.id }`. For `{ decision: "keep_control" }`, POST `{ rollout_decision: "control" }`. An unknown key throws `new AdminError(0, "unknown variant <key>")`.
- Not yet verified: what flag evaluation returns after `complete`. The integration step checks this (K3).

## 4. Results payload (real shape)

The swagger `ExperimentResults` schema (`feature`/`variants`/`statistics`) is **stale**. Do not use it.

Sample: QA, simulated values, 140 transient identities, a mean metric (id 7, direction down) and an occurrence metric (id 8, up).

```json
{ "results": { "as_of": "2026-11-24T12:50:33.368642Z", "refresh_requested_at": "2026-11-24T12:50:33.072307Z",
  "last_error_at": null, "is_final": false,
  "payload": { "srm_p_value": null,
    "metrics": [
      { "metric_id": 7, "conversions_timeseries": null,
        "variants": { "b": { "n": 57, "sum": 52003, "sum_squares": 47896117 }, "control": { "n": 83, "sum": 82670, "sum_squares": 83316150 } },
        "inference": { "b": { "lift": -0.0840, "ci_low": -0.1159, "ci_high": -0.0522, "chance_to_win": 0.99999988 } } },
      { "metric_id": 8,
        "variants": { "b": { "n": 57, "sum": 52, "sum_squares": 52 }, "control": { "n": 83, "sum": 71, "sum_squares": 71 } },
        "inference": { "b": { "lift": 0.0665, "ci_low": -0.0620, "ci_high": 0.1949, "chance_to_win": 0.8447 } },
        "conversions_timeseries": { "granularity": "hour", "points": [ { "bucket": "2026-11-24T12:00:00+00:00", "converted_identities": { "b": 52, "control": 71 } } ] } } ],
    "exposures_timeseries": { "granularity": "hour", "points": [ { "bucket": "2026-11-24T12:00:00+00:00", "new_identities": { "b": 57, "control": 83 } } ] } } } }
```

- Each variant's mean is `sum / n`, and its variance is `(sum_squares - sum*sum/n) / (n - 1)`.
- `lift`, `ci_low` and `ci_high` are relative: `-0.084` means −8.4%. `inference` is `null` below the floors in section 2.
- Map `metric_id` to a name through the experiment's `metrics[].metric` and `metric_name`.
- Refresh is asynchronous: POST `results/refresh/`, then poll GET `results/` until `as_of >= refresh_requested_at` (observed: within about 20 s).
- Events became visible to a refresh about 8 s after `flushEvents()` (observed).
