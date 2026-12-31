// Sample organisations for the LOCAL portal (ADR-101): 4 organisations, 3 facilities (branches)
// each, one building with two areas per facility, and 6 equipment units per facility, created
// through the API as the local system administrator (scripts/dev-seed.mjs creates that user).
//
// Each facility gets an FSM customer id (the FSM sandbox customer is created by pnpm seed:activity)
// and each unit a commissioning date one to three years ago, so time-based rules have a start.
// The names are illustrative sample data, not real organisations. Nothing here is an engineering
// value: equipment starts with empty limits and settings, monitoring off, exactly as a new unit
// does, until engineers enter and approve values (pnpm seed:approvals proposes test values).
// Refuses anything but localhost. Idempotent: what already exists (by code or tag) is kept.
import { randomUUID } from 'node:crypto';
import { existsSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
if (existsSync(path.join(root, '.env'))) process.loadEnvFile(path.join(root, '.env'));
const env = process.env;
const SUPA = env.SUPABASE_URL ?? env.NEXT_PUBLIC_SUPABASE_URL;
const ANON = env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY ?? env.NEXT_PUBLIC_SUPABASE_ANON_KEY ?? env.SUPABASE_PUBLISHABLE_KEY;
const GATEWAY = env.API_GATEWAY_URL ?? 'http://127.0.0.1:4000';
const ADMIN = env.DEV_ORGS_AUTHOR ?? 'admin@mep.local';
const TZ = env.DEV_ORGS_TIMEZONE ?? 'Asia/Colombo';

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
  body: JSON.stringify({ email: ADMIN, password: env.DEV_USER_PASSWORD }),
}).then((r) => r.json());
if (!login.access_token) {
  console.error(`Could not sign in as ${ADMIN} (run pnpm seed:dev first).`);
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
const why = (r) => (typeof r.body === 'object' && r.body ? [r.body.message].flat().join('; ') : String(r.body)).slice(0, 200);
const must = (r, what) => { if (!r.ok) { console.error(`${what}: ${r.status} ${why(r)}`); process.exit(1); } return r.body; };

// ------------------------------------------------------------------ sample data

const AHU = (fan_drive = 'BELT', fan_speed_control = 'VFD', heating = 'NONE') => ({ type: 'AHU', configuration: { fan_drive, fan_speed_control, heating, airflow_measurement: 'NONE' } });
const PUMP = (speed_control = 'VFD', bearing_lubrication = 'GREASE') => ({ type: 'CHW_PUMP', configuration: { speed_control, bearing_lubrication, suction_fitting: 'STRAINER', flow_measurement: 'NONE' } });

/** One facility: two areas, six units (four AHUs serving the areas, two chilled-water pumps). */
const site = (code, name, facilityType, areas, units) => ({ code, name, facilityType, areas, units });
const unit = (tag, name, kind, area, criticality = 'MEDIUM') => ({ tag, name, ...kind, area, criticality });

const ORGS = [
  {
    code: 'FMP', name: 'Food Manufacturing Plant', sector: 'Food manufacturing',
    description: 'Sample organisation: processing and packing plants (illustrative data).',
    profile: { industry: 'Food manufacturing', operatingModel: 'Two shifts, Mon–Sat', criticality: 'HIGH' },
    sites: [
      site('FMP-KTN', 'Katunayake Processing Plant', 'Factory', [['PROC', 'Processing hall', 'PRODUCTION'], ['PACK', 'Packing hall', 'PRODUCTION']], [
        unit('FMP-KTN-AHU-01', 'AHU-01 Processing hall', AHU(), 'PROC', 'HIGH'), unit('FMP-KTN-AHU-02', 'AHU-02 Processing hall', AHU('DIRECT', 'EC'), 'PROC', 'HIGH'),
        unit('FMP-KTN-AHU-03', 'AHU-03 Packing hall', AHU(), 'PACK'), unit('FMP-KTN-AHU-04', 'AHU-04 Packing hall', AHU('DIRECT', 'EC'), 'PACK'),
        unit('FMP-KTN-CHWP-01', 'CHWP-01 Primary pump', PUMP(), null, 'HIGH'), unit('FMP-KTN-CHWP-02', 'CHWP-02 Standby pump', PUMP('FIXED'), null),
      ]),
      site('FMP-HOR', 'Horana Bakery Plant', 'Factory', [['BAKE', 'Baking line', 'PRODUCTION'], ['COOL', 'Cooling and wrapping room', 'PRODUCTION']], [
        unit('FMP-HOR-AHU-01', 'AHU-01 Baking line', AHU('BELT', 'VFD'), 'BAKE'), unit('FMP-HOR-AHU-02', 'AHU-02 Baking line', AHU('BELT', 'FIXED'), 'BAKE'),
        unit('FMP-HOR-AHU-03', 'AHU-03 Cooling room', AHU('DIRECT', 'EC'), 'COOL', 'HIGH'), unit('FMP-HOR-AHU-04', 'AHU-04 Wrapping room', AHU(), 'COOL'),
        unit('FMP-HOR-CHWP-01', 'CHWP-01 Primary pump', PUMP(), null), unit('FMP-HOR-CHWP-02', 'CHWP-02 Standby pump', PUMP('FIXED', 'OIL'), null),
      ]),
      site('FMP-BIY', 'Biyagama Beverage Plant', 'Factory', [['BLND', 'Blending room', 'PRODUCTION'], ['BOTL', 'Bottling hall', 'PRODUCTION']], [
        unit('FMP-BIY-AHU-01', 'AHU-01 Blending room', AHU(), 'BLND', 'HIGH'), unit('FMP-BIY-AHU-02', 'AHU-02 Blending room', AHU('DIRECT', 'EC'), 'BLND'),
        unit('FMP-BIY-AHU-03', 'AHU-03 Bottling hall', AHU(), 'BOTL'), unit('FMP-BIY-AHU-04', 'AHU-04 Bottling hall', AHU('BELT', 'FIXED'), 'BOTL'),
        unit('FMP-BIY-CHWP-01', 'CHWP-01 Process cooling pump', PUMP(), null, 'HIGH'), unit('FMP-BIY-CHWP-02', 'CHWP-02 Comfort cooling pump', PUMP('FIXED'), null),
      ]),
    ],
  },
  {
    code: 'FBW', name: 'Food & Beverage Warehouse', sector: 'Food & beverage distribution',
    description: 'Sample organisation: ambient and chilled distribution warehouses (illustrative data).',
    profile: { industry: 'Food & beverage distribution', operatingModel: '24/7 operation', criticality: 'HIGH' },
    sites: [
      site('FBW-WAT', 'Wattala Distribution Centre', 'Warehouse', [['AMB', 'Ambient storage', 'STORAGE'], ['DOCK', 'Loading docks', 'LOGISTICS']], [
        unit('FBW-WAT-AHU-01', 'AHU-01 Ambient storage', AHU(), 'AMB', 'HIGH'), unit('FBW-WAT-AHU-02', 'AHU-02 Ambient storage', AHU(), 'AMB', 'HIGH'),
        unit('FBW-WAT-AHU-03', 'AHU-03 Loading docks', AHU('BELT', 'FIXED'), 'DOCK', 'LOW'), unit('FBW-WAT-AHU-04', 'AHU-04 Dispatch office', AHU('DIRECT', 'EC'), 'DOCK', 'LOW'),
        unit('FBW-WAT-CHWP-01', 'CHWP-01 Primary pump', PUMP(), null, 'HIGH'), unit('FBW-WAT-CHWP-02', 'CHWP-02 Standby pump', PUMP(), null),
      ]),
      site('FBW-KAD', 'Kadawatha Chilled Store', 'Warehouse', [['CHIL', 'Chilled storage', 'STORAGE'], ['PICK', 'Picking area', 'LOGISTICS']], [
        unit('FBW-KAD-AHU-01', 'AHU-01 Chilled storage', AHU('DIRECT', 'EC'), 'CHIL', 'CRITICAL'), unit('FBW-KAD-AHU-02', 'AHU-02 Chilled storage', AHU('DIRECT', 'EC'), 'CHIL', 'CRITICAL'),
        unit('FBW-KAD-AHU-03', 'AHU-03 Picking area', AHU(), 'PICK'), unit('FBW-KAD-AHU-04', 'AHU-04 Picking area', AHU(), 'PICK'),
        unit('FBW-KAD-CHWP-01', 'CHWP-01 Primary pump', PUMP(), null, 'CRITICAL'), unit('FBW-KAD-CHWP-02', 'CHWP-02 Standby pump', PUMP(), null, 'HIGH'),
      ]),
      site('FBW-GAL', 'Galle Regional Warehouse', 'Warehouse', [['AMB', 'Ambient storage', 'STORAGE'], ['OFF', 'Warehouse office', 'OFFICE']], [
        unit('FBW-GAL-AHU-01', 'AHU-01 Ambient storage', AHU(), 'AMB'), unit('FBW-GAL-AHU-02', 'AHU-02 Ambient storage', AHU('BELT', 'FIXED'), 'AMB'),
        unit('FBW-GAL-AHU-03', 'AHU-03 Ambient storage', AHU(), 'AMB'), unit('FBW-GAL-AHU-04', 'AHU-04 Warehouse office', AHU('DIRECT', 'EC'), 'OFF', 'LOW'),
        unit('FBW-GAL-CHWP-01', 'CHWP-01 Primary pump', PUMP(), null), unit('FBW-GAL-CHWP-02', 'CHWP-02 Standby pump', PUMP('FIXED'), null),
      ]),
    ],
  },
  {
    code: 'SMK', name: 'Supermarket', sector: 'Retail',
    description: 'Sample organisation: a supermarket chain with three stores (illustrative data).',
    profile: { industry: 'Food retail', operatingModel: '7 days, 8:00–22:00', criticality: 'MEDIUM' },
    sites: [
      site('SMK-COL', 'Colombo 07 Store', 'Shopping centre', [['FLOOR', 'Sales floor', 'RETAIL'], ['BACK', 'Back-of-house store', 'STORAGE']], [
        unit('SMK-COL-AHU-01', 'AHU-01 Sales floor', AHU(), 'FLOOR'), unit('SMK-COL-AHU-02', 'AHU-02 Sales floor', AHU(), 'FLOOR'),
        unit('SMK-COL-AHU-03', 'AHU-03 Fresh produce aisle', AHU('DIRECT', 'EC'), 'FLOOR', 'HIGH'), unit('SMK-COL-AHU-04', 'AHU-04 Back-of-house store', AHU('BELT', 'FIXED'), 'BACK'),
        unit('SMK-COL-CHWP-01', 'CHWP-01 Primary pump', PUMP(), null), unit('SMK-COL-CHWP-02', 'CHWP-02 Standby pump', PUMP('FIXED'), null),
      ]),
      site('SMK-NUG', 'Nugegoda Store', 'Shopping centre', [['FLOOR', 'Sales floor', 'RETAIL'], ['BACK', 'Back-of-house store', 'STORAGE']], [
        unit('SMK-NUG-AHU-01', 'AHU-01 Sales floor', AHU(), 'FLOOR'), unit('SMK-NUG-AHU-02', 'AHU-02 Sales floor', AHU('DIRECT', 'EC'), 'FLOOR'),
        unit('SMK-NUG-AHU-03', 'AHU-03 Checkout area', AHU(), 'FLOOR'), unit('SMK-NUG-AHU-04', 'AHU-04 Back-of-house store', AHU('BELT', 'FIXED'), 'BACK', 'LOW'),
        unit('SMK-NUG-CHWP-01', 'CHWP-01 Primary pump', PUMP(), null), unit('SMK-NUG-CHWP-02', 'CHWP-02 Standby pump', PUMP('FIXED'), null),
      ]),
      site('SMK-KAN', 'Kandy City Store', 'Shopping centre', [['FLOOR', 'Sales floor', 'RETAIL'], ['BACK', 'Back-of-house store', 'STORAGE']], [
        unit('SMK-KAN-AHU-01', 'AHU-01 Sales floor', AHU(), 'FLOOR'), unit('SMK-KAN-AHU-02', 'AHU-02 Sales floor', AHU(), 'FLOOR'),
        unit('SMK-KAN-AHU-03', 'AHU-03 Food court', AHU('DIRECT', 'EC', 'NONE'), 'FLOOR'), unit('SMK-KAN-AHU-04', 'AHU-04 Back-of-house store', AHU('BELT', 'FIXED'), 'BACK', 'LOW'),
        unit('SMK-KAN-CHWP-01', 'CHWP-01 Primary pump', PUMP(), null), unit('SMK-KAN-CHWP-02', 'CHWP-02 Standby pump', PUMP('FIXED'), null),
      ]),
    ],
  },
  {
    code: 'HSP', name: 'Hospital', sector: 'Healthcare',
    description: 'Sample organisation: a hospital group with a main hospital and two branches (illustrative data).',
    profile: { industry: 'Healthcare', operatingModel: '24/7 operation', criticality: 'CRITICAL' },
    sites: [
      site('HSP-COL', 'Colombo Main Hospital', 'Hospital', [['OT', 'Operating theatres', 'CLINICAL'], ['WARD', 'General wards', 'CLINICAL']], [
        unit('HSP-COL-AHU-01', 'AHU-01 Operating theatre 1', AHU('DIRECT', 'EC', 'HOT_WATER'), 'OT', 'CRITICAL'), unit('HSP-COL-AHU-02', 'AHU-02 Operating theatre 2', AHU('DIRECT', 'EC', 'HOT_WATER'), 'OT', 'CRITICAL'),
        unit('HSP-COL-AHU-03', 'AHU-03 General wards', AHU(), 'WARD', 'HIGH'), unit('HSP-COL-AHU-04', 'AHU-04 General wards', AHU(), 'WARD', 'HIGH'),
        unit('HSP-COL-CHWP-01', 'CHWP-01 Primary pump', PUMP(), null, 'CRITICAL'), unit('HSP-COL-CHWP-02', 'CHWP-02 Standby pump', PUMP(), null, 'CRITICAL'),
      ]),
      site('HSP-NEG', 'Negombo Branch Hospital', 'Hospital', [['ICU', 'Intensive care unit', 'CLINICAL'], ['OPD', 'Outpatient department', 'CLINICAL']], [
        unit('HSP-NEG-AHU-01', 'AHU-01 Intensive care unit', AHU('DIRECT', 'EC', 'HOT_WATER'), 'ICU', 'CRITICAL'), unit('HSP-NEG-AHU-02', 'AHU-02 Intensive care unit', AHU('DIRECT', 'EC', 'HOT_WATER'), 'ICU', 'CRITICAL'),
        unit('HSP-NEG-AHU-03', 'AHU-03 Outpatient department', AHU(), 'OPD'), unit('HSP-NEG-AHU-04', 'AHU-04 Outpatient department', AHU(), 'OPD'),
        unit('HSP-NEG-CHWP-01', 'CHWP-01 Primary pump', PUMP(), null, 'CRITICAL'), unit('HSP-NEG-CHWP-02', 'CHWP-02 Standby pump', PUMP(), null, 'HIGH'),
      ]),
      site('HSP-KUR', 'Kurunegala Branch Hospital', 'Hospital', [['WARD', 'General wards', 'CLINICAL'], ['LAB', 'Laboratory', 'LABORATORY']], [
        unit('HSP-KUR-AHU-01', 'AHU-01 General wards', AHU(), 'WARD', 'HIGH'), unit('HSP-KUR-AHU-02', 'AHU-02 General wards', AHU(), 'WARD', 'HIGH'),
        unit('HSP-KUR-AHU-03', 'AHU-03 Laboratory', AHU('DIRECT', 'EC'), 'LAB', 'HIGH'), unit('HSP-KUR-AHU-04', 'AHU-04 Pharmacy store', AHU('DIRECT', 'EC'), 'LAB', 'HIGH'),
        unit('HSP-KUR-CHWP-01', 'CHWP-01 Primary pump', PUMP(), null, 'HIGH'), unit('HSP-KUR-CHWP-02', 'CHWP-02 Standby pump', PUMP('FIXED'), null),
      ]),
    ],
  },
];

// ------------------------------------------------------------------ create

const templates = must(await call('GET', '/templates'), 'list templates');
const templateFor = (type) => {
  const t = (Array.isArray(templates) ? templates : templates.items).find((x) => x.equipmentType === type && x.scope === 'PLATFORM');
  if (!t) { console.error(`No platform template for ${type}`); process.exit(1); }
  return t;
};
const orgList = must(await call('GET', '/organizations'), 'list organizations');
const facilities = must(await call('GET', '/facilities'), 'list facilities');
const assets = must(await call('GET', '/assets'), 'list assets');
const haveOrg = new Map(orgList.organizations.map((o) => [o.code, o]));
const haveSite = new Map(facilities.map((f) => [f.code, f]));
const haveTag = new Set(assets.map((a) => a.assetTag));

const tally = { organizations: 0, facilities: 0, buildings: 0, areas: 0, equipment: 0, links: 0 };
for (const o of ORGS) {
  let org = haveOrg.get(o.code);
  if (!org) {
    org = must(await call('POST', '/organizations', { code: o.code, name: o.name, sector: o.sector, description: o.description }), `organization ${o.code}`);
    tally.organizations++;
  }
  console.log(`${o.name} (${o.code})`);
  for (const s of o.sites) {
    let f = haveSite.get(s.code);
    if (f && f.organizationId !== org.id) { console.log(`  skipped ${s.code}: it exists in another organization`); continue; }
    if (!f) {
      f = must(await call('POST', '/facilities', { organizationId: org.id, code: s.code, name: s.name, timezone: TZ, facilityType: s.facilityType, customerId: randomUUID() }), `facility ${s.code}`);
      must(await call('POST', `/facilities/${f.id}/profile`, { ...o.profile, facilityType: s.facilityType, reason: 'Sample data (local development seed)' }), `profile ${s.code}`);
      tally.facilities++;
    }
    const detail = must(await call('GET', `/facilities/${f.id}`), `facility ${s.code}`);
    let building = detail.buildings.find((b) => b.code === 'MAIN');
    if (!building) {
      building = must(await call('POST', `/facilities/${f.id}/buildings`, { code: 'MAIN', name: 'Main building', buildingType: s.facilityType.toUpperCase().replaceAll(' ', '_') }), `building ${s.code}`);
      tally.buildings++;
    }
    const existingAreas = must(await call('GET', `/areas?buildingId=${building.id}`), `areas ${s.code}`);
    const areaId = new Map((Array.isArray(existingAreas) ? existingAreas : existingAreas.items ?? []).map((a) => [a.code, a.id]));
    for (const [code, name, areaType] of s.areas) {
      if (areaId.has(code)) continue;
      const a = must(await call('POST', `/buildings/${building.id}/areas`, { code, name, areaType, reason: 'Sample data (local development seed)' }), `area ${s.code}/${code}`);
      areaId.set(code, a.id ?? a.area?.id);
      tally.areas++;
    }
    for (const [n, u] of s.units.entries()) {
      if (haveTag.has(u.tag)) continue;
      const commissionedAt = new Date(Date.now() - (400 + 137 * n + 61 * o.sites.indexOf(s)) * 86_400_000).toISOString();
      const t = templateFor(u.type);
      const r = await call('POST', '/assets', {
        facilityId: f.id, buildingId: building.id, fsmEquipmentId: `SAMPLE-${u.tag}`, assetTag: u.tag, name: u.name,
        templateKey: t.templateKey, templateVersion: t.versions[0].version, configuration: u.configuration, criticality: u.criticality, commissionedAt,
      });
      if (!r.ok) { console.log(`  FAILED ${u.tag}: ${r.status} ${why(r)}`); continue; }
      tally.equipment++;
      const assetId = r.body.asset?.id ?? r.body.id;
      if (u.area && areaId.get(u.area)) {
        const l = await call('POST', `/assets/${assetId}/areas`, { areaId: areaId.get(u.area), serviceType: 'VENTILATION', role: 'PRIMARY', coverage: 'PARTIAL', notes: 'Sample data (local development seed)' });
        if (l.ok) tally.links++; else console.log(`  (area link ${u.tag}: ${l.status} ${why(l)})`);
      }
    }
    console.log(`  ${s.code.padEnd(8)} ${s.name}`);
  }
}
console.log(`\nCreated ${Object.entries(tally).map(([k, v]) => `${v} ${k}`).join(', ')}. Sample data only: no limits, settings or approvals.`);
