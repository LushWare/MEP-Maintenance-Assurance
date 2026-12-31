// Scenario 6 (Phase 4 brief §24, scenario 1): AHU filter differential pressure rises. Live
// telemetry → threshold and trend detection → classified anomaly → alert → filter recommendation
// → approval → FSM work order (automatic) → assignment → inspection on the pinned procedure
// version → supervisor verification → monitoring after maintenance → apparently recovered.
import { AS, MON, completeForm, db, inspection, msg, ok, publishProcedure, satisfyReadiness } from './lib.mjs';
import {
  alertsFor, approveValues, ensurePostMaintenancePolicy, ensureTenantRule, fsmFacility, fsmWorkflow, jobStatus, lifecycleKinds,
  poll, proposedFor, registerAt, ruleAnomaly, sandbox, sessionsOf, sleep, telemetryRig, workOrderFor,
} from './phase4.mjs';

export const title = 'Scenario 6 (Phase 4): AHU filter condition to FSM work order and monitoring after maintenance';
export const PROC = 'AHU.PROC.FILTER_INSPECT_REPLACE';
export const REQ = 'AHU.REQ.FILTER_INSPECT_REPLACE';
export const RULE = 'SCN.AHU.FINAL_FILTER_DP_HIGH_NOT_FALLING';
const AHU_CONFIG = { fan_drive: 'BELT', fan_speed_control: 'VFD' };
export const AHU_SETTINGS = ['assessment.start_up_settle_seconds', 'assessment.filter_dp.min_fan_frequency'];

export const RULE_DOC = {
  ruleKey: RULE,
  version: '1.0.0',
  name: 'Scenario: final filter DP at or above the approved warning limit and not falling',
  description: 'Final filter differential pressure, averaged over 30 s while the fan runs at or above the approved assessment frequency, is at or above the approved warning limit, and its trend over 60 s is not falling (threshold and trend together).',
  ruleType: 'THRESHOLD',
  applicability: { equipmentTypes: ['AHU'], componentTypes: ['FILTER_BANK'], operatingModes: ['running_occupied', 'running_unoccupied'], configuration: [{ option: 'fan_speed_control', in: ['VFD'] }] },
  inputs: [
    { alias: 'ffdp', parameterKey: 'ahu.final_filter.dp', aggregation: 'AVG', windowSeconds: 30, minSamples: 3, maxAgeSeconds: 30 },
    { alias: 'ffdpNow', parameterKey: 'ahu.final_filter.dp', aggregation: 'LATEST', maxAgeSeconds: 30 },
    { alias: 'freq', parameterKey: 'ahu.supply_fan.output_frequency', aggregation: 'MIN', windowSeconds: 30, minSamples: 3, maxAgeSeconds: 30 },
  ],
  condition: {
    all: [
      { compare: { left: { input: 'freq' }, op: 'gte', right: { setting: 'assessment.filter_dp.min_fan_frequency' } } },
      { compare: { left: { input: 'ffdp' }, op: 'gte', right: { limit: { level: 'warning_high' } } } },
      { trend: { input: 'ffdpNow', windowSeconds: 60, minSamples: 5, op: 'gte', right: { constant: { value: 0, unit: 'Pa/h', rationale: 'Zero slope: the pressure drop is not falling by itself (not an engineering limit)' } } } },
    ],
  },
  persistence: { forSeconds: 15 },
  severity: 'WARNING',
  classification: { category: 'DIFFERENTIAL_PRESSURE', detectionMethod: 'THRESHOLD' },
  outcome: {
    anomalyType: 'FILTER_LOADING',
    recommendedAction: 'Inspect the final filter bank and replace if loaded, using the approved filter inspection and replacement procedure.',
    recommendedRequirementKeys: [REQ],
    createRecommendation: 'AUTO_PROPOSE',
    explanationTemplate: 'Final filter DP averaged {ffdp} over 30 s at fan frequency >= {freq}, at or above the approved warning limit {limit:warning_high}, and not falling.',
  },
};

/** Inspection answers for the filter procedure: loaded filters replaced. */
export const FILTER_ANSWERS = {
  'pre.ff_dp': 285, 'pre.pf_dp': 120, 'pre.sensor_crosscheck': 'AGREES', 'insp.prefilter': 'CLEAN', 'insp.final_filter': 'LOADED', 'insp.seals': 'INTACT',
  'exec.decision': 'BOTH', 'exec.batch': 'Scenario 6 filter batch (test)', 'post.ff_dp': 130, 'post.pf_dp': 80,
};

/** A monitored AHU with the scenario rule, values, procedure and live telemetry (shared with scenario 10). */
export async function ahuFilterSetup(actors, source, { tagPrefix, name, criticality = 'HIGH', facility: given }) {
  const facility = given ?? await fsmFacility(actors);
  const { assetId, tag, fsmEquipmentId } = await registerAt(actors, facility.id, { equipmentType: 'AHU', tagPrefix, name, configuration: AHU_CONFIG, criticality });
  const proc = await publishProcedure(actors, PROC);
  const ready = await satisfyReadiness(actors, assetId, PROC, source.id, { settings: AHU_SETTINGS });
  await approveValues(actors, assetId, source.id, { limits: { 'ahu.final_filter.dp': ['warning_high'] }, settings: AHU_SETTINGS });
  const rule = await ensureTenantRule(actors, RULE_DOC);
  const policy = await ensurePostMaintenancePolicy(actors);
  await actors.S('PATCH', `/api/asset/v1/assets/${assetId}/monitoring`, { enabled: true });
  const rig = await telemetryRig(actors, {
    facilityId: facility.id, assetId, tag,
    points: [{ parameterKey: 'ahu.supply_fan.run_status' }, { parameterKey: 'ahu.supply_fan.output_frequency' }, { parameterKey: 'ahu.final_filter.dp', range: [0, 1000], staleAfterSeconds: 30 }],
  });
  return { facility, assetId, tag, fsmEquipmentId, proc, ready, rule, policy, rig };
}

/** A filter DP that rises by `step` Pa per reading from `from` up to `cap`, then holds (never falls). */
export function rising(from, step, cap) { let v = from; return () => { const out = v; v = Math.min(cap, v + step); return out; }; }

export async function run({ actors, report: t, source }) {
  const { S, T, M } = actors;
  const company = S.companyId;
  let restore = null;
  let rig = null;
  try {
    t.step('Setup: AHU, approved values, the scenario rule, the monitoring policy and the FSM workflow');
    const setup = await ahuFilterSetup(actors, source, { tagPrefix: 'SCN6-AHU', name: 'Scenario 6 air handling unit' });
    rig = setup.rig;
    const { assetId, tag, proc } = setup;
    t.must(setup.ready.after.issuable, 'the filter procedure can be issued for this AHU (values approved by two engineers)', tag);
    const rv = (await S('GET', `${MON}/rules`)).body.find((x) => x.ruleKey === RULE && x.scope === 'TENANT')?.versions.find((x) => x.id === setup.rule.id);
    t.check(rv?.status === 'APPROVED' && !!rv.changeNote, 'the tenant rule was written by one engineer (with a change note) and approved by another', `${RULE} v${rv?.version}${setup.rule.reused ? ' (from an earlier run)' : ''}`);
    t.check(!!setup.policy.policy?.document?.observationWindowSeconds, 'an approved post-maintenance monitoring policy is in force', `${setup.policy.policy?.document?.observationWindowSeconds} s window`);
    restore = await fsmWorkflow(actors, company, { default: 'AUTOMATIC' });

    t.step('1. Filter differential pressure rises (live telemetry every 3 s)');
    const dp = rising(255, 2, 320);
    let phase = 'loaded';
    rig.run(() => ({ 'ahu.supply_fan.run_status': true, 'ahu.supply_fan.output_frequency': 45, 'ahu.final_filter.dp': phase === 'loaded' ? dp() : 130 }));

    t.step('2-3. Threshold and trend detection: the anomaly is raised and classified');
    const anomaly = await poll(async () => { const a = await ruleAnomaly(assetId, RULE); return a?.status === 'ACTIVE' ? a : null; }, { seconds: 120, every: 2000 });
    t.must(!!anomaly, 'the rule triggers after its persistence time, with the unit running past its settle time', rig.errors().last ?? '');
    t.check(anomaly.category === 'DIFFERENTIAL_PRESSURE' && anomaly.method === 'THRESHOLD' && anomaly.type === 'FILTER_LOADING', 'the anomaly is classified (differential pressure, threshold, filter loading)', `${anomaly.category} / ${anomaly.method} / ${anomaly.type}`);
    const detail = (await S('GET', `${MON}/anomalies/${anomaly.id}`)).body;
    const text = JSON.stringify(detail);
    t.check(text.includes('slopePerHour') && text.includes('warning_high'), 'its evidence holds the averaged DP against the approved limit and the trend slope', detail.explanation?.slice(0, 160));
    t.check(detail.confidence === 'HIGH' || detail.confidence?.level === 'HIGH', 'evidence confidence is HIGH (good data, approved limit, steady operation)', JSON.stringify(detail.confidence)?.slice(0, 80));

    t.step('4. Alert');
    const alerts = await poll(async () => { const a = await alertsFor(anomaly.id); return a.length ? a : null; }, { seconds: 15 });
    t.check(alerts?.[0]?.status === 'OPEN' && alerts[0].kind === 'EQUIPMENT' && alerts[0].severity === 'WARNING', 'an equipment alert is open for the anomaly', alerts?.map((a) => `${a.kind} ${a.status}`).join(','));

    t.step('5. Filter recommendation');
    const rec = await proposedFor(S, assetId, anomaly.id);
    t.must(!!rec, 'a recommendation is proposed for human approval (AUTO_PROPOSE)');
    t.check(rec.requirementVersion?.requirement?.requirementKey === REQ && ['PLANNED_MAINTENANCE', 'MANUAL_INSPECTION'].includes(rec.outcome), 'it is the filter inspection and replacement requirement', `${rec.outcome} ${rec.priority}`);
    t.check((await workOrderFor(S, rec.id, 3)) === null, 'nothing is sent to the FSM before a person approves the recommendation');
    t.check((await T('POST', `${AS}/recommendations/${rec.id}/decision`, { decision: 'APPROVED', comment: 'Scenario 6: technician tries' })).status === 403, 'a technician cannot approve it');

    t.step('6-7. Approval and the FSM work order');
    let r = await S('POST', `${AS}/recommendations/${rec.id}/decision`, { decision: 'APPROVED', comment: 'Scenario 6: approved for work' });
    t.must(ok(r), 'the supervisor approves the recommendation', ok(r) ? '' : msg(r));
    const link = await workOrderFor(S, rec.id);
    t.must(!!link?.fsmJobId && !!link.assuranceRecordId, 'the FSM job is created automatically (Workflow A) with its assurance record', link?.fsmJobNumber);
    const job = (await sandbox(company, 'GET', `/jobs/${link.fsmJobId}`)).body;
    t.check(job.equipmentId === setup.fsmEquipmentId && job.title?.includes(tag), 'the FSM job names the equipment and the asset', job.title?.slice(0, 120));
    const wo = (await S('GET', `${AS}/work-orders/links/${link.id}`)).body;
    t.check(wo.record?.procedure?.procedureVersionId === proc.id && /^[0-9a-f]{64}$/.test(wo.record.procedure.documentSha256 ?? ''), 'the work order pins the exact procedure version and its document hash', `${wo.record?.procedure?.procedureKey} v${wo.record?.procedure?.version}`);
    t.check(wo.record?.procedure?.triggeredBy === RULE, 'and names the rule that triggered the work', wo.record?.procedure?.triggeredBy);

    t.step('8. Technician assigned in the FSM');
    await sandbox(company, 'POST', `/__sandbox/jobs/${link.fsmJobId}/crew`, { crewUserIds: [T.id], assignedToId: T.id, assignedToName: 'Scenario technician', scheduledStart: new Date(Date.now() + 600e3).toISOString(), scheduledEnd: new Date(Date.now() + 4200e3).toISOString() });
    await jobStatus(company, link.fsmJobId, 'SCHEDULED', 'ON_SITE');
    const synced = await poll(async () => { const l = (await S('GET', `${AS}/work-orders/links/${link.id}`)).body; return l.fsmStatus === 'ON_SITE' && l.assignedToName ? l : null; }, { seconds: 20 });
    t.check(!!synced, 'assignment and the on-site status come back from the FSM', `${synced?.fsmStatus} ${synced?.assignedToName}`);
    const stillOpen = await ruleAnomaly(assetId, RULE);
    t.check(stillOpen.status === 'ACTIVE', 'a work order in progress does not change the anomaly (separate statuses)', stillOpen.status);

    t.step('9. Inspection on the pinned procedure');
    const insp = inspection(T, link.assuranceRecordId);
    t.must((await insp.start()).status === 201, 'the technician starts the inspection');
    const iv = await db.rows(`SELECT procedure_version_id pv FROM inspection_instances WHERE assurance_record_id = $1`, link.assuranceRecordId);
    t.check(iv[0]?.pv === proc.id, 'the form is the version pinned on the work order');
    const log = await completeForm(insp, FILTER_ANSWERS, { skip: ['prep.asset_label'], tag });
    phase = 'maintained';
    const bad = log.filter(([, s]) => typeof s === 'number' && s >= 300);
    t.check(bad.length === 0, 'every applicable step is answered, with photos', bad.map((x) => x.join(' ')).join(' | ').slice(0, 200));
    r = await insp.submit();
    t.must(ok(r), 'the technician submits the inspection', ok(r) ? '' : msg(r));
    await jobStatus(company, link.fsmJobId, 'COMPLETED');

    t.step('10. Supervisor verification');
    r = await S('POST', `${AS}/records/${link.assuranceRecordId}/verification/review`, { decision: 'VERIFY', note: 'Scenario 6: photos and readings checked' });
    t.check(ok(r) && r.body.verificationStatus === 'VERIFIED', 'the supervisor verifies the work', ok(r) ? '' : msg(r));
    const completedLink = await poll(async () => { const l = (await S('GET', `${AS}/work-orders/links/${link.id}`)).body; return l.fsmStatus === 'COMPLETED' ? l : null; }, { seconds: 20 });
    t.check(!!completedLink, 'FSM completion is synchronised to the work order');

    t.step('11. Continued monitoring after maintenance');
    const session = await poll(async () => (await sessionsOf(S, anomaly.id))[0], { seconds: 20 });
    t.must(!!session, 'monitoring after maintenance starts at the first completion', `${session?.trigger} ${session?.status}`);
    t.check(session.status === 'OBSERVING' && !!session.windowEndsAt, 'the condition is observed over the approved window', `until ${session.windowEndsAt}`);
    const early = await S('POST', `${MON}/anomalies/${anomaly.id}/resolve-by-maintenance`, { sessionId: session.id, note: 'Scenario 6: too early to tell' });
    t.check(early.status === 409, 'resolution by maintenance is refused before the observation has concluded', msg(early));
    await sleep(Math.max(0, Date.parse(session.windowEndsAt) - Date.now()) + 2000);
    const done = await poll(async () => { const s = (await sessionsOf(S, anomaly.id))[0]; return s?.status === 'CONCLUDED' ? s : null; }, { seconds: 40, every: 2000 });
    t.check(done?.outcome === 'APPARENTLY_RECOVERED' && done.counts.triggered === 0 && done.counts.evaluable >= 1, 'the rule did not trigger again in the window: APPARENTLY_RECOVERED (not "fixed")', `${done?.outcome} ${JSON.stringify(done?.counts)}`);
    const after = await ruleAnomaly(assetId, RULE);
    t.check(['CLEARED', 'ACTIVE'].includes(after.status), 'the anomaly is cleared by the rule once the condition no longer holds, or stays for a person to resolve', after.status);
    if (after.status === 'ACTIVE') {
      r = await S('POST', `${MON}/anomalies/${anomaly.id}/resolve-by-maintenance`, { sessionId: done.id, note: 'Scenario 6: recovery observed and work verified' });
      t.check(ok(r) && r.body.status === 'RESOLVED_BY_MAINTENANCE', 'the supervisor resolves it by maintenance', ok(r) ? '' : msg(r));
    }
    const finalAlerts = await alertsFor(anomaly.id);
    t.check(finalAlerts.every((a) => a.status === 'RESOLVED' || a.status === 'CLOSED'), 'its alert is resolved with it', finalAlerts.map((a) => a.status).join(','));

    t.step('12. One lifecycle from detection to monitoring');
    const life = await lifecycleKinds(S, anomaly.id);
    const want = ['anomaly:DETECTED', 'alert:CREATED', 'recommendation:PROPOSED', 'recommendation:DECIDED', 'work-order:CREATED', 'work-order:STATUS_CHANGED', 'assurance-record:INSPECTION_SUBMITTED', 'anomaly:INSPECTION_SUBMITTED', 'anomaly:MAINTENANCE_VERIFIED', 'anomaly:MAINTENANCE_MONITORING_STARTED', 'anomaly:RECOVERY_OBSERVED'];
    const missing = want.filter((k) => !life.kinds.has(k));
    t.check(missing.length === 0, 'the lifecycle joins anomaly, alert, recommendation, FSM work order, inspection, verification and monitoring', missing.length ? `missing ${missing.join(', ')}` : `${life.entries.length} entries`);
    t.check(life.entries.every((e) => e.actorId && e.occurredAt), 'every entry has a time and a responsible user or system actor');
    t.check((await S('GET', `${MON}/anomalies/${anomaly.id}`)).body.historyIntegrity?.valid === true, 'the anomaly history hash chain is intact');
    t.note(`telemetry: ${rig.stats.batches} batches, ${rig.errors().count} send errors`);
  } finally {
    rig?.stop();
    if (restore) await restore().catch(() => {});
  }
}
