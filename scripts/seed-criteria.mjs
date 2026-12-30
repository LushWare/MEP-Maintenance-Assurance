// Loads the illustrative acceptance criteria sets in content/acceptance-criteria/ into the LOCAL
// stack, through the API, as a local HVAC engineer (scripts/dev-seed.mjs creates that user).
// Every set is created as a DRAFT version 1: nothing is submitted or approved, so no set is ever
// pinned to a record. Refuses to run against anything but localhost. Idempotent: a set whose key
// already exists is skipped.
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
if (existsSync(path.join(root, '.env'))) process.loadEnvFile(path.join(root, '.env'));
const env = process.env;
const SUPA = env.SUPABASE_URL ?? env.NEXT_PUBLIC_SUPABASE_URL;
const ANON = env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY ?? env.NEXT_PUBLIC_SUPABASE_ANON_KEY ?? env.SUPABASE_PUBLISHABLE_KEY;
const GATEWAY = env.API_GATEWAY_URL ?? 'http://127.0.0.1:4000';
const ENGINEER = env.DEV_CRITERIA_AUTHOR ?? 'engineer.a@mep.local';

for (const [name, u] of [['SUPABASE_URL', SUPA], ['API_GATEWAY_URL', GATEWAY]]) {
  if (!u || !['127.0.0.1', 'localhost'].includes(new URL(u).hostname)) {
    console.error(`Refusing to seed: ${name} must point at localhost (got ${u ?? 'nothing'}).`);
    process.exit(1);
  }
}
if (!ANON || !env.DEV_USER_PASSWORD) {
  console.error('Local Supabase keys and DEV_USER_PASSWORD are required (pnpm env:local, then pnpm seed:dev).');
  process.exit(1);
}

const login = await fetch(`${SUPA}/auth/v1/token?grant_type=password`, {
  method: 'POST',
  headers: { apikey: ANON, 'content-type': 'application/json' },
  body: JSON.stringify({ email: ENGINEER, password: env.DEV_USER_PASSWORD }),
}).then((r) => r.json());
if (!login.access_token) {
  console.error(`Could not sign in as ${ENGINEER} (run pnpm seed:dev first).`);
  process.exit(1);
}
const call = async (method, p, body) => {
  const r = await fetch(`${GATEWAY}/api/assurance/v1${p}`, {
    method,
    headers: { authorization: `Bearer ${login.access_token}`, ...(body ? { 'content-type': 'application/json' } : {}) },
    body: body ? JSON.stringify(body) : undefined,
  });
  const text = await r.text();
  let json; try { json = JSON.parse(text); } catch { json = text; }
  return { status: r.status, body: json };
};

const existing = await call('GET', '/acceptance-criteria-sets');
if (existing.status !== 200) {
  console.error(`Could not list criteria sets: ${existing.status} ${JSON.stringify(existing.body)}`);
  process.exit(1);
}
const have = new Set(existing.body.map((s) => s.setKey));

const dir = path.join(root, 'content', 'acceptance-criteria');
let created = 0, failed = 0;
for (const f of readdirSync(dir).filter((x) => x.endsWith('.criteria.json')).sort()) {
  const document = JSON.parse(readFileSync(path.join(dir, f), 'utf8'));
  if (have.has(document.setKey)) { console.log(`skipped ${document.setKey.padEnd(40)} already exists`); continue; }
  const r = await call('POST', '/acceptance-criteria-sets', { document, changeNote: `Illustrative sample data from ${f} (local development seed)` });
  if (r.status === 200 || r.status === 201) { created++; console.log(`created ${document.setKey.padEnd(40)} DRAFT v1, ${document.criteria.length} criteria`); }
  else { failed++; console.error(`failed  ${document.setKey.padEnd(40)} ${r.status} ${JSON.stringify(r.body).slice(0, 400)}`); }
}
console.log(`\n${created} created as DRAFT by ${ENGINEER}. Nothing was submitted or approved.`);
if (failed) process.exit(1);
