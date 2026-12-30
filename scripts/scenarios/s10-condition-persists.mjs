// Scenario 10 (Phase 4 brief §24, scenario 5): maintenance is completed and verified, but the
// condition persists. The work is done; the outcome is PERSISTS; the anomaly stays open and cannot
// be resolved by maintenance. This scenario uses no FSM job (the record is issued in assurance):
// detection, alerts and monitoring after maintenance do not depend on the FSM.
import { AS, MON, completeForm, db, inspection, msg, ok, recommendationToRecord } from './lib.mjs';
import { alertsFor, poll, proposedFor, ruleAnomaly, sessionsOf, sleep } from './phase4.mjs';
import { FILTER_ANSWERS, REQ, RULE, ahuFilterSetup, rising } from './s6-ahu-filter-condition.mjs';

export const title = 'Scenario 10 (Phase 4): maintenance completed but the condition persists';

export async function run({ actors, report: t, source }) {
  const { S, T } = actors;
  let rig = null;
  try {
    t.step('Setup: a monitored AHU with the scenario rule (no FSM job in this scenario)');
    const setup = await ahuFilterSetup(actors, source, { tagPrefix: 'SCN10-AHU', name: 'Scenario 10 air handling unit' });
    rig = setup.rig;
    const { assetId, tag } = setup;
    t.must(setup.ready.after.issuable, 'the filter procedure can be issued for this AHU', tag);

    t.step('1. The filter condition is detected');
    const dp = rising(255, 2, 300);
    rig.run(() => ({ 'ahu.supply_fan.run_status': true, 'ahu.supply_fan.output_frequency': 45, 'ahu.final_filter.dp': dp() }));
    const anomaly = await poll(async () => { const a = await ruleAnomaly(assetId, RULE); return a?.status === 'ACTIVE' ? a : null; }, { seconds: 120, every: 2000 });
    t.must(!!anomaly, 'the anomaly is raised', rig.errors().last ?? '');
    const rec = await proposedFor(S, assetId, anomaly.id);
    t.must(!!rec, 'the filter recommendation is proposed');

    t.step('2. The supervisor approves and issues the record (no FSM)');
    const flow = await recommendationToRecord(actors, assetId, REQ);
    t.must(flow.issued?.status === 201, 'the record is issued from the approved recommendation', flow.issued ? `${flow.issued.status} ${ok(flow.issued) ? '' : msg(flow.issued)}` : 'no recommendation');
    const recordId = flow.issued.body.record.id;

    t.step('3. The work is done and submitted, but the readings stay high');
    const insp = inspection(T, recordId);
    t.must((await insp.start()).status === 201, 'the technician starts the inspection');
    // The filters were replaced but the pressure drop did not fall: e.g. a damper or a sensor
    // problem the filter work does not address. The technician reports what was done.
    await completeForm(insp, { ...FILTER_ANSWERS, 'post.ff_dp': 290, 'exec.batch': 'Scenario 10 filter batch (test)' }, { skip: ['prep.asset_label'], tag });
    let r = await insp.submit();
    t.must(ok(r), 'the technician submits the inspection (the work order is complete)', ok(r) ? '' : msg(r));
    r = await S('POST', `${AS}/records/${recordId}/verification/review`, { decision: 'VERIFY', note: 'Scenario 10: the work itself was done as the procedure says' });
    t.check(ok(r) && r.body.verificationStatus === 'VERIFIED', 'the supervisor verifies the work itself', ok(r) ? '' : msg(r));

    t.step('4. Monitoring after maintenance: the condition persists');
    const session = await poll(async () => (await sessionsOf(S, anomaly.id))[0], { seconds: 20 });
    t.must(session?.status === 'OBSERVING', 'the inspection submission starts the observation (no FSM job needed)', `${session?.trigger} ${session?.status}`);
    t.check(session.trigger === 'INSPECTION_SUBMITTED' && !session.fsmJobNumber, 'the session was started by the inspection, not by an FSM job');
    await sleep(Math.max(0, Date.parse(session.windowEndsAt) - Date.now()) + 2000);
    const done = await poll(async () => { const s = (await sessionsOf(S, anomaly.id))[0]; return s?.status === 'CONCLUDED' ? s : null; }, { seconds: 40, every: 2000 });
    t.check(done?.outcome === 'PERSISTS' && done.counts.triggered >= 1, 'the rule kept triggering after the work: PERSISTS is recorded', `${done?.outcome} ${JSON.stringify(done?.counts)}`);

    t.step('5. The anomaly stays unresolved');
    const a = await ruleAnomaly(assetId, RULE);
    t.check(a.status === 'ACTIVE', 'the anomaly is still open: completion and verification are not success', a.status);
    r = await S('POST', `${MON}/anomalies/${anomaly.id}/resolve-by-maintenance`, { sessionId: done.id, note: 'Scenario 10: try to resolve anyway' });
    t.check(r.status === 409, 'resolution by maintenance is refused while the condition persists', msg(r));
    const alerts = await alertsFor(anomaly.id);
    t.check(alerts.length > 0 && alerts.every((x) => x.status === 'OPEN' || x.status === 'ACKNOWLEDGED'), 'its alert stays open', alerts.map((x) => x.status).join(','));
    const hist = (await S('GET', `${MON}/anomalies/${anomaly.id}`)).body;
    const obs = hist.events.find((e) => e.eventType === 'RECOVERY_OBSERVED');
    t.check(obs?.payload?.outcome === 'PERSISTS', 'the anomaly history records the PERSISTS observation', obs?.payload?.outcome);
    const rec2 = await db.rows(`SELECT execution_status::text s, verification_status::text v FROM assurance_records WHERE id = $1`, recordId);
    t.check(rec2[0]?.v === 'VERIFIED', 'the record keeps its own status: the work is verified, separately from the condition', `${rec2[0]?.s} / ${rec2[0]?.v}`);
    const ev = await db.rows(`SELECT payload->'data'->>'outcome' o FROM outbox_events WHERE event_type = 'hvactor.assurance.PostMaintenanceObservationCompleted.v1' AND payload->'data'->>'anomalyId' = $1`, anomaly.id);
    t.check(ev[0]?.o === 'PERSISTS', 'the observation is published as an event, with no success outcome', ev[0]?.o);
  } finally {
    rig?.stop();
  }
}
