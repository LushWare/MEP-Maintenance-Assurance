// Puts sample proposals on the Engineering Approvals page of the LOCAL stack: limit sets, settings
// and OEM values for one AHU and one chilled-water pump, proposed through the API by a local HVAC
// engineer (scripts/dev-seed.mjs creates the users). Nothing is approved: a second engineer decides
// on the page, exactly as with real values.
//
// The values are the labelled scenario TEST FIXTURES (scripts/scenarios/fixtures.mjs), reused as
// they are: they are NOT engineering values and not guidance for any equipment. Every proposal
// carries that label as its rationale and cites a local test reference. Never run this against a
// real tenant: it refuses anything but localhost. Idempotent: a key already awaiting approval on
// the asset is skipped.
import { existsSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { FIXTURE_LABEL, fixtureFor } from './scenarios/fixtures.mjs';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
if (existsSync(path.join(root, '.env'))) process.loadEnvFile(path.join(root, '.env'));
const env = process.env;
const SUPA = env.SUPABASE_URL ?? env.NEXT_PUBLIC_SUPABASE_URL;
const ANON = env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY ?? env.NEXT_PUBLIC_SUPABASE_ANON_KEY ?? env.SUPABASE_PUBLISHABLE_KEY;
const GATEWAY = env.API_GATEWAY_URL ?? 'http://127.0.0.1:4000';
const ENGINEER = env.DEV_APPROVALS_AUTHOR ?? 'engineer.a@mep.local';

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
  const r = await fetch(`${GATEWAY}/api/asset/v1${p}`, {
    method,
    headers: { authorization: `Bearer ${login.access_token}`, ...(body ? { 'content-type': 'application/json' } : {}) },
    body: body ? JSON.stringify(body) : undefined,
  });
  const text = await r.text();
  let json; try { json = JSON.parse(text); } catch { json = text; }
  return { status: r.status, ok: r.status < 300, body: json };
};
const why = (r) => (typeof r.body === 'object' ? [r.body.message].flat().join('; ') : String(r.body)).slice(0, 200);

/** What to propose per equipment type: keys only; the values come from the scenario fixtures. */
const PLAN = {
  AHU: {
    limits: ['ahu.final_filter.dp', 'ahu.prefilter.dp', 'ahu.supply_fan.motor_current', 'ahu.supply_fan.vibration.motor', 'ahu.supply_fan.bearing_temperature'],
    settings: ['maintenance.filter_inspection.interval_days', 'verification.filter_dp.min_reduction_percent', 'verification.fan_current.baseline_tolerance_percent'],
    specs: ['final_filter_recommended_final_dp', 'final_filter_classification', 'fan_bearing_lubricant'],
  },
  CHW_PUMP: {
    limits: ['chwp.vibration.pump_bearing', 'chwp.vibration.motor_de', 'chwp.bearing_temperature.pump', 'chwp.motor.current'],
    settings: ['verification.vibration.min_reduction_percent'],
    specs: ['pump_bearing_lubricant', 'coupling_alignment_tolerance'],
  },
};

// A local test reference for every proposal to cite.
const REF_KEY = 'DEMO.APPROVALS.TEST.SOURCE';
const refs = await call('GET', '/references');
if (!refs.ok) { console.error(`Could not list references: ${refs.status} ${why(refs)}`); process.exit(1); }
let ref = refs.body.find((r) => r.referenceKey === REF_KEY);
if (!ref) {
  const r = await call('POST', '/references', { referenceKey: REF_KEY, kind: 'ENGINEERING_NOTE', title: 'Demo test source (local test data, not engineering guidance)', publisher: 'Local demo seed' });
  if (!r.ok) { console.error(`Could not create the test reference: ${r.status} ${why(r)}`); process.exit(1); }
  ref = r.body;
  console.log(`created reference ${REF_KEY}`);
}

const assetsR = await call('GET', '/assets');
if (!assetsR.ok) { console.error(`Could not list assets: ${assetsR.status} ${why(assetsR)}`); process.exit(1); }
const assets = Array.isArray(assetsR.body) ? assetsR.body : assetsR.body.items ?? [];
const pending = (await call('GET', '/approvals/pending')).body ?? {};
const waiting = new Set([
  ...(pending.limitSets ?? []).map((l) => `${l.parameter.assetId}|${l.parameter.parameterKey}`),
  ...(pending.settings ?? []).map((s) => `${s.assetId}|${s.settingKey}`),
  ...(pending.specifications ?? []).map((s) => `${s.assetId}|${s.fieldKey}`),
]);

let created = 0, skipped = 0, failed = 0;
const step = async (assetId, key, label, send) => {
  if (waiting.has(`${assetId}|${key}`)) { skipped++; console.log(`  skipped ${label.padEnd(8)} ${key} (already awaiting approval)`); return; }
  const r = await send();
  if (r.ok) { created++; console.log(`  ${label.padEnd(8)} ${key}`); }
  else { failed++; console.log(`  FAILED  ${label.padEnd(8)} ${key}: ${r.status} ${why(r)}`); }
};

for (const [type, plan] of Object.entries(PLAN)) {
  const asset = env[`DEV_APPROVALS_${type}`] ? assets.find((a) => a.id === env[`DEV_APPROVALS_${type}`]) : assets.find((a) => a.equipmentType === type);
  if (!asset) { console.log(`No ${type} asset in the local tenant: skipped (create one on the Facilities page).`); continue; }
  console.log(`${type}: ${asset.name} (${asset.assetTag})`);
  for (const parameterKey of plan.limits) {
    const f = fixtureFor('limit', parameterKey);
    await step(asset.id, parameterKey, 'limits', () => call('POST', `/assets/${asset.id}/limit-sets`, { parameterKey, unit: f.unit, values: f.values, rationale: `${FIXTURE_LABEL} Demo proposal for the approvals page.`, sourceReferenceIds: [ref.id] }));
  }
  for (const settingKey of plan.settings) {
    const f = fixtureFor('setting', settingKey);
    await step(asset.id, settingKey, 'setting', () => call('POST', `/assets/${asset.id}/settings`, { settingKey, value: f.value, unit: f.unit, rationale: `${FIXTURE_LABEL} Demo proposal for the approvals page.`, sourceReferenceIds: [ref.id] }));
  }
  for (const fieldKey of plan.specs) {
    const f = fixtureFor('spec', fieldKey);
    await step(asset.id, fieldKey, 'OEM', () => call('POST', `/assets/${asset.id}/specifications`, { fieldKey, value: f.value, unit: f.unit, sourceReferenceId: ref.id }));
  }
}
console.log(`\n${created} proposed, ${skipped} skipped, ${failed} failed. Sign in as another HVAC engineer (e.g. engineer.b@mep.local) to approve or reject them.`);
if (failed) process.exit(1);
