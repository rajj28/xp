#!/usr/bin/env node
// quickstart/setup.mjs - one-time setup of a fresh self-hosted Flagsmith for xp (SPEC.md section 2, configuration).
// Creates an admin user, organisation, project, environment, an admin API key and the analytics warehouse link
// that Experimentation needs, then writes ./xp.config.json (gitignored) so `xp` works with no env vars.
// Usage: node quickstart/setup.mjs [--url http://localhost:8000]
import { randomBytes } from 'node:crypto';
import { chmodSync, existsSync, readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';

const argv = process.argv.slice(2);
const base = (argv.includes('--url') ? argv[argv.indexOf('--url') + 1] : 'http://localhost:8000').replace(/\/+$/, '');
const CONFIG = path.resolve('xp.config.json');
const ADMIN = path.resolve('.xp-admin.json');

async function api(method, p, body, auth) {
  const headers = { 'content-type': 'application/json', ...auth };
  const r = await fetch(base + p, { method, headers, body: body ? JSON.stringify(body) : undefined });
  const text = await r.text();
  if (!r.ok) throw new Error(`${method} ${p} -> ${r.status}: ${text.slice(0, 300)}`);
  return text ? JSON.parse(text) : {};
}

async function waitForHealth() {
  for (let i = 0; i < 90; i++) {
    try { if ((await fetch(`${base}/health`)).ok) return; } catch { /* not up yet */ }
    if (i === 0) console.log(`Waiting for Flagsmith at ${base} ...`);
    await new Promise((r) => setTimeout(r, 2000));
  }
  throw new Error(`Flagsmith did not answer at ${base}/health within 3 minutes. Is "docker compose -f quickstart/docker-compose.yml up -d" running?`);
}

async function main() {
  if (existsSync(CONFIG) && JSON.parse(readFileSync(CONFIG, 'utf8')).masterKey) {
    console.log(`Already set up: ${CONFIG} has keys. Delete it (and run "docker compose -f quickstart/docker-compose.yml down -v") to start over.`);
    return;
  }
  await waitForHealth();
  const email = 'xp-admin@example.com', password = randomBytes(18).toString('base64url');
  let user;
  try {
    user = await api('POST', '/api/v1/auth/users/', { email, password, re_password: password, first_name: 'xp', last_name: 'admin', superuser: true });
  } catch (e) {
    throw new Error(`Could not create the admin user (${e.message}). This script expects a fresh Flagsmith; to reset: docker compose -f quickstart/docker-compose.yml down -v`);
  }
  const token = { authorization: `Token ${user.key}` };
  const org = await api('POST', '/api/v1/organisations/', { name: 'xp' }, token);
  const project = await api('POST', '/api/v1/projects/', { name: 'xp experiments', organisation: org.id }, token);
  const env = await api('POST', '/api/v1/environments/', { name: 'Development', project: project.id }, token);
  const key = await api('POST', `/api/v1/organisations/${org.id}/master-api-keys/`, { name: 'xp', is_admin: true }, token);
  // Experimentation reads exposures and metric events from a warehouse; the built-in Postgres one needs no extra service.
  await api('POST', `/api/v1/environments/${env.api_key}/warehouse-connections/`, { warehouse_type: 'postgres', config: { source: 'flagsmith_database' } },
    { authorization: `Api-Key ${key.key}` });

  writeFileSync(CONFIG, `${JSON.stringify({ apiUrl: `${base}/api/v1/`, envKey: env.api_key, masterKey: key.key, projectId: String(project.id), timeoutMs: 5000 }, null, 2)}\n`);
  writeFileSync(ADMIN, `${JSON.stringify({ dashboard: base, email, password }, null, 2)}\n`);
  for (const f of [CONFIG, ADMIN]) { try { chmodSync(f, 0o600); } catch { /* Windows */ } }

  console.log(`Flagsmith is ready for xp.
  Wrote ${CONFIG} (API URL, environment key, admin key, project id). Keep it out of git; this repo's .gitignore already does.
  Dashboard: ${base}  (login saved in ${ADMIN})
Next: node quickstart/demo.mjs`);
}

main().catch((e) => { console.error(`[setup] ${e.message}`); process.exit(1); });
