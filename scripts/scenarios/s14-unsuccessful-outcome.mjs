// Scenario 14 (Phase 6 brief, outcome scenario "unsuccessful"; Demo 4): the work order is completed
// and the work itself verified, but the final filter pressure drop barely changed and stays above
// the approved warning limit. The engine says UNSUCCESSFUL: maintenance completion is not
// maintenance success. The record is finalized NOT_ASSURED and a follow-up is raised.
import { db, msg, ok } from './lib.mjs';
import { concludedOutcome, criteriaOf, decide, eventsAbout, finalize, outcomeView, verifiedFilterRecord } from './phase6.mjs';

export const title = 'Scenario 14 (Phase 6): work completed, outcome unsuccessful';

export async function run({ actors, report: t, source }) {
  const { A, B, S } = actors;

  t.step('1. Work done and verified: final filter 300 → 290 Pa (test readings)');
  const rec = await verifiedFilterRecord(actors, source, { tagPrefix: 'SCN14-AHU', name: 'Scenario 14 AHU', answers: { 'pre.ff_dp': 300, 'post.ff_dp': 290 } });
  let v = await outcomeView(S, rec.recordId);
  t.check(v.record.executionStatus === 'COMPLETED' && v.record.verificationStatus === 'VERIFIED', 'the work order is complete and the work verified', `${rec.record.recordNumber}: ${v.record.executionStatus} / ${v.record.verificationStatus}`);

  t.step('2. The engine compares before and after');
  v = await concludedOutcome(S, rec.recordId);
  t.must(!!v, 'the outcome is assessed after the observation window', v ? v.stage.stage : 'no conclusion in time');
  const crit = criteriaOf(v);
  t.check(v.assessment.classification === 'UNSUCCESSFUL', 'the classification is UNSUCCESSFUL', `${v.assessment.classification}: ${v.assessment.explanation}`);
  t.check(crit.ff_dp_reduced === 'FAIL' && crit.ff_dp_below_warning === 'FAIL', 'the reduction is below the approved minimum and the reading stays above the warning limit', `ff_dp_reduced=${crit.ff_dp_reduced} ff_dp_below_warning=${crit.ff_dp_below_warning}`);
  t.check(v.record.outcomeStatus === 'UNSUCCESSFUL' && v.record.finalOutcome === null, 'completion and verification did not turn into a success', `${v.record.outcomeStatus}`);

  t.step('3. Override is controlled: the automated result is kept');
  let r = await decide(S, rec.recordId, { kind: 'OVERRIDE', finalOutcome: 'SUCCESSFUL', reason: 'Scenario 14: supervisor tries to override', explanation: 'A supervisor is not allowed to override an outcome result.' });
  t.check([403, 409].includes(r.status) && /engineer/i.test(msg(r)), 'a supervisor cannot override the outcome (only an HVAC engineer)', `${r.status} ${msg(r)}`);
  r = await decide(A, rec.recordId, { kind: 'OVERRIDE', finalOutcome: 'SUCCESSFUL', reason: 'short', explanation: 'too short' });
  t.check([400, 409].includes(r.status) && /reason|explanation/i.test(msg(r)), 'an override without a sufficient reason and engineering explanation is refused', `${r.status} ${msg(r)}`);

  t.step('4. Engineer approval and finalization: NOT_ASSURED with follow-up');
  r = await decide(A, rec.recordId, { kind: 'APPROVE', reason: 'Scenario 14: confirmed unsuccessful; follow-up needed' });
  t.check(ok(r), 'an HVAC engineer approves the UNSUCCESSFUL result', ok(r) ? '' : msg(r));
  r = await finalize(B, rec.recordId);
  t.must(ok(r), 'the record is finalized', ok(r) ? '' : msg(r));
  t.check(r.body.finalOutcome === 'UNSUCCESSFUL' && r.body.assuranceStatus === 'NOT_ASSURED', 'final outcome UNSUCCESSFUL, assurance status NOT_ASSURED', `${r.body.finalOutcome} ${r.body.assuranceStatus}`);
  t.check(!!r.body.followUpRecommendationId, 'a follow-up recommendation is raised for the engineer to decide the next work', r.body.followUpRecommendationId ?? 'none');
  const ev = await eventsAbout(db, 'hvactor.assurance.AssuranceOutcomeGenerated.v1', 'assuranceRecordId', rec.recordId);
  t.check(ev.some((e) => e.payload.data.finalOutcome === 'UNSUCCESSFUL'), 'the event reports UNSUCCESSFUL', `${ev.length} event(s)`);
  const dash = (await S('GET', `/api/assurance/v1/outcome-assurance/dashboard`)).body;
  t.check(!!dash && JSON.stringify(dash).includes('UNSUCCESSFUL'), 'the assurance dashboard counts unsuccessful outcomes');
  t.note(`record ${rec.record.recordNumber} (${rec.recordId}), asset ${rec.tag}`);
}
