// Scenario 21 (Phase 6 brief: security validation, tenant isolation): a user of a second local
// tenant (scripts/dev-seed.mjs, other.admin@other.local, every role) tries to read and change the
// first tenant's resources through the API, by their real ids. Every attempt must fail as "not
// found" (the id is not disclosed as existing) and no list may show the first tenant's rows.
// Needs `pnpm seed:dev` after Phase 6 (it creates the second-tenant user) and earlier scenarios
// to have created data in the first tenant.
import { AS, AST, MON, clientFor, db, msg, ok } from './lib.mjs';
import { OA, TEL } from './phase6.mjs';

export const title = 'Scenario 21 (Phase 6): a second tenant cannot reach the first tenant through the API';

const one = async (sql, ...p) => (await db.rows(sql, ...p))[0] ?? null;
const denied = (r) => r.status === 404 || r.status === 403;

export async function run({ actors, report: t }) {
  const { S } = actors;
  const company = S.companyId;
  let O;
  try { O = await clientFor('other.admin@other.local'); } catch (e) { throw new Error(`second-tenant user missing (run pnpm seed:dev): ${e.message}`); }
  t.must(!!O.companyId && O.companyId !== company, 'the second user belongs to another tenant', `${O.companyId} vs ${company}`);

  const ids = {
    asset: await one(`SELECT id, facility_id "facilityId" FROM assets WHERE company_id = $1 ORDER BY created_at DESC LIMIT 1`, company),
    record: await one(`SELECT id FROM assurance_records WHERE company_id = $1 ORDER BY created_at DESC LIMIT 1`, company),
    recommendation: await one(`SELECT id FROM maintenance_recommendations WHERE company_id = $1 ORDER BY proposed_at DESC LIMIT 1`, company),
    anomaly: await one(`SELECT id FROM anomalies WHERE company_id = $1 ORDER BY created_at DESC LIMIT 1`, company),
    gateway: await one(`SELECT id, serial_number serial FROM gateways WHERE company_id = $1 ORDER BY created_at DESC LIMIT 1`, company),
    dataPoint: await one(`SELECT id FROM data_points WHERE company_id = $1 ORDER BY created_at DESC LIMIT 1`, company),
    commissioning: await one(`SELECT id FROM sensor_commissioning_records WHERE company_id = $1 ORDER BY performed_at DESC LIMIT 1`, company),
    pilot: await one(`SELECT id FROM pilot_deployments WHERE company_id = $1 ORDER BY created_at DESC LIMIT 1`, company),
    review: await one(`SELECT id FROM pilot_commissioning_reviews WHERE company_id = $1 ORDER BY prepared_at DESC LIMIT 1`, company),
    run: await one(`SELECT id FROM validation_runs WHERE company_id = $1 AND status = 'PASSED' ORDER BY created_at DESC LIMIT 1`, company),
    defect: await one(`SELECT id FROM defects WHERE company_id = $1 ORDER BY created_at DESC LIMIT 1`, company),
  };
  const missing = Object.entries(ids).filter(([, v]) => !v).map(([k]) => k);
  t.must(missing.length === 0, 'the first tenant has data of every kind to probe (earlier scenarios ran)', missing.join(', ') || 'all present');

  t.step('1. Reads by id are refused as not found');
  const reads = [
    ['asset', `${AST}/assets/${ids.asset.id}`], ['facility', `${AST}/facilities/${ids.asset.facilityId}`],
    ['assurance record', `${AS}/records/${ids.record.id}`], ['outcome view', `${OA}/records/${ids.record.id}`],
    ['recommendation', `${AS}/recommendations/${ids.recommendation.id}`], ['anomaly', `${MON}/anomalies/${ids.anomaly.id}`],
    ['gateway', `${TEL}/gateways/${ids.gateway.id}`], ['commissioning record', `${TEL}/commissioning/${ids.commissioning.id}`],
    ['pilot', `${AS}/pilots/${ids.pilot.id}`], ['pilot checklist', `${AS}/pilots/${ids.pilot.id}/checklist`], ['pilot KPIs', `${AS}/pilots/${ids.pilot.id}/kpis`],
    ['validation run', `${AS}/validation-runs/${ids.run.id}`], ['defect', `${AS}/defects/${ids.defect.id}`],
  ];
  for (const [what, path] of reads) {
    const r = await O('GET', path);
    t.check(denied(r), `the ${what} of the first tenant is not readable`, `${r.status}${r.status < 300 ? ` ${JSON.stringify(r.body).slice(0, 80)}` : ''}`);
  }

  t.step('2. Writes by id are refused');
  const writes = [
    ['verify a commissioning record', `${TEL}/commissioning/${ids.commissioning.id}/verify`, { decision: 'REJECTED', comment: 'Scenario 21: cross-tenant attempt' }],
    ['commission a data point', `${TEL}/data-points/${ids.dataPoint.id}/commissioning`, { windowSeconds: 30, evidence: [] }],
    ['change data-point details', `${TEL}/data-points/${ids.dataPoint.id}/details`, { installationLocation: 'Scenario 21 cross-tenant' }],
    ['prepare a pilot review', `${AS}/pilots/${ids.pilot.id}/commissioning-reviews`, { note: 'Scenario 21' }],
    ['decide a pilot review', `${AS}/commissioning-reviews/${ids.review.id}/decision`, { decision: 'REJECTED', comment: 'Scenario 21: cross-tenant attempt' }],
    ['activate a pilot', `${AS}/pilots/${ids.pilot.id}/activate`, { status: 'ACTIVE', reason: 'Scenario 21: cross-tenant attempt' }],
    ['snapshot pilot KPIs', `${AS}/pilots/${ids.pilot.id}/kpi-snapshots`, { from: new Date(Date.now() - 86_400_000).toISOString(), to: new Date().toISOString() }],
    ['move a defect', `${AS}/defects/${ids.defect.id}/transition`, { status: 'OPEN', comment: 'Scenario 21' }],
    ['record a run on the pilot', `${AS}/validation-runs`, { pilotId: ids.pilot.id, suite: 'scenarios', scenarioKey: 's21-x', title: 'Scenario 21 cross-tenant run', dataClassification: 'SIMULATED', passed: 1, failed: 0, checks: [{ name: 'x', ok: true }], startedAt: new Date().toISOString(), finishedAt: new Date().toISOString() }],
    ['create a pilot on the facility', `${AS}/pilots`, { code: `X21-${Date.now().toString(36).toUpperCase()}`, name: 'Scenario 21 cross-tenant pilot', kind: 'VALIDATION', dataClassification: 'SIMULATED', facilityId: ids.asset.facilityId, assetIds: [ids.asset.id] }],
  ];
  for (const [what, path, body] of writes) {
    const r = await O('POST', path, body);
    t.check(r.status === 404 || r.status === 403 || (r.status === 400 && /not found/i.test(msg(r))), `cannot ${what} of the first tenant`, `${r.status} ${msg(r).slice(0, 100)}`);
  }

  t.step('3. A defect of the second tenant cannot be verified with the first tenant\'s passed run');
  let r = await O('POST', `${AS}/defects`, { title: 'Scenario 21 test defect', description: 'Second-tenant defect for the isolation scenario (test record).', severity: 'LOW', category: 'SECURITY_TENANT_ISOLATION' });
  t.must(r.status === 201, 'the second tenant reports its own defect', ok(r) ? `#${r.body.number}` : msg(r));
  const def = r.body;
  r = await O('POST', `${AS}/defects/${def.id}/transition`, { status: 'RESOLVED', resolution: 'Scenario 21: nothing to fix (test record)', comment: 'Scenario 21' });
  t.check(ok(r), 'and resolves it', ok(r) ? '' : msg(r));
  r = await O('POST', `${AS}/defects/${def.id}/transition`, { status: 'VERIFIED', retestRunId: ids.run.id, comment: 'Scenario 21: borrowed run' });
  t.check(r.status === 404 || r.status === 400, 'the first tenant\'s passed run is not found for it', `${r.status} ${msg(r)}`);

  t.step('4. Lists show only the second tenant');
  const lists = [
    ['assets', `${AST}/assets`], ['pilots', `${AS}/pilots`], ['defects', `${AS}/defects`], ['validation runs', `${AS}/validation-runs`],
    ['commissioning records', `${TEL}/commissioning`], ['gateways', `${TEL}/gateways`], ['anomalies', `${MON}/anomalies`], ['records', `${AS}/records`],
  ];
  const firstIds = new Set(Object.values(ids).map((v) => v.id));
  for (const [what, path] of lists) {
    r = await O('GET', path);
    const rows = Array.isArray(r.body) ? r.body : Array.isArray(r.body?.items) ? r.body.items : null;
    const leaked = rows ? rows.filter((x) => firstIds.has(x.id) || (x.companyId && x.companyId !== O.companyId)) : null;
    t.check(r.status === 200 && rows !== null && leaked.length === 0, `the ${what} list holds nothing of the first tenant`, `${r.status} ${rows ? `${rows.length} row(s), ${leaked.length} leaked` : JSON.stringify(r.body).slice(0, 80)}`);
  }
  r = await O('GET', `${AS}/integration-health`);
  t.check(r.status === 200 && !JSON.stringify(r.body).includes(ids.gateway.serial), 'integration health of the second tenant does not name the first tenant\'s gateways', `${r.status} ${r.body?.status}`);
  r = await O('GET', `${AS}/validation-runs/summary`);
  t.check(r.status === 200 && !(r.body?.scenarios ?? []).some((x) => firstIds.has(x.id)), 'the validation summary of the second tenant holds none of the first tenant\'s runs', `${r.body?.scenarios?.length ?? 0} scenario(s)`);
}
