// Scenario 9 (Phase 4 brief §24, scenario 4): a sensor fault and a communication loss. Each is an
// instrumentation anomaly with its own alert; the equipment's condition is unknown, not abnormal,
// so no mechanical maintenance is proposed and the equipment rule is not evaluated on bad data.
import { AS, AST, MON, msg, ok } from './lib.mjs';
import { alertsFor, anomaliesOf, approveValues, ensureTenantRule, fsmFacility, fsmWorkflow, poll, recsOf, registerAt, ruleAnomaly, sleep, telemetryRig, workOrderFor } from './phase4.mjs';
import { AHU_SETTINGS, RULE, RULE_DOC } from './s6-ahu-filter-condition.mjs';

export const title = 'Scenario 9 (Phase 4): sensor fault and communication loss (instrumentation, not equipment)';

export async function run({ actors, report: t, source }) {
  const { S } = actors;
  const company = S.companyId;
  let restore = null;
  let rig = null;
  try {
    t.step('Setup: a monitored AHU with the filter rule and a DP sensor with a 0-1000 Pa range');
    const facility = await fsmFacility(actors);
    const { assetId, tag } = await registerAt(actors, facility.id, { equipmentType: 'AHU', tagPrefix: 'SCN9-AHU', name: 'Scenario 9 air handling unit', configuration: { fan_drive: 'BELT', fan_speed_control: 'VFD' }, criticality: 'MEDIUM' });
    await approveValues(actors, assetId, source.id, { limits: { 'ahu.final_filter.dp': ['warning_high'] }, settings: AHU_SETTINGS });
    await ensureTenantRule(actors, RULE_DOC);
    restore = await fsmWorkflow(actors, company, { default: 'AUTOMATIC' });
    await S('PATCH', `${AST}/assets/${assetId}/monitoring`, { enabled: true });
    rig = await telemetryRig(actors, {
      facilityId: facility.id, assetId, tag,
      points: [{ parameterKey: 'ahu.supply_fan.run_status' }, { parameterKey: 'ahu.supply_fan.output_frequency' }, { parameterKey: 'ahu.final_filter.dp', range: [0, 1000], staleAfterSeconds: 20 }],
    });

    t.step('1. Normal readings, then the DP sensor reads outside its physical range');
    let dp = 140;
    rig.run(() => ({ 'ahu.supply_fan.run_status': true, 'ahu.supply_fan.output_frequency': 45, 'ahu.final_filter.dp': dp }));
    await sleep(20_000);
    dp = 5000;
    const fault = await poll(async () => (await anomaliesOf(assetId)).find((a) => a.method === 'SENSOR_HEALTH' && a.category === 'SENSOR_FAULT' && a.status === 'ACTIVE'), { seconds: 60, every: 2000 });
    t.must(!!fault, 'a sensor-fault (instrumentation) anomaly is raised once every recent reading is unusable', rig.errors().last ?? '');
    t.check((await ruleAnomaly(assetId, RULE)) === null, 'a reading far above the warning limit raises no equipment anomaly: the readings are flagged out of range, not used');
    const alerts = await poll(async () => { const a = await alertsFor(fault.id); return a.length ? a : null; }, { seconds: 15 });
    t.check(alerts?.[0]?.kind === 'SENSOR' && alerts[0].status === 'OPEN', 'an instrumentation alert (sensor) is open', alerts?.map((a) => `${a.kind} ${a.status}`).join(','));
    const health = (await S('GET', `${MON}/assets/${assetId}/sensor-health`)).body;
    t.check(JSON.stringify(health).includes('SENSOR_FAULT'), 'sensor health shows the fault for the DP point');

    t.step('2. No mechanical maintenance; an instrument check instead');
    const rec = await poll(async () => (await recsOf(S, assetId)).find((x) => x.anomalyId === fault.id), { seconds: 30 });
    t.must(!!rec, 'an instrument check is proposed');
    t.check(rec.path === 'INSTRUMENTATION' && rec.outcome === 'MANUAL_INSPECTION' && !rec.requirementVersion, 'it is on the instrumentation path, with no equipment maintenance requirement', `${rec.path} ${rec.outcome}`);
    t.check((await recsOf(S, assetId)).every((x) => x.path !== 'EQUIPMENT_MAINTENANCE'), 'no equipment maintenance is recommended for this asset');
    let r = await S('POST', `${AS}/recommendations/${rec.id}/decision`, { decision: 'APPROVED', comment: 'Scenario 9: check the DP transmitter' });
    t.check(ok(r), 'the supervisor approves the instrument check', ok(r) ? '' : msg(r));
    t.check((await workOrderFor(S, rec.id, 6)) === null, 'no FSM job is created automatically for it');
    r = await S('POST', `${AS}/work-orders/requests`, { recommendationId: rec.id, comment: 'Scenario 9: send the instrument check to the FSM' });
    t.check(!ok(r) && /requirement/i.test(msg(r)), 'a manual request is refused until a requirement says what the work is (known gap: no approved instrumentation procedure in content)', `${r.status} ${msg(r).slice(0, 120)}`);
    t.note('Gap (testing-and-validation.md): an instrumentation work order needs an approved instrumentation requirement and procedure, which the platform content does not have yet.');

    t.step('3. The sensor is restored: the instrumentation anomaly clears');
    dp = 140;
    const cleared = await poll(async () => (await anomaliesOf(assetId)).find((a) => a.id === fault.id && a.status === 'CLEARED'), { seconds: 60, every: 2000 });
    t.check(!!cleared, 'usable readings clear the sensor-fault anomaly');
    const after = await alertsFor(fault.id);
    t.check(after.every((a) => a.status === 'RESOLVED' || a.status === 'CLOSED'), 'and resolve its alert', after.map((a) => a.status).join(','));

    t.step('4. Communication loss: the gateway goes silent');
    rig.stop();
    await sleep(25_000);
    r = await S('POST', `${MON}/assets/${assetId}/evaluate`, {});
    t.check(ok(r), 'the scheduled evaluation runs without telemetry (here started by hand)', ok(r) ? '' : msg(r));
    const lost = await poll(async () => (await anomaliesOf(assetId)).find((a) => a.method === 'SENSOR_HEALTH' && a.category === 'COMMUNICATION_FAULT' && a.status === 'ACTIVE'), { seconds: 20, every: 2000 });
    t.check(!!lost, 'a communication-fault anomaly is raised for the silent gateway', lost?.type);
    const la = lost ? await alertsFor(lost.id) : [];
    t.check(la[0]?.kind === 'COMMUNICATION', 'with a communication alert', la.map((a) => a.kind).join(','));
    t.check((await ruleAnomaly(assetId, RULE)) === null, 'the equipment rule is not evaluated without data (no false equipment anomaly)');
  } finally {
    rig?.stop();
    if (restore) await restore().catch(() => {});
  }
}
