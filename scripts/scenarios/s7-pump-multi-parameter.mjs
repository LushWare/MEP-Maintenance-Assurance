// Scenario 7 (Phase 4 brief §24, scenario 2): pump vibration and bearing temperature rise together.
// A multi-parameter rule raises one combined anomaly (bearing distress); one high-severity
// condition alone does not. High-priority FSM work order → bearing inspection with evidence →
// supervisor review.
import { AS, AST, MON, completeForm, inspection, msg, ok, publishProcedure, satisfyReadiness } from './lib.mjs';
import {
  alertsFor, approveValues, ensurePostMaintenancePolicy, ensureTenantRule, fsmFacility, fsmWorkflow, jobStatus, lifecycleKinds,
  poll, proposedFor, registerAt, ruleAnomaly, sandbox, sleep, telemetryRig, workOrderFor,
} from './phase4.mjs';

export const title = 'Scenario 7 (Phase 4): pump vibration and bearing temperature, multi-parameter anomaly';
const PROC = 'CHWP.PROC.PUMP_BEARING_INSPECT';
const REQ = 'CHWP.REQ.PUMP_BEARING_INSPECT';
const RULE = 'SCN.CHWP.BEARING_VIBRATION_AND_TEMPERATURE';
export const PUMP_CONFIG = { speed_control: 'VFD', bearing_lubrication: 'GREASE' };

const RULE_DOC = {
  ruleKey: RULE,
  version: '1.0.0',
  name: 'Scenario: pump bearing vibration and bearing temperature both at or above their approved warning limits',
  description: 'Pump bearing vibration and pump bearing temperature, each averaged over 30 s while the pump runs, are both at or above their approved warning limits: a combined indication of bearing distress, more severe than either alone.',
  ruleType: 'MULTI_PARAMETER',
  applicability: { equipmentTypes: ['CHW_PUMP'], componentTypes: ['BEARING_HOUSING'], operatingModes: ['running'] },
  inputs: [
    { alias: 'vib', parameterKey: 'chwp.vibration.pump_bearing', aggregation: 'AVG', windowSeconds: 30, minSamples: 3, maxAgeSeconds: 30 },
    { alias: 'temp', parameterKey: 'chwp.bearing_temperature.pump', aggregation: 'AVG', windowSeconds: 30, minSamples: 3, maxAgeSeconds: 30 },
  ],
  condition: {
    all: [
      { compare: { left: { input: 'vib' }, op: 'gte', right: { limit: { level: 'warning_high' } } } },
      { compare: { left: { input: 'temp' }, op: 'gte', right: { limit: { level: 'warning_high' } } } },
    ],
  },
  persistence: { forSeconds: 15 },
  severity: 'CRITICAL',
  classification: { category: 'VIBRATION', detectionMethod: 'MULTI_PARAMETER' },
  outcome: {
    anomalyType: 'BEARING_DISTRESS',
    recommendedAction: 'Inspect the pump bearings (vibration, temperature, lubrication, coupling) using the approved pump bearing inspection procedure.',
    recommendedRequirementKeys: [REQ],
    createRecommendation: 'AUTO_PROPOSE',
    explanationTemplate: 'Pump bearing vibration averaged {vib} and bearing temperature {temp} over 30 s, both at or above their approved warning limits.',
  },
};

const PUMP_ANSWERS = {
  'pre.vib_pump': 5.6, 'pre.vib_motor': 2.1, 'pre.brg_temp': 76, 'pre.current': 22, 'pre.freq': 48,
  'pre.noise': 'NORMAL', 'pre.seal': 'NONE', 'pre.mounting': 'OK',
  'insp.coupling': 'OK', 'insp.rotation': 'OK', 'insp.alignment': 'WITHIN_TOLERANCE', 'insp.alignment_values': 'Within the tolerance of the scenario test source',
  'insp.lubrication': 'RELUBRICATED',
  'post.vib_pump': 2.3, 'post.vib_motor': 1.9, 'post.brg_temp': 50, 'post.current': 21, 'post.freq': 48, 'post.seal': 'NONE',
  'close.notes': 'Scenario 7: bearing relubricated; vibration and temperature back within limits after restart.',
};

export async function run({ actors, report: t, source }) {
  const { S, T } = actors;
  const company = S.companyId;
  let restore = null;
  let rig = null;
  try {
    t.step('Setup: chilled-water pump, approved values, the combined rule and the FSM workflow');
    const facility = await fsmFacility(actors);
    const { assetId, tag } = await registerAt(actors, facility.id, { equipmentType: 'CHW_PUMP', tagPrefix: 'SCN7-CHWP', name: 'Scenario 7 chilled-water pump', configuration: PUMP_CONFIG, criticality: 'HIGH' });
    const proc = await publishProcedure(actors, PROC);
    const ready = await satisfyReadiness(actors, assetId, PROC, source.id, { settings: ['assessment.start_up_settle_seconds'] });
    await approveValues(actors, assetId, source.id, { limits: { 'chwp.vibration.pump_bearing': ['warning_high'], 'chwp.bearing_temperature.pump': ['warning_high'] }, settings: ['assessment.start_up_settle_seconds'] });
    t.must(ready.after.issuable, 'the bearing procedure can be issued for this pump', tag);
    const rule = await ensureTenantRule(actors, RULE_DOC);
    t.check(!!rule.id, 'the multi-parameter rule is approved by a second engineer', `${RULE}${rule.reused ? ' (from an earlier run)' : ''}`);
    await ensurePostMaintenancePolicy(actors);
    restore = await fsmWorkflow(actors, company, { default: 'AUTOMATIC' });
    await S('PATCH', `${AST}/assets/${assetId}/monitoring`, { enabled: true });
    rig = await telemetryRig(actors, {
      facilityId: facility.id, assetId, tag,
      points: [{ parameterKey: 'chwp.run_status' }, { parameterKey: 'chwp.vibration.pump_bearing', range: [0, 50] }, { parameterKey: 'chwp.bearing_temperature.pump', range: [-20, 150] }],
    });

    t.step('1. Vibration rises alone: no combined anomaly');
    let temp = 48;
    rig.run(() => ({ 'chwp.run_status': true, 'chwp.vibration.pump_bearing': 5.4, 'chwp.bearing_temperature.pump': temp }));
    await sleep(40_000);
    t.check((await ruleAnomaly(assetId, RULE)) === null, 'high vibration with a normal bearing temperature does not satisfy the combined rule');

    t.step('2. Bearing temperature rises too: one combined anomaly');
    temp = 76;
    const anomaly = await poll(async () => { const a = await ruleAnomaly(assetId, RULE); return a?.status === 'ACTIVE' ? a : null; }, { seconds: 90, every: 2000 });
    t.must(!!anomaly, 'the rule triggers once both parameters are at or above their limits', rig.errors().last ?? '');
    t.check(anomaly.method === 'MULTI_PARAMETER' && anomaly.type === 'BEARING_DISTRESS' && anomaly.severity === 'CRITICAL', 'a combined, bearing-related anomaly (multi-parameter, CRITICAL)', `${anomaly.method} ${anomaly.type} ${anomaly.severity}`);
    const detail = (await S('GET', `${MON}/anomalies/${anomaly.id}`)).body;
    t.check(['chwp.vibration.pump_bearing', 'chwp.bearing_temperature.pump'].every((k) => detail.parameterKeys.includes(k)), 'it names both parameters', detail.parameterKeys.join(', '));
    const alerts = await poll(async () => { const a = await alertsFor(anomaly.id); return a.length ? a : null; }, { seconds: 15 });
    t.check(alerts?.[0]?.severity === 'CRITICAL' && alerts[0].status === 'OPEN', 'a critical alert is open', alerts?.map((a) => `${a.severity} ${a.status}`).join(','));

    t.step('3. High-priority FSM work order');
    const rec = await proposedFor(S, assetId, anomaly.id);
    t.must(!!rec, 'a bearing inspection is proposed');
    t.check(rec.requirementVersion?.requirement?.requirementKey === REQ && ['HIGH', 'URGENT', 'EMERGENCY'].includes(rec.priority), 'the bearing requirement, at high priority', `${rec.outcome} ${rec.priority}`);
    let r = await S('POST', `${AS}/recommendations/${rec.id}/decision`, { decision: 'APPROVED', comment: 'Scenario 7: approved, bearing at risk' });
    t.must(ok(r), 'the supervisor approves it', ok(r) ? '' : msg(r));
    const link = await workOrderFor(S, rec.id);
    t.must(!!link?.fsmJobId, 'the FSM job is created', link?.fsmJobNumber);
    const job = (await sandbox(company, 'GET', `/jobs/${link.fsmJobId}`)).body;
    t.check(['HIGH', 'URGENT'].includes(job.priority), 'the FSM job is high priority', job.priority);
    await sandbox(company, 'POST', `/__sandbox/jobs/${link.fsmJobId}/crew`, { crewUserIds: [T.id], assignedToId: T.id, assignedToName: 'Scenario technician' });
    await jobStatus(company, link.fsmJobId, 'SCHEDULED', 'EN_ROUTE', 'ON_SITE');

    t.step('4-5. Bearing inspection with evidence');
    const insp = inspection(T, link.assuranceRecordId);
    t.must((await insp.start()).status === 201, 'the technician starts the inspection');
    const log = await completeForm(insp, PUMP_ANSWERS);
    temp = 50;
    rig.run(() => ({ 'chwp.run_status': true, 'chwp.vibration.pump_bearing': 2.3, 'chwp.bearing_temperature.pump': temp }));
    const bad = log.filter(([, s]) => typeof s === 'number' && s >= 300);
    t.check(bad.length === 0, 'every applicable step is answered', bad.map((x) => x.join(' ')).join(' | ').slice(0, 200));
    const view = await insp.view();
    t.check(view.evidence.filter((e) => e.kind === 'PHOTO').length >= 3, 'photo evidence is attached to the steps that ask for it', `${view.evidence.length} evidence items`);
    r = await insp.submit();
    t.must(ok(r), 'the technician submits', ok(r) ? '' : msg(r));
    await jobStatus(company, link.fsmJobId, 'COMPLETED');

    t.step('6. Supervisor review');
    t.check((await T('POST', `${AS}/records/${link.assuranceRecordId}/verification/review`, { decision: 'VERIFY', note: 'Scenario 7: technician tries' })).status === 403, 'the technician cannot verify their own work');
    r = await S('POST', `${AS}/records/${link.assuranceRecordId}/verification/review`, { decision: 'VERIFY', note: 'Scenario 7: readings, photos and lubrication checked' });
    t.check(ok(r) && r.body.verificationStatus === 'VERIFIED', 'the supervisor reviews and verifies', ok(r) ? '' : msg(r));
    const want = ['anomaly:DETECTED', 'alert:CREATED', 'recommendation:DECIDED', 'work-order:CREATED', 'assurance-record:INSPECTION_SUBMITTED', 'anomaly:MAINTENANCE_VERIFIED', 'anomaly:MAINTENANCE_MONITORING_STARTED'];
    let missing = want;
    // The verification reaches the anomaly history through the outbox: allow it a few seconds.
    await poll(async () => { const life = await lifecycleKinds(S, anomaly.id); missing = want.filter((k) => !life.kinds.has(k)); return missing.length === 0; }, { seconds: 20, every: 1000 });
    t.check(missing.length === 0, 'the lifecycle records detection to verification and the start of monitoring', missing.join(', '));
  } finally {
    rig?.stop();
    if (restore) await restore().catch(() => {});
  }
}
