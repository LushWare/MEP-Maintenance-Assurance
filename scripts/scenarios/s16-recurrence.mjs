// Scenario 16 (Phase 6 brief, outcome scenario "recurring"): the filter condition is detected,
// maintenance is done and verified, the condition clears, the outcome is approved and finalized
// SUCCESSFUL, and then the same condition comes back. The recurrence is detected and linked to the
// maintenance; the sealed record is not rewritten; a reviewer reopens it, which raises a follow-up.
// Live test telemetry through a provisioned gateway (simulated readings, not site equipment).
import { AS, MON, completeForm, db, inspection, msg, ok, recommendationToRecord } from './lib.mjs';
import { poll, proposedFor, ruleAnomaly, sessionsOf, sleep } from './phase4.mjs';
import { concludedOutcome, decide, finalize, outcomeView, OA } from './phase6.mjs';
import { FILTER_ANSWERS, REQ, RULE, ahuFilterSetup, rising } from './s6-ahu-filter-condition.mjs';

export const title = 'Scenario 16 (Phase 6): condition recurs after a successful, finalized maintenance';

export async function run({ actors, report: t, source }) {
  const { A, S, T } = actors;
  let rig = null;
  try {
    t.step('Setup: a monitored AHU with the scenario rule and live test telemetry');
    const setup = await ahuFilterSetup(actors, source, { tagPrefix: 'SCN16-AHU', name: 'Scenario 16 air handling unit', criticality: 'MEDIUM' });
    rig = setup.rig;
    const { assetId, tag } = setup;
    t.must(setup.ready.after.issuable, 'the filter procedure can be issued for this AHU', tag);

    t.step('1. The condition is detected (DP rising above the approved warning limit)');
    const dp = rising(255, 2, 300);
    rig.run(() => ({ 'ahu.supply_fan.run_status': true, 'ahu.supply_fan.output_frequency': 45, 'ahu.final_filter.dp': dp() }));
    const first = await poll(async () => { const a = await ruleAnomaly(assetId, RULE); return a?.status === 'ACTIVE' ? a : null; }, { seconds: 120, every: 2000 });
    t.must(!!first, 'the anomaly is raised', rig.errors().last ?? '');
    t.must(!!(await proposedFor(S, assetId, first.id)), 'the filter recommendation is proposed');

    t.step('2. Maintenance: record issued, filters replaced, readings fall, work verified');
    const flow = await recommendationToRecord(actors, assetId, REQ);
    t.must(flow.issued?.status === 201, 'the record is issued from the approved recommendation', flow.issued ? (ok(flow.issued) ? flow.issued.body.record.recordNumber : msg(flow.issued)) : 'no recommendation');
    const recordId = flow.issued.body.record.id;
    const insp = inspection(T, recordId);
    t.must((await insp.start()).status === 201, 'the technician starts the inspection');
    // After the replacement the DP readings drop well below the warning limit.
    rig.run(() => ({ 'ahu.supply_fan.run_status': true, 'ahu.supply_fan.output_frequency': 45, 'ahu.final_filter.dp': 120 + Math.round(Math.random() * 4) }));
    await completeForm(insp, { ...FILTER_ANSWERS, 'pre.ff_dp': 290, 'post.ff_dp': 122, 'exec.batch': 'Scenario 16 filter batch (test)' }, { skip: ['prep.asset_label'], tag });
    let r = await insp.submit();
    t.must(ok(r), 'the technician submits', ok(r) ? '' : msg(r));
    r = await S('POST', `${AS}/records/${recordId}/verification/review`, { decision: 'VERIFY', note: 'Scenario 16: work checked' });
    t.check(ok(r), 'the supervisor verifies the work', ok(r) ? '' : msg(r));

    t.step('3. Monitoring after maintenance and the outcome');
    const cleared = await poll(async () => { const a = await ruleAnomaly(assetId, RULE); return a && a.id === first.id && a.status !== 'ACTIVE' ? a : null; }, { seconds: 90, every: 2000 });
    t.check(!!cleared, 'the anomaly clears once the condition no longer holds', cleared?.status ?? 'still active');
    const session = await poll(async () => { const s = (await sessionsOf(S, first.id))[0]; return s?.status === 'CONCLUDED' ? s : null; }, { seconds: 120, every: 2000 });
    t.check(session?.outcome === 'APPARENTLY_RECOVERED', 'monitoring after maintenance concludes APPARENTLY_RECOVERED (not "fixed")', `${session?.outcome}`);
    const v = await concludedOutcome(S, recordId, { seconds: 150 });
    t.must(!!v, 'the outcome is assessed', v ? v.stage.stage : 'no conclusion in time');
    const stable = v.assessment.detail.criteria.find((c) => c.criterionKey === 'ff_dp_stable');
    t.check(stable?.result === 'PASS', 'the telemetry stability criterion passes on the live readings in the window', stable ? `${stable.result}: ${stable.explanation}` : 'missing');
    t.check(v.assessment.classification === 'SUCCESSFUL', 'the outcome is SUCCESSFUL', `${v.assessment.classification}: ${v.assessment.explanation}`);
    r = await decide(S, recordId, { kind: 'APPROVE', reason: 'Scenario 16: outcome reviewed' });
    t.check(ok(r), 'the supervisor approves', ok(r) ? '' : msg(r));
    r = await finalize(S, recordId);
    t.must(ok(r) && r.body.finalOutcome === 'SUCCESSFUL', 'the record is finalized SUCCESSFUL', ok(r) ? r.body.finalOutcome : msg(r));
    const sealedSha = r.body.snapshotSha256;

    t.step('4. The condition comes back');
    await sleep(3000);
    const dp2 = rising(260, 2, 310);
    rig.run(() => ({ 'ahu.supply_fan.run_status': true, 'ahu.supply_fan.output_frequency': 45, 'ahu.final_filter.dp': dp2() }));
    const second = await poll(async () => { const a = await ruleAnomaly(assetId, RULE); return a && a.id !== first.id && a.status === 'ACTIVE' ? a : null; }, { seconds: 120, every: 2000 });
    t.must(!!second, 'the condition is raised again', rig.errors().last ?? '');
    t.check(second.occurrence >= 2, 'it is a new occurrence of the same condition, linked to the previous one', `occurrence ${second.occurrence}`);
    const recs = await poll(async () => { const x = await db.rows(`SELECT anomaly_id a, maintained_anomaly_id m, assurance_record_id r, interval_seconds i, within_window w FROM maintenance_recurrences WHERE anomaly_id = $1`, second.id); return x.length ? x : null; }, { seconds: 20 });
    t.check(recs?.[0]?.m === first.id && recs[0].r === recordId, 'a recurrence after maintenance is recorded, naming the maintained anomaly and the assurance record', recs ? `after ${recs[0].i} s` : 'none');
    const hist = (await S('GET', `${MON}/anomalies/${second.id}`)).body;
    t.check(hist.events.some((e) => e.eventType === 'RECURRED_AFTER_MAINTENANCE') && hist.historyIntegrity?.valid === true, 'the new anomaly history records RECURRED_AFTER_MAINTENANCE, with an intact hash chain', JSON.stringify(hist.historyIntegrity));
    const old = (await S('GET', `${MON}/anomalies/${first.id}`)).body;
    t.check(old.events.some((e) => e.eventType === 'RECURRED_AFTER_MAINTENANCE') && old.historyIntegrity?.valid === true, 'so does the maintained anomaly (hash chain intact)', JSON.stringify(old.historyIntegrity));
    const ev = await db.rows(`SELECT 1 FROM outbox_events WHERE event_type = 'hvactor.assurance.AnomalyRecurrenceDetected.v1' AND payload->'data'->>'anomalyId' = $1`, second.id);
    t.check(ev.length === 1, 'the recurrence is published as an event');

    t.step('5. The sealed record is not rewritten; a reviewer reopens it');
    const sealed = await outcomeView(S, recordId);
    t.check(sealed.record.finalOutcome === 'SUCCESSFUL' && sealed.record.snapshotSha256 === sealedSha, 'the finalized record keeps its sealed result and snapshot (history is not rewritten)');
    r = await S('POST', `${OA}/records/${recordId}/reopen`, { reason: 'The filter condition recurred after the maintenance (scenario 16)' });
    t.check(ok(r) && !!r.body.followUpRecommendationId, 'the supervisor reopens the record; a follow-up recommendation is raised', ok(r) ? r.body.followUpRecommendationId : msg(r));
    r = await A('POST', `${OA}/records/${recordId}/reopen`, { reason: 'A second reopen of the same record' });
    t.check(r.status === 409, 'a record is reopened once', msg(r));
    const after = await outcomeView(S, recordId);
    t.check(after.decisions.some((d) => d.kind === 'REOPEN') && after.decisionIntegrity?.valid === true && after.record.snapshotSha256 === sealedSha, 'the reopen is a decision in the chain; the sealed snapshot is unchanged');
    t.note(`record ${flow.issued.body.record.recordNumber} (${recordId}), asset ${tag}, anomalies ${first.id} → ${second.id}`);
  } finally {
    rig?.stop();
  }
}
