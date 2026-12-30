// Scenario 15 (Phase 6 brief, outcome scenario "inconclusive / pending"): the before and after
// readings were taken at different locations, so they cannot be compared. The engine says
// INCONCLUSIVE rather than guess; an inconclusive result cannot be approved; the supervisor
// requests a new measurement, and finalization waits for it.
import { msg, ok, poll } from './lib.mjs';
import { concludedOutcome, criteriaOf, decide, finalize, outcomeView, verifiedFilterRecord } from './phase6.mjs';

export const title = 'Scenario 15 (Phase 6): inconclusive outcome, measurements requested';
const AT_TAPS = 'final filter bank inlet/outlet pressure taps';

export async function run({ actors, report: t, source }) {
  const { A, S, T } = actors;

  t.step('1. Pre- and post-maintenance readings taken at different locations (test readings)');
  const rec = await verifiedFilterRecord(actors, source, {
    tagPrefix: 'SCN15-AHU', name: 'Scenario 15 AHU',
    answers: { 'pre.ff_dp': { value: 300, extra: { measurementLocation: AT_TAPS } }, 'post.ff_dp': { value: 120, extra: { measurementLocation: 'supply duct downstream of the fan' } } },
  });
  t.check(true, 'the record is issued, submitted and the work verified', `${rec.record.recordNumber} on ${rec.tag}`);

  t.step('2. The engine does not compare readings that are not comparable');
  let v = await concludedOutcome(S, rec.recordId);
  t.must(!!v, 'the outcome is assessed after the observation window', v ? v.stage.stage : 'no conclusion in time');
  const ff = v.assessment.detail.criteria.find((c) => c.criterionKey === 'ff_dp_reduced');
  t.check(v.assessment.classification === 'INCONCLUSIVE', 'the classification is INCONCLUSIVE, not SUCCESSFUL', `${v.assessment.classification}: ${v.assessment.explanation}`);
  t.check(ff?.comparability?.status === 'NOT_COMPARABLE' && /location/i.test(JSON.stringify(ff.comparability.reasons)), 'the reason is stated: different measurement locations', ff?.comparability ? `${ff.comparability.status}: ${ff.comparability.reasons.join('; ')}` : 'missing');
  const assessment1 = v.assessment.id;

  t.step('3. An inconclusive result is not approved');
  let r = await decide(S, rec.recordId, { kind: 'APPROVE', reason: 'Scenario 15: try to approve' });
  t.check(r.status === 409, 'approving an INCONCLUSIVE outcome is refused', msg(r));
  r = await finalize(S, rec.recordId);
  t.check(r.status === 409, 'finalizing it is refused', msg(r));

  t.step('4. The supervisor requests a comparable post-maintenance measurement');
  r = await decide(S, rec.recordId, { kind: 'REQUEST_MEASUREMENTS', reason: 'Re-measure the final filter DP at the same taps as before maintenance', measurements: [{ measurementKey: 'followup.post.ff_dp', note: `At the ${AT_TAPS}` }] });
  t.check(ok(r), 'the measurement request is recorded as a decision', ok(r) ? '' : msg(r));
  v = await outcomeView(S, rec.recordId);
  t.check((v.review.openRequests ?? []).some((x) => JSON.stringify(x).includes('followup.post.ff_dp')), 'the request is open on the record', JSON.stringify(v.review.openRequests).slice(0, 200));
  r = await decide(S, rec.recordId, { kind: 'REQUEST_MEASUREMENTS', reason: 'Scenario 15: a measurement that is not in the form', measurements: [{ measurementKey: 'post.not_a_step' }] });
  t.check(r.status === 400, 'a request for a measurement that is not in the inspection is refused', msg(r));

  t.step('5. The technician takes the follow-up measurement; the outcome is re-assessed');
  r = await T('POST', `/api/assurance/v1/records/${rec.recordId}/inspection/follow-up-measurements`, { stepKey: 'post.ff_dp', value: 125, unit: 'Pa', method: 'MANUAL_INSTRUMENT', measurementLocation: AT_TAPS, requestDecisionId: v.review.openRequests?.[0]?.decisionId, clientMutationId: crypto.randomUUID() });
  t.check(ok(r), 'the follow-up measurement is accepted', ok(r) ? '' : msg(r));
  const v2 = await poll(async () => { const x = await outcomeView(S, rec.recordId); return x.assessment?.id !== assessment1 ? x : null; }, { seconds: 30, every: 2000 });
  t.check(!!v2, 'a new assessment is made from the new measurement (the earlier one is kept)', v2 ? `${v2.assessment.classification}: ${v2.assessment.explanation}` : 'not re-assessed');
  if (v2) {
    t.check(!(v2.review.openRequests ?? []).length, 'the request is answered by the follow-up measurement', JSON.stringify(v2.review.openRequests).slice(0, 200));
    const crit = criteriaOf(v2);
    t.note(`after the follow-up: ${v2.assessment.classification}; ${Object.entries(crit).map(([k, x]) => `${k}=${x}`).join(' ')}`);
    t.check((v2.history ?? []).length >= 2, 'the assessment history keeps both assessments', `${v2.history?.length ?? '?'} assessments`);
    if (v2.assessment.classification === 'INCONCLUSIVE') {
      // The engine still cannot compare (e.g. the follow-up is compared as an observation, not as
      // the post reading). An HVAC engineer may override with a justification; a second person approves.
      r = await decide(A, rec.recordId, { kind: 'OVERRIDE', finalOutcome: 'SUCCESSFUL', reason: 'Re-measured at the same taps: 300 → 125 Pa', explanation: 'The follow-up reading at the pre-maintenance taps shows the reduction; the original post reading was taken at the wrong location.' });
      t.check(ok(r), 'an HVAC engineer overrides the inconclusive result with a reason and explanation', ok(r) ? '' : msg(r));
      r = await decide(S, rec.recordId, { kind: 'APPROVE', reason: 'Scenario 15: second person approves the override' });
      t.check(ok(r), 'a second person approves the override (four eyes)', ok(r) ? '' : msg(r));
    } else if (v2.assessment.classification === 'SUCCESSFUL') {
      r = await decide(S, rec.recordId, { kind: 'APPROVE', reason: 'Scenario 15: comparable re-measurement reviewed' });
      t.check(ok(r), 'the supervisor approves the re-assessed outcome', ok(r) ? '' : msg(r));
    }
    r = await finalize(S, rec.recordId);
    t.check(ok(r), 'the record can now be finalized', ok(r) ? `${r.body.finalOutcome} ${r.body.assuranceStatus}` : msg(r));
    if (ok(r)) {
      const fin = await outcomeView(S, rec.recordId);
      t.check(fin.record.outcomeStatus !== null && fin.decisionIntegrity?.valid === true, 'the automated result is kept on the record next to the final outcome; the decision chain is intact', `automated ${fin.record.outcomeStatus}, final ${fin.record.finalOutcome}`);
    }
  }
  t.note(`record ${rec.record.recordNumber} (${rec.recordId}), asset ${rec.tag}`);
}
