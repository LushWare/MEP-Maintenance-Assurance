// Creates local development users in the LOCAL Supabase Auth with a company and assurance roles
// in app_metadata (only the service role can write app_metadata). Refuses to run against
// anything but localhost. Idempotent: existing users get their metadata updated.
import { randomBytes } from 'node:crypto';
import { existsSync, readFileSync, appendFileSync } from 'node:fs';

if (existsSync('.env')) process.loadEnvFile('.env');
const url = process.env.SUPABASE_URL;
const key = process.env.SUPABASE_SECRET_KEY ?? process.env.SUPABASE_SERVICE_ROLE_KEY;
if (!url || !key) {
  console.error('SUPABASE_URL and SUPABASE_SECRET_KEY are required (run pnpm env:local)');
  process.exit(1);
}
const host = new URL(url).hostname;
if (!['127.0.0.1', 'localhost'].includes(host)) {
  console.error(`Refusing to seed users into ${host}: dev-seed only runs against a local Supabase.`);
  process.exit(1);
}

const COMPANY_ID = process.env.DEV_COMPANY_ID ?? 'dev-company-0001';
let password = process.env.DEV_USER_PASSWORD;
if (!password) {
  password = randomBytes(12).toString('base64url');
  appendFileSync('.env', `${readFileSync('.env', 'utf8').endsWith('\n') ? '' : '\n'}DEV_USER_PASSWORD=${password}\n`);
}

const USERS = [
  { email: 'admin@mep.local', roles: ['SYSTEM_ADMIN', 'MAINTENANCE_SUPERVISOR'] },
  { email: 'engineer.a@mep.local', roles: ['HVAC_ENGINEER'] },
  { email: 'engineer.b@mep.local', roles: ['HVAC_ENGINEER'] },
  { email: 'supervisor@mep.local', roles: ['MAINTENANCE_SUPERVISOR'] },
  { email: 'technician@mep.local', roles: ['TECHNICIAN'] },
  { email: 'manager@mep.local', roles: ['FACILITY_MANAGER'] },
  // A second local tenant, for the cross-tenant isolation scenario (Phase 6, scenario 21).
  { email: 'other.admin@other.local', roles: ['SYSTEM_ADMIN', 'HVAC_ENGINEER', 'MAINTENANCE_SUPERVISOR', 'FACILITY_MANAGER'], company: process.env.DEV_OTHER_COMPANY_ID ?? 'dev-company-0002' },
  // The scenario harness's own tenant (scripts/scenarios), so test runs never add data to the
  // demo tenant above. Sign in as one of them to look at what a scenario left behind.
  ...[
    ['engineer.a', ['HVAC_ENGINEER']], ['engineer.b', ['HVAC_ENGINEER']], ['supervisor', ['MAINTENANCE_SUPERVISOR']],
    ['technician', ['TECHNICIAN']], ['manager', ['FACILITY_MANAGER']],
  ].map(([u, roles]) => ({ email: `${u}@${process.env.SCENARIO_USER_DOMAIN ?? 'scenario.local'}`, roles, company: process.env.DEV_SCENARIO_COMPANY_ID ?? 'dev-company-scenarios' })),
];

const headers = { apikey: key, authorization: `Bearer ${key}`, 'content-type': 'application/json' };
const list = await fetch(`${url}/auth/v1/admin/users?per_page=1000`, { headers }).then((r) => r.json());
const byEmail = new Map((list.users ?? []).map((u) => [u.email, u]));

for (const u of USERS) {
  const app_metadata = { company_id: u.company ?? COMPANY_ID, assurance_roles: u.roles };
  const existing = byEmail.get(u.email);
  const res = existing
    ? await fetch(`${url}/auth/v1/admin/users/${existing.id}`, { method: 'PUT', headers, body: JSON.stringify({ app_metadata, password }) })
    : await fetch(`${url}/auth/v1/admin/users`, { method: 'POST', headers, body: JSON.stringify({ email: u.email, password, email_confirm: true, app_metadata }) });
  if (!res.ok) {
    console.error(`${u.email}: ${res.status} ${await res.text()}`);
    process.exit(1);
  }
  console.log(`${existing ? 'updated' : 'created'} ${u.email.padEnd(28)} ${u.roles.join(', ')}${u.company ? ` (company ${u.company})` : ''}`);
}
console.log(`\nCompany: ${COMPANY_ID}. Password for all local users: DEV_USER_PASSWORD in .env`);
