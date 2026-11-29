/**
 * src/config.mjs - Configuration loader
 * Loads config from env vars and optional xp.config.json
 * @module config
 */

import { readFileSync, existsSync } from 'node:fs';
import { resolve } from 'node:path';

/**
 * @typedef {Object} Config
 * @property {string} apiUrl
 * @property {string} eventsUrl
 * @property {string} envKey
 * @property {string} masterKey
 * @property {string} projectId
 * @property {number} timeoutMs
 */

/**
 * Masks a secret key for logging
 * @param {string} key
 * @returns {string}
 */
function maskKey(key) {
  if (!key || key.length <= 4) return '****';
  return key.slice(0, 4) + '…';
}

/**
 * Load configuration from environment and config file
 * @param {Record<string,string>} [env=process.env] - Environment variables
 * @param {string} [cwd=process.cwd()] - Working directory for config file
 * @returns {Config}
 */
export function loadConfig(env = process.env, cwd = process.cwd()) {
  // Defaults
  const defaults = {
    apiUrl: 'http://localhost:8000/api/v1/',
    eventsUrl: null, // computed from apiUrl
    envKey: '',
    masterKey: '',
    projectId: '',
    timeoutMs: 2000,
  };

  // Load from xp.config.json if it exists
  const configPath = resolve(cwd, 'xp.config.json');
  let fileConfig = {};
  if (existsSync(configPath)) {
    try {
      const content = readFileSync(configPath, 'utf8');
      fileConfig = JSON.parse(content);
    } catch (e) {
      // Invalid JSON - ignore, use env vars only
    }
  }

  // Merge: defaults -> fileConfig -> env vars (env wins)
  const apiUrl = env.XP_API_URL ?? fileConfig.apiUrl ?? defaults.apiUrl;
  const eventsUrl = env.XP_EVENTS_URL ?? fileConfig.eventsUrl ?? defaults.eventsUrl;
  const envKey = env.XP_ENV_KEY ?? fileConfig.envKey ?? defaults.envKey;
  const masterKey = env.XP_MASTER_KEY ?? fileConfig.masterKey ?? defaults.masterKey;
  const projectId = env.XP_PROJECT_ID ?? fileConfig.projectId ?? defaults.projectId;
  const timeoutMs = parseInt(env.XP_TIMEOUT_MS ?? fileConfig.timeoutMs ?? defaults.timeoutMs, 10);

  // Ensure apiUrl ends with / first, so the events URL is derived from the normalised form
  let finalApiUrl = apiUrl;
  if (!finalApiUrl.endsWith('/')) finalApiUrl += '/';

  // eventsUrl defaults to apiUrl with trailing v1/ removed
  let finalEventsUrl = eventsUrl;
  if (!finalEventsUrl) {
    // Remove trailing /v1/ or similar version, but preserve /api/
    // e.g., http://localhost:8000/api/v1/ -> http://localhost:8000/api/
    //       http://localhost:8000/v1/ -> http://localhost:8000/
    finalEventsUrl = finalApiUrl.replace(/\/v\d+\/$/, '/');
  }
  if (!finalEventsUrl.endsWith('/')) finalEventsUrl += '/';

  return {
    apiUrl: finalApiUrl,
    eventsUrl: finalEventsUrl,
    envKey,
    masterKey,
    projectId,
    timeoutMs,
  };
}

/**
 * Get masked config for logging (secrets hidden)
 * @param {Config} config
 * @returns {Record<string,string>}
 */
export function getMaskedConfig(config) {
  return {
    apiUrl: config.apiUrl,
    eventsUrl: config.eventsUrl,
    envKey: maskKey(config.envKey),
    masterKey: maskKey(config.masterKey),
    projectId: maskKey(config.projectId),
    timeoutMs: String(config.timeoutMs),
  };
}