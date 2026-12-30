// Scenario 8 (Phase 4 brief §24, scenario 3): gradual deterioration that stays inside the absolute
// limit. A period of normal running becomes an approved baseline (calculated by one engineer,
// approved by another); vibration then rises slowly. The trend and the deviation from the baseline
// together raise a developing anomaly well before the warning limit; the planned inspection goes
// to the FSM through the tenant's approval workflow.
import { AS, AST, MON, msg, ok } from './lib.mjs';
import {
  alertsFor, approveValues, ensureTenantRule, fsmFacility, fsmWorkflow, poll, proposedFor, registerAt, requestFor, ruleAnomaly, sandbox, sleep, telemetryRig, workOrderFor,
} from './phase4.mjs';
import { PUMP_CONFIG } from './s7-pump-multi-parameter.mjs';
import { publishProcedure, satisfyReadiness } from './lib.mjs';

export const title = 'Scenario 8 (Phase 4): gradual deterioration within the absolute limit (trend and baseline)';
const PROC = 'CHWP.PROC.PUMP_BEARING_INSPECT';
const REQ = 'CHWP.REQ.PUMP_BEARING_INSPECT';
const RULE = 'SCN.CHWP.VIBRATION_DEVELOPING';
const SETTINGS = ['assessment.start_up_settle_seconds', 'assessment.vibration.max_trend_per_hour'];

const RULE_DOC = {
  ruleKey: RULE,
  version: '1.0.0',
  name: 'Scenario: pump bearing vibration developing (rising, above the approved baseline, below the warning limit)',
  description: 'Pump bearing vibration is still below its approved warning limit, but its 15 s average is above the maximum of the approved baseline for normal running and its trend exceeds the approved maximum acceptable trend: a developing condition to inspect before it becomes a limit breach.',
  ruleType: 'TREND',
  applicability: { equipmentTypes: ['CHW_PUMP'], componentTypes: ['BEARING_HOUSING'], operatingModes: ['running'] },
  inputs: [
    { alias: 'vibAvg', parameterKey: 'chwp.vibration.pump_bearing', aggregation: 'AVG', windowSeconds: 15, minSamples: 3, maxAgeSeconds: 30 },
    { alias: 'vib', parameterKey: 'chwp.vibration.pump_bearing', aggregation: 'LATEST', maxAgeSeconds: 30 },
  ],
  condition: {
    all: [
      { compare: { left: { input: 'vibAvg' }, op: 'lt', right: { limit: { level: 'warning_high' } } } },
      { compare: { left: { input: 'vibAvg' }, op: 'gt', right: { baseline: { statistic: 'max' } } } },
      { trend: { input: 'vib', windowSeconds: 60, minSamples: 8, op: 'gt', right: { setting: 'assessment.vibration.max_trend_per_hour' } } },
    ],
  },
  persistence: { forSeconds: 9 },
  severity: 'WARNING',
  classification: { category: 'VIBRATION', detectionMethod: 'TREND' },
  outcome: {
    anomalyType: 'MECHANICAL_VIBRATION_DEVELOPING',
    recommendedAction: 'Plan a pump bearing inspection using the approved procedure before the vibration reaches its warning limit.',
    recommendedRequirementKeys: [REQ],
    createRecommendation: 'AUTO_PROPOSE',
    explanationTemplate: 'Pump bearing vibration averaged {vibAvg}: below the approved warning limit {limit:warning_high}, above the approved baseline maximum, and rising faster than the approved trend.',
  },
};

export async function run({ actors, report: t, source }) {
  const { A, B, S, M } = actors;
  const company = S.companyId;
  let restore = null;
  let rig = null;
  try {
    t.step('Setup: pump, approved values and the trend rule; the tenant workflow needs approval');
    const facility = await fsmFacility(actors);
    const { assetId, tag } = await registerAt(actors, facility.id, { equipmentType: 'CHW_PUMP', tagPrefix: 'SCN8-CHWP', name: 'Scenario 8 chilled-water pump', configuration: PUMP_CONFIG, criticality: 'MEDIUM' });
    await publishProcedure(actors, PROC);
    const ready = await satisfyReadiness(actors, assetId, PROC, source.id, { settings: SETTINGS });
    await approveValues(actors, assetId, source.id, { limits: { 'chwp.vibration.pump_bearing': ['warning_high'] }, settings: SETTINGS });
    t.must(ready.after.issuable, 'the bearing procedure can be issued for this pump', tag);
    await ensureTenantRule(actors, RULE_DOC);
    restore = await fsmWorkflow(actors, company, { default: 'APPROVAL' });
    await S('PATCH', `${AST}/assets/${assetId}/monitoring`, { enabled: true });
    rig = await telemetryRig(actors, { facilityId: facility.id, assetId, tag, points: [{ parameterKey: 'chwp.run_status' }, { parameterKey: 'chwp.vibration.pump_bearing', range: [0, 50] }] });

    t.step('1. Normal running becomes an approved baseline');
    let i = 0;
    let vib = 2.0;
    rig.run(() => ({ 'chwp.run_status': true, 'chwp.vibration.pump_bearing': +(vib + (i++ % 2 ? 0.03 : -0.03)).toFixed(3) }));
    await sleep(14_000);
    const from = new Date().toISOString();
    await sleep(36_000);
    const to = new Date(Date.now() - 1000).toISOString();
    let r = await A('POST', `${MON}/assets/${assetId}/baselines`, { parameterKey: 'chwp.vibration.pump_bearing', kind: 'HISTORICAL', from, to, runningOnly: true, rationale: 'Scenario 8: steady running before deterioration (local test data)' });
    t.must(ok(r), 'engineer A calculates a baseline from the normal period (running samples only)', ok(r) ? `${r.body.sampleCount ?? r.body.statistics?.sampleCount ?? ''} samples` : msg(r));
    const baseline = r.body;
    t.check(baseline.status === 'IN_REVIEW', 'it is not used until a second engineer approves it', baseline.status);
    t.check((await A('POST', `${MON}/baselines/${baseline.id}/decision`, { decision: 'APPROVED' })).status === 409, 'the engineer who calculated it cannot approve it');
    r = await B('POST', `${MON}/baselines/${baseline.id}/decision`, { decision: 'APPROVED', comment: 'Scenario 8: period checked as normal running' });
    t.must(ok(r), 'engineer B approves the baseline', ok(r) ? '' : msg(r));
    t.check((await ruleAnomaly(assetId, RULE)) === null, 'steady running at the baseline raises nothing');

    t.step('2. Gradual deterioration, still inside the warning limit');
    const ramp = setInterval(() => { vib = Math.min(3.6, vib + 0.05); }, 3000);
    const anomaly = await poll(async () => { const a = await ruleAnomaly(assetId, RULE); return a?.status === 'ACTIVE' ? a : null; }, { seconds: 120, every: 2000 });
    clearInterval(ramp);
    t.must(!!anomaly, 'trend and baseline deviation raise a developing anomaly', rig.errors().last ?? '');
    const detail = (await S('GET', `${MON}/anomalies/${anomaly.id}`)).body;
    const observed = detail.observed ?? {};
    const avg = observed.vibAvg?.value ?? observed.values?.vibAvg?.value;
    t.check(anomaly.method === 'TREND' && anomaly.severity === 'WARNING', 'it is a developing (trend) condition, not a limit breach', `${anomaly.method} ${anomaly.severity}`);
    t.check(JSON.stringify(detail).includes('baseline') && (avg === undefined || avg < 4.5), 'the evidence names the approved baseline; vibration is still below the warning limit', `avg ${avg ?? '?'} mm/s; ${detail.explanation?.slice(0, 140)}`);
    t.check(detail.confidence === 'MEDIUM', 'confidence is MEDIUM: a change from normal behaviour, not a breach of an approved limit', `${detail.confidence}: ${(detail.confidenceFactors ?? []).map((f) => f.factor).join('; ').slice(0, 140)}`);
    const alerts = await poll(async () => { const a = await alertsFor(anomaly.id); return a.length ? a : null; }, { seconds: 15 });
    t.check(alerts?.length === 1, 'an alert is raised for it', alerts?.map((a) => `${a.kind} ${a.severity}`).join(','));

    t.step('3. Planned inspection through the approval workflow');
    const rec = await proposedFor(S, assetId, anomaly.id);
    t.must(!!rec, 'a bearing inspection is proposed');
    t.check(rec.requirementVersion?.requirement?.requirementKey === REQ && ['PLANNED_MAINTENANCE', 'MANUAL_INSPECTION'].includes(rec.outcome), 'it is planned work, not urgent', `${rec.outcome} ${rec.priority}`);
    r = await S('POST', `${AS}/recommendations/${rec.id}/decision`, { decision: 'APPROVED', comment: 'Scenario 8: plan the inspection' });
    t.must(ok(r), 'the supervisor approves the recommendation');
    const req = await requestFor(S, rec.id);
    t.check(req?.status === 'PENDING_APPROVAL', 'per the tenant policy, the work order waits for approval: nothing in the FSM yet', req?.status);
    t.check((await workOrderFor(S, rec.id, 2)) === null, 'no FSM job before that approval');
    r = await M('POST', `${AS}/work-orders/requests/${req.id}/decision`, { decision: 'APPROVED', comment: 'Scenario 8: approved for the next planned visit' });
    t.check(ok(r) && r.body.status === 'CREATED', 'the facility manager approves; the FSM job is created', ok(r) ? r.body.status : msg(r));
    const link = await workOrderFor(S, rec.id);
    const job = link ? (await sandbox(company, 'GET', `/jobs/${link.fsmJobId}`)).body : null;
    t.check(!!job && job.priority !== 'URGENT' && job.description?.includes(tag), 'the FSM job is created for the planned inspection, not as urgent work', `${job?.jobNumber ?? ''} ${job?.priority}`);
  } finally {
    rig?.stop();
    if (restore) await restore().catch(() => {});
  }
}
