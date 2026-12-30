// Scenario 20 (Phase 6 brief: IoT commissioning, engineering commissioning checklist, pilot KPIs,
// validation runs and the defect register). A SIMULATED validation deployment over one AHU: its
// sensors are commissioned against reference readings (test values) and verified by a second
// person, the asset is linked to the area it serves, the checklist is reviewed by one engineer and
// approved by another, the pilot is activated, KPIs are computed and snapshotted, and a defect is
// taken from OPEN to VERIFIED with a passed retest run. Nothing here is site equipment or pilot
// performance: every value is local test data and every record is classified SIMULATED.
import { createHash } from 'node:crypto';
import { createRequire } from 'node:module';
import { AS, AST, db, msg, ok, sleep, stamp } from './lib.mjs';
import { LABEL } from './phase4.mjs';
import { TEL, commissionPoint, recordRun } from './phase6.mjs';
import { ahuFilterSetup } from './s6-ahu-filter-condition.mjs';

export const title = 'Scenario 20 (Phase 6): sensor commissioning, pilot sign-off and activation, KPIs, validation runs, defects';
const { canonicalJson } = createRequire(import.meta.url)('../../packages/assurance-contracts');
const OTHER_TENANT = '00000000-0000-4000-8000-0000000000ff';

const blockingOpen = (c) => (c?.items ?? []).filter((i) => i.blocking && i.status !== 'PASS');
const keysOf = (items) => items.map((i) => i.key);

export async function run({ actors, report: t, source }) {
  const { A, B, S, T, M } = actors;
  const startedAt = new Date();
  const s = stamp();
  let rig = null;
  try {
    t.step('Setup: a monitored AHU with approved values, the scenario rule and live test telemetry');
    const setup = await ahuFilterSetup(actors, source, { tagPrefix: 'SCN20-AHU', name: 'Scenario 20 air handling unit', criticality: 'MEDIUM' });
    rig = setup.rig;
    const { assetId, tag, facility } = setup;
    // Normal operation (test values): fan running at 45 Hz, final filter at about 130 Pa.
    rig.run(() => ({ 'ahu.supply_fan.run_status': true, 'ahu.supply_fan.output_frequency': 45, 'ahu.final_filter.dp': 129 + Math.round(Math.random() * 2) }));

    t.step('1. A pilot deployment is created (classification is enforced)');
    let r = await M('POST', `${AS}/pilots`, { code: `DEMO-${s}`.slice(0, 40), name: 'Scenario 20 demonstration', kind: 'DEMONSTRATION', dataClassification: 'ACTUAL', facilityId: facility.id, assetIds: [assetId] });
    t.check(r.status === 400, 'a DEMONSTRATION deployment cannot be classified ACTUAL', `${r.status} ${msg(r)}`);
    r = await T('POST', `${AS}/pilots`, { code: `VAL-T-${s}`.slice(0, 40), name: 'Scenario 20 by a technician', kind: 'VALIDATION', dataClassification: 'SIMULATED', facilityId: facility.id, assetIds: [assetId] });
    t.check(r.status === 403, 'a technician cannot create a deployment', `${r.status}`);
    r = await M('POST', `${AS}/pilots`, {
      code: `VAL-${s}`.slice(0, 40), name: 'Scenario 20 validation deployment (SIMULATED, local test data)', kind: 'VALIDATION', dataClassification: 'SIMULATED',
      facilityId: facility.id, assetIds: [assetId], objectives: 'Exercise commissioning, sign-off, activation and KPIs on test telemetry. Not a site pilot.',
    });
    t.must(r.status === 201 && r.body.status === 'PLANNING', 'the facility manager creates a SIMULATED validation deployment (PLANNING)', ok(r) ? r.body.code : msg(r));
    const pilot = r.body;

    t.step('2. The checklist before commissioning shows what blocks the pilot');
    let c = (await A('GET', `${AS}/pilots/${pilot.id}/checklist`)).body;
    const before = keysOf(blockingOpen(c));
    t.check(before.includes('SENSORS_COMMISSIONED'), 'uncommissioned sensors are a blocking gap', before.join(', '));
    t.check(before.includes('AREAS_SERVED'), 'an asset serving no area is a blocking gap', before.join(', '));
    t.check(c.blockingGaps === before.length && /^[0-9a-f]{64}$/.test(c.sha256 ?? ''), 'the checklist counts its blocking gaps and carries a SHA-256 of what was checked', `${c.blockingGaps}`);
    r = await M('POST', `${AS}/pilots/${pilot.id}/activate`, { status: 'ACTIVE', reason: 'Scenario 20: try to activate before commissioning' });
    t.check(r.status === 409, 'the pilot cannot be activated before a commissioning review', `${r.status} ${msg(r)}`);
    r = await M('POST', `${AS}/pilots/${pilot.id}/status`, { status: 'ACTIVE', reason: 'Scenario 20: try to bypass the activation check' });
    t.check(r.status === 400, 'ACTIVE cannot be set through the status route', `${r.status}`);
    r = await A('POST', `${AS}/pilots/${pilot.id}/commissioning-reviews`, { note: 'Scenario 20: review with gaps open' });
    t.check(r.status === 201 && r.body.blockingGaps > 0, 'a review prepared with gaps open records them', ok(r) ? `${r.body.blockingGaps} gap(s)` : msg(r));
    const gapReview = r.body;
    r = await B('POST', `${AS}/commissioning-reviews/${gapReview.id}/decision`, { decision: 'APPROVED', comment: 'Scenario 20: try to approve with gaps' });
    t.check(r.status === 409, 'a checklist with a blocking gap cannot be approved', `${r.status} ${msg(r)}`);

    t.step('3. Sensor commissioning (reference readings are test values)');
    const dp = rig.dataPoints['ahu.final_filter.dp'];
    const freq = rig.dataPoints['ahu.supply_fan.output_frequency'];
    const run = rig.dataPoints['ahu.supply_fan.run_status'];
    await sleep(9000); // a few readings (every 3 s) in the 30 s commissioning window
    const bad = await commissionPoint({ S, T }, { dataPointId: dp, gatewayId: rig.gatewayId, label: `${s}-dp-bad`, unit: 'Pa', reference: { value: 300 }, range: [0, 1000], location: 'AHU final filter, across the bank (test)', measurementType: 'differential pressure' });
    t.check(ok(bad.record) && bad.record.body.result === 'FAILED', 'a reference reading far from the telemetry fails the reference check', ok(bad.record) ? (bad.record.body.checks ?? []).find((x) => x.key === 'REFERENCE_CHECK')?.detail : msg(bad.record));
    r = await S('POST', `${TEL}/commissioning/${bad.record.body.id}/verify`, { decision: 'ACCEPTED' });
    t.check(r.status === 400, 'a failed commissioning cannot be accepted', `${r.status} ${msg(r)}`);
    r = await T('POST', `${TEL}/commissioning/${bad.record.body.id}/verify`, { decision: 'REJECTED', comment: 'Scenario 20: performer tries to decide' });
    t.check(r.status === 403, 'the technician who performed it cannot decide it', `${r.status}`);
    r = await S('POST', `${TEL}/commissioning/${bad.record.body.id}/verify`, { decision: 'REJECTED', comment: 'Scenario 20: reference disagrees; recheck the transmitter' });
    t.check(ok(r) && r.body.verificationDecision === 'REJECTED', 'the supervisor rejects it with a comment', ok(r) ? '' : msg(r));

    // The good attempt on the same point re-uses the device the bad attempt created.
    const comm = async (dataPointId, reference, extra = {}) => {
      const rec = await T('POST', `${TEL}/data-points/${dataPointId}/commissioning`, {
        windowSeconds: 30, evidence: [{ kind: 'PHOTO', ref: `scenario://commissioning/${s}/${dataPointId}` }], notes: 'Phase 6 scenario commissioning (local test data)',
        ...(reference ? { reference: { value: reference, unit: extra.unit, measuredAt: new Date().toISOString(), instrument: { kind: 'Scenario reference instrument (test)', serialNumber: 'SCN-REF-1', calibrationValidUntil: new Date(Date.now() + 90 * 86_400_000).toISOString(), uncertainty: 1 } } } : {}),
      });
      return rec;
    };
    const good = await comm(dp, 131, { unit: 'Pa' });
    t.check(ok(good) && good.body.result === 'PASSED', 'a reference reading close to the telemetry passes (allowed difference from the stated accuracies)', ok(good) ? good.body.referenceCheck?.comparison ? `diff ${good.body.referenceCheck.comparison.difference} ≤ ${good.body.referenceCheck.comparison.allowed}` : JSON.stringify(good.body.checks).slice(0, 200) : msg(good));
    const f = await commissionPoint({ S, T }, { dataPointId: freq, gatewayId: rig.gatewayId, label: `${s}-freq`, unit: 'Hz', reference: { value: 45 }, range: [0, 60], kind: 'VFD', location: 'Supply fan drive (test)', measurementType: 'output frequency' });
    t.check(ok(f.record) && f.record.body.result === 'PASSED', 'the fan frequency point passes', ok(f.record) ? f.record.body.result : msg(f.record));
    const rs = await commissionPoint({ S, T }, { dataPointId: run, gatewayId: rig.gatewayId, label: `${s}-run`, unit: 'bool', reference: null, kind: 'BMS_CONTROLLER', location: 'Supply fan status (test)', measurementType: 'run status' });
    t.check(ok(rs.record) && rs.record.body.result === 'PASSED' && (rs.record.body.checks ?? []).find((x) => x.key === 'REFERENCE_CHECK')?.status === 'NOT_APPLICABLE', 'the run-status point passes; no numeric reference applies to a boolean', ok(rs.record) ? rs.record.body.result : msg(rs.record));
    let mid = (await S('GET', `${TEL}/assets/${assetId}/commissioning`)).body;
    t.check(mid?.summary?.awaitingVerification === 3 && mid.summary.commissioned === 0, 'passed commissioning is not "commissioned" until a second person verifies it', JSON.stringify(mid?.summary));
    for (const rec of [good, f.record, rs.record]) {
      r = await S('POST', `${TEL}/commissioning/${rec.body.id}/verify`, { decision: 'ACCEPTED', comment: 'Scenario 20: checks and evidence reviewed' });
      if (!ok(r)) t.check(false, `verify ${rec.body.id}`, msg(r));
    }
    mid = (await S('GET', `${TEL}/assets/${assetId}/commissioning`)).body;
    t.check(mid?.summary?.commissioned === 3, 'all three points are COMMISSIONED after the supervisor verifies them', JSON.stringify(mid?.summary));

    t.step('4. The asset is linked to the area it serves; what still blocks is engineering content');
    const b = await S('POST', `${AST}/facilities/${facility.id}/buildings`, { code: `B20${s}`.slice(0, 40), name: `Scenario 20 building ${s}` });
    t.must(ok(b), 'a building is added', ok(b) ? '' : msg(b));
    const area = await S('POST', `${AST}/buildings/${b.body.id}/areas`, { code: `A20-${s}`, name: `Scenario 20 area ${s}`, areaType: 'OFFICE', description: LABEL });
    t.must(ok(area), 'an area is added', ok(area) ? '' : msg(area));
    r = await S('POST', `${AST}/assets/${assetId}/areas`, { areaId: area.body.id, serviceType: 'COOLING', role: 'PRIMARY', coverage: 'FULL', notes: LABEL });
    t.must(ok(r), 'the AHU is linked to the area it serves', ok(r) ? '' : msg(r));
    c = (await A('GET', `${AS}/pilots/${pilot.id}/checklist`)).body;
    const open = blockingOpen(c);
    t.check(!keysOf(open).some((k) => ['SENSORS_COMMISSIONED', 'AREAS_SERVED', 'MONITORING_ENABLED', 'REGISTERED', 'DETECTION'].includes(k)), 'sensors, areas, monitoring, registration and detection no longer block', open.map((i) => `${i.key}: ${i.detail}`).join(' | ') || 'none');
    t.note(`checklist warnings (not blocking): ${(c.items ?? []).filter((i) => i.status === 'WARNING').map((i) => i.key).join(', ') || 'none'}`);
    // The shipped maintenance requirements are DRAFT (engineering content is never approved by the
    // harness). While they are, no procedure is issuable for a pilot and the pilot cannot start.
    const proc = open.find((i) => i.key === 'PROCEDURES');
    const contentBlocked = !!proc;
    if (contentBlocked) t.check(open.length === 1 && proc.gaps.every((g) => /requirement \S+ is (DRAFT|IN_REVIEW)/.test(g)), 'the only remaining gap is DRAFT requirement content: no procedure is issuable for a pilot until an engineer approves it', proc.gaps.map((g) => g.slice(0, 90)).join(' | '));
    else t.check(c.blockingGaps === 0, 'the checklist has no blocking gap', open.map((i) => `${i.key}: ${i.detail}`).join(' | '));

    t.step('5. Engineering sign-off (four eyes) and activation');
    r = await A('POST', `${AS}/pilots/${pilot.id}/commissioning-reviews`, { note: 'Scenario 20: review after commissioning' });
    t.must(r.status === 201 && r.body.blockingGaps === c.blockingGaps, 'engineer A prepares the commissioning review (it records the gaps it saw)', ok(r) ? `${r.body.blockingGaps} gap(s), ${r.body.checklistSha256.slice(0, 16)}` : msg(r));
    const review = r.body;
    r = await B('POST', `${AS}/commissioning-reviews/${gapReview.id}/decision`, { decision: 'REJECTED', comment: 'Scenario 20: deciding the older review' });
    t.check(r.status === 409, 'an older review cannot be decided once a newer one exists', `${r.status}`);
    r = await A('POST', `${AS}/commissioning-reviews/${review.id}/decision`, { decision: 'APPROVED', comment: 'Scenario 20: preparer tries to approve' });
    t.check(r.status === 403, 'the engineer who prepared the review cannot approve it', `${r.status}`);
    r = await S('POST', `${AS}/commissioning-reviews/${review.id}/decision`, { decision: 'APPROVED', comment: 'Scenario 20: supervisor tries to approve' });
    t.check(r.status === 403, 'a supervisor cannot approve an engineering commissioning review', `${r.status}`);
    r = await B('POST', `${AS}/commissioning-reviews/${review.id}/decision`, { decision: 'APPROVED', comment: 'Scenario 20: checklist reviewed against the configuration' });
    if (contentBlocked) {
      t.check(r.status === 409, 'engineer B cannot approve while requirement content is DRAFT', `${r.status} ${msg(r)}`);
      r = await B('POST', `${AS}/commissioning-reviews/${review.id}/decision`, { decision: 'REJECTED', comment: 'Scenario 20: requirement content is still DRAFT; not ready for a pilot' });
      t.check(ok(r) && r.body.decision === 'REJECTED', 'engineer B rejects the review with a reason', ok(r) ? '' : msg(r));
      r = await M('POST', `${AS}/pilots/${pilot.id}/activate`, { status: 'ACTIVE', reason: 'Scenario 20: try to activate with a rejected review' });
      t.check(r.status === 409 && r.body.message?.includes('not approved'), 'the pilot cannot be activated', `${r.status} ${msg(r)}`);
      t.note('BLOCKED: approving the review and activating the pilot need APPROVED maintenance requirement content, which only engineers can give; this environment has none (the content stays DRAFT).');
    } else {
      t.check(ok(r) && r.body.decision === 'APPROVED' && r.body.decidedRole === 'HVAC_ENGINEER', 'engineer B approves', ok(r) ? '' : msg(r));
      r = await M('POST', `${AS}/pilots/${pilot.id}/activate`, { status: 'ACTIVE', reason: 'Scenario 20: commissioning approved' });
      t.check(ok(r) && r.body.status === 'ACTIVE', 'the facility manager activates the pilot', ok(r) ? '' : `${r.status} ${msg(r)}`);
      r = await M('POST', `${AS}/pilots/${pilot.id}`, { assetIds: [], reason: 'Scenario 20: try to change scope while active' });
      t.check(r.status === 409, 'the scope cannot change while the pilot is active', `${r.status}`);
    }
    const p2 = (await M('GET', `${AS}/pilots/${pilot.id}`)).body;
    const events = p2.events.map((e) => e.kind);
    const expected = contentBlocked ? ['CREATED', 'COMMISSIONING_REVIEW_PREPARED', 'COMMISSIONING_REVIEW_REJECTED'] : ['CREATED', 'COMMISSIONING_REVIEW_PREPARED', 'COMMISSIONING_REVIEW_APPROVED', 'ACTIVATED'];
    t.check(expected.every((k) => events.includes(k)) && p2.status === (contentBlocked ? 'COMMISSIONING' : 'ACTIVE'), 'the pilot history records every step and the status follows it', `${p2.status}: ${events.join(' → ')}`);

    t.step('6. KPIs from the owning services (nothing assumed)');
    const from = new Date(startedAt.getTime() - 60_000).toISOString();
    const to = new Date(Date.now() + 1000).toISOString();
    const k = (await M('GET', `${AS}/pilots/${pilot.id}/kpis?from=${encodeURIComponent(from)}&to=${encodeURIComponent(to)}`)).body;
    const kpi = (key) => k?.kpis?.find((x) => x.key === key);
    t.check(k?.sources?.telemetry && k.sources.monitoring && k.sources.assurance, 'every source answered', JSON.stringify(k?.sources));
    t.check(kpi('MISSED_CONDITIONS')?.status === 'NOT_MEASURED', 'missed conditions are NOT_MEASURED: the platform cannot count what it did not detect', kpi('MISSED_CONDITIONS')?.reason);
    t.check((k?.kpis ?? []).length > 0 && k.kpis.every((x) => x.classification === 'SIMULATED'), 'every KPI carries the SIMULATED classification', `${k?.kpis?.length} KPIs`);
    const ratios = (k?.kpis ?? []).filter((x) => x.unit === 'ratio' && x.status === 'MEASURED');
    t.check(ratios.length > 0 && ratios.every((x) => x.value >= 0 && x.value <= 1), 'every measured ratio is between 0 and 1 (DEF-008)', ratios.map((x) => `${x.key}=${x.value} (${x.numerator}/${x.denominator})`).join(', '));
    t.note(`measured KPIs: ${(k?.kpis ?? []).filter((x) => x.status === 'MEASURED').map((x) => `${x.key}=${x.value}`).join(', ')}`);
    r = await T('POST', `${AS}/pilots/${pilot.id}/kpi-snapshots`, { from, to });
    t.check(r.status === 403, 'a technician cannot snapshot KPIs', `${r.status}`);
    r = await A('POST', `${AS}/pilots/${pilot.id}/kpi-snapshots`, { from, to });
    t.check(r.status === 201 && r.body.dataClassification === 'SIMULATED', 'an engineer snapshots the KPIs (SIMULATED)', ok(r) ? r.body.sha256.slice(0, 16) : msg(r));
    const snap = (await db.rows(`SELECT kpis, sha256 FROM pilot_kpi_snapshots WHERE id = $1`, r.body.id))[0];
    t.check(createHash('sha256').update(canonicalJson(snap.kpis)).digest('hex') === snap.sha256, 'the stored snapshot re-hashes to its SHA-256', snap.sha256.slice(0, 16));
    t.check(await db.refused(`UPDATE pilot_kpi_snapshots SET sha256 = repeat('0', 64) WHERE id = '${r.body.id}'`, /append-only|cannot|immutable|assurance/i), 'a KPI snapshot cannot be altered in the database');

    t.step('7. Validation runs');
    r = await A('POST', `${AS}/validation-runs`, { suite: 'scenarios', scenarioKey: 's20-probe', title: 'Scenario 20 mismatched counts', dataClassification: 'SIMULATED', passed: 2, failed: 0, checks: [{ name: 'x', ok: true }], startedAt: startedAt.toISOString(), finishedAt: new Date().toISOString() });
    t.check(r.status === 400, 'a run whose counts do not match its checks is refused', `${r.status} ${msg(r)}`);
    r = await A('POST', `${AS}/validation-runs`, { suite: 'scenarios', scenarioKey: 's20-probe', title: 'Scenario 20 ACTUAL claim', dataClassification: 'ACTUAL', passed: 1, failed: 0, checks: [{ name: 'x', ok: true }], pilotId: pilot.id, startedAt: startedAt.toISOString(), finishedAt: new Date().toISOString() });
    t.check(r.status === 400, 'a run on a SIMULATED deployment cannot claim ACTUAL data', `${r.status}`);
    r = await T('POST', `${AS}/validation-runs`, { suite: 'scenarios', scenarioKey: 's20-probe', title: 'Scenario 20 by a technician', dataClassification: 'SIMULATED', passed: 1, failed: 0, checks: [{ name: 'x', ok: true }], startedAt: startedAt.toISOString(), finishedAt: new Date().toISOString() });
    t.check(r.status === 403, 'a technician cannot record a validation run', `${r.status}`);
    const failing = await A('POST', `${AS}/validation-runs`, { suite: 'scenarios', scenarioKey: 's20-probe', title: 'Scenario 20 failing probe run', dataClassification: 'SIMULATED', passed: 1, failed: 1, checks: [{ name: 'a', ok: true }, { name: 'b', ok: false, detail: 'intentional' }], pilotId: pilot.id, startedAt: startedAt.toISOString(), finishedAt: new Date().toISOString() });
    t.check(failing.status === 201 && failing.body.status === 'FAILED', 'a run with a failed check is FAILED', ok(failing) ? '' : msg(failing));
    const early = await A('POST', `${AS}/validation-runs`, { suite: 'scenarios', scenarioKey: 's20-probe', title: 'Scenario 20 passing probe run (before the fix)', dataClassification: 'SIMULATED', passed: 1, failed: 0, checks: [{ name: 'a', ok: true }], pilotId: pilot.id, startedAt: startedAt.toISOString(), finishedAt: new Date().toISOString() });
    t.check(early.status === 201 && early.body.status === 'PASSED', 'a run where every check passed is PASSED', ok(early) ? '' : msg(early));
    t.check(await db.refused(`UPDATE validation_runs SET status = 'PASSED', failed = 0 WHERE id = '${failing.body.id}'`, /append-only|cannot|immutable|assurance/i), 'a recorded run cannot be rewritten in the database');

    t.step('8. Defect register: OPEN → IN_PROGRESS → RESOLVED → VERIFIED by a passed retest');
    r = await T('POST', `${AS}/defects`, { title: 'Scenario 20 test defect', description: 'Raised by scenario 20 to exercise the defect lifecycle (test record).', severity: 'LOW', category: 'OTHER', foundInRunId: failing.body.id, foundIn: `scenario 20 ${s}` });
    t.must(r.status === 201 && r.body.status === 'OPEN' && r.body.number >= 1, 'the technician reports a defect, numbered per tenant', ok(r) ? `DEF #${r.body.number}` : msg(r));
    const defect = r.body;
    r = await T('POST', `${AS}/defects/${defect.id}/transition`, { status: 'IN_PROGRESS', comment: 'technician' });
    t.check(r.status === 403, 'a technician cannot move a defect', `${r.status}`);
    r = await S('POST', `${AS}/defects/${defect.id}/transition`, { status: 'IN_PROGRESS', comment: 'Scenario 20: picked up' });
    t.check(ok(r) && r.body.status === 'IN_PROGRESS', 'the supervisor takes it IN_PROGRESS', ok(r) ? '' : msg(r));
    r = await S('POST', `${AS}/defects/${defect.id}/transition`, { status: 'VERIFIED', retestRunId: early.body.id, comment: 'skip' });
    t.check(r.status === 409, 'IN_PROGRESS cannot jump to VERIFIED', `${r.status}`);
    r = await S('POST', `${AS}/defects/${defect.id}/transition`, { status: 'RESOLVED', comment: 'Scenario 20: fixed' });
    t.check(r.status === 400, 'RESOLVED needs a resolution', `${r.status}`);
    r = await A('POST', `${AS}/defects/${defect.id}/transition`, { status: 'RESOLVED', resolution: 'Scenario 20: test fix applied (no product change)', comment: 'Scenario 20: resolved' });
    t.check(ok(r) && r.body.status === 'RESOLVED', 'the engineer marks it RESOLVED with a resolution', ok(r) ? '' : msg(r));
    r = await A('POST', `${AS}/defects/${defect.id}/transition`, { status: 'VERIFIED', comment: 'no run' });
    t.check(r.status === 400, 'VERIFIED needs a retest run', `${r.status}`);
    r = await A('POST', `${AS}/defects/${defect.id}/transition`, { status: 'VERIFIED', retestRunId: failing.body.id, comment: 'failed run' });
    t.check(r.status === 400, 'a FAILED run cannot verify a defect', `${r.status} ${msg(r)}`);
    r = await A('POST', `${AS}/defects/${defect.id}/transition`, { status: 'VERIFIED', retestRunId: early.body.id, comment: 'old run' });
    t.check(r.status === 400, 'a run recorded before the fix cannot verify it', `${r.status} ${msg(r)}`);
    // Database guard: a PASSED run of another tenant cannot verify this defect. One statement, so
    // the inserted run is rolled back with it when the trigger refuses.
    t.check(await db.refused(
      `WITH run AS (INSERT INTO validation_runs (id, company_id, suite, scenario_key, title, data_classification, status, passed, failed, checks, started_at, finished_at, recorded_by)
         VALUES (gen_random_uuid()::text, '${OTHER_TENANT}', 'scenarios', 's20-x', 'other tenant run', 'SIMULATED', 'PASSED', 1, 0, '[{"name":"x","ok":true}]', now(), now(), 'x') RETURNING id)
       UPDATE defects SET status = 'VERIFIED', retest_run_id = (SELECT id FROM run) WHERE id = '${defect.id}'`,
      /same tenant|check_violation|assurance/i), 'the database refuses a retest run from another tenant');
    t.check((await db.rows(`SELECT count(*)::int n FROM validation_runs WHERE company_id = $1`, OTHER_TENANT))[0].n === 0, 'nothing of the refused statement was kept');
    const retest = await recordRun(A, { scenarioKey: 's20-probe', title: 'Scenario 20 retest after the fix', report: { pass: 1, fail: 0, checks: [{ name: 'retest', ok: true }] }, startedAt: new Date().toISOString(), finishedAt: new Date().toISOString(), pilotId: pilot.id });
    t.check(retest.status === 201 && retest.body.status === 'PASSED', 'a retest run is recorded after the fix', ok(retest) ? '' : msg(retest));
    r = await A('POST', `${AS}/defects/${defect.id}/transition`, { status: 'VERIFIED', retestRunId: retest.body.id, comment: 'Scenario 20: retest passed' });
    t.check(ok(r) && r.body.status === 'VERIFIED' && r.body.retestRunId === retest.body.id, 'the defect is VERIFIED by the passed retest run', ok(r) ? '' : msg(r));
    r = await A('POST', `${AS}/defects/${defect.id}/transition`, { status: 'OPEN', comment: 'reopen' });
    t.check(r.status === 409, 'a VERIFIED defect is final', `${r.status}`);
    const hist = (await S('GET', `${AS}/defects/${defect.id}`)).body.events.map((e) => e.toStatus);
    t.check(hist.join(',') === 'OPEN,IN_PROGRESS,RESOLVED,VERIFIED', 'the defect history keeps every move', hist.join(' → '));

    t.step('9. Tenant isolation and append-only records in the database');
    t.check(await db.refused(
      `INSERT INTO sensor_commissioning_records (id, company_id, data_point_id, result, checks, reading_window, snapshot, snapshot_sha256, evidence, performed_by)
       VALUES (gen_random_uuid()::text, '${OTHER_TENANT}', '${dp}', 'PASSED', '[]', '{}', '{}', repeat('0', 64), '[]', 'x')`,
      /wrong tenant|check_violation|assurance/i), 'a commissioning record cannot point at another tenant\'s data point');
    t.check(await db.refused(`DELETE FROM pilot_events WHERE pilot_id = '${pilot.id}'`, /append-only|cannot|assurance/i), 'pilot history cannot be deleted');
    t.check(await db.refused(`UPDATE sensor_commissioning_records SET result = 'PASSED' WHERE id = '${bad.record.body.id}'`, /cannot|fixed|assurance/i), 'a commissioning result cannot be rewritten');
    r = await S('GET', `${AS}/pilots/${pilot.id}`);
    t.check(r.status === 200, 'the deployment is visible in its own tenant');
    // API-level isolation with a second tenant user: scenario 21.

    // The run of this scenario itself is recorded by run.mjs (RECORD_RUNS=1), not here.
    return { pilotId: pilot.id };
  } finally {
    rig?.stop();
  }
}
