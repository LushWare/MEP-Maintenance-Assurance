// Scenario 13 (Phase 6 brief, outcome scenario "partially successful"): the work improved the
// final filter pressure drop by more than the approved minimum, but it is still above the approved
// warning limit. The engine says PARTIALLY_SUCCESSFUL and which criterion failed; an HVAC engineer
// must review it; finalizing raises a follow-up recommendation.
import { db, msg, ok } from './lib.mjs';
import { concludedOutcome, criteriaOf, decide, eventsAbout, finalize, outcomeView, verifiedFilterRecord } from './phase6.mjs';

export const title = 'Scenario 13 (Phase 6): partially successful outcome with follow-up';

export async function run({ actors, report: t, source }) {
  const { A, S } = actors;

  t.step('1. Work done and verified: final filter 420 → 270 Pa (improved, still above the approved warning limit; test readings)');
  const rec = await verifiedFilterRecord(actors, source, { tagPrefix: 'SCN13-AHU', name: 'Scenario 13 AHU', answers: { 'pre.ff_dp': 420, 'post.ff_dp': 270 } });
  t.check(true, 'the record is issued, submitted and the work verified', `${rec.record.recordNumber} on ${rec.tag}`);

  t.step('2. The engine classifies the result');
  const v = await concludedOutcome(S, rec.recordId);
  t.must(!!v, 'the outcome is assessed after the observation window', v ? v.stage.stage : 'no conclusion in time');
  const crit = criteriaOf(v);
  t.check(v.assessment.classification === 'PARTIALLY_SUCCESSFUL', 'the classification is PARTIALLY_SUCCESSFUL', `${v.assessment.classification}: ${v.assessment.explanation}`);
  t.check(crit.ff_dp_reduced === 'PASS' && crit.ff_dp_below_warning === 'FAIL', 'it says what improved and which mandatory criterion failed', `ff_dp_reduced=${crit.ff_dp_reduced} ff_dp_below_warning=${crit.ff_dp_below_warning}`);
  t.check(/ff_dp_below_warning|warning/i.test(v.assessment.explanation), 'the explanation names the failed criterion', v.assessment.explanation);
  t.check(v.record.executionStatus === 'COMPLETED' && v.record.verificationStatus === 'VERIFIED', 'the work is completed and verified, and the outcome is still not successful', `${v.record.executionStatus} / ${v.record.verificationStatus} / ${v.assessment.classification}`);
  t.check(v.exceptions.some((x) => x.category === 'FAILED_ACCEPTANCE_CRITERION' && x.subjectKey === 'ff_dp_below_warning'), 'a FAILED_ACCEPTANCE_CRITERION exception is open for the failed criterion', v.exceptions.map((x) => `${x.category}:${x.subjectKey}`).join(', '));

  t.step('3. Only an HVAC engineer can approve a result other than SUCCESSFUL');
  t.check(v.review.requirement === 'ENGINEER' || v.review.requirement === 'DUAL', 'the review requirement is raised to an HVAC engineer', `${v.review.requirement}: ${v.review.reasons.join('; ')}`);
  let r = await decide(S, rec.recordId, { kind: 'APPROVE', reason: 'Scenario 13: supervisor approval' });
  const afterS = await outcomeView(S, rec.recordId);
  t.check(!afterS.review.approval.satisfied, 'a supervisor approval alone does not satisfy the requirement', ok(r) ? afterS.review.approval.missing.join('; ') : msg(r));
  r = await finalize(S, rec.recordId);
  t.check(r.status === 409, 'finalizing without the engineer is refused', msg(r));
  r = await decide(A, rec.recordId, { kind: 'APPROVE', reason: 'Scenario 13: engineer reviewed the partial improvement' });
  t.check(ok(r), 'an HVAC engineer approves the PARTIALLY_SUCCESSFUL result', ok(r) ? '' : msg(r));

  t.step('4. Finalize: PARTIALLY_ASSURED, and a follow-up is raised');
  r = await finalize(A, rec.recordId);
  t.must(ok(r), 'the engineer finalizes the record', ok(r) ? '' : msg(r));
  t.check(r.body.finalOutcome === 'PARTIALLY_SUCCESSFUL' && r.body.assuranceStatus === 'PARTIALLY_ASSURED', 'final outcome PARTIALLY_SUCCESSFUL, assurance status PARTIALLY_ASSURED', `${r.body.finalOutcome} ${r.body.assuranceStatus}`);
  t.check(!!r.body.followUpRecommendationId, 'a follow-up engineering-review recommendation is raised', r.body.followUpRecommendationId ?? 'none');
  if (r.body.followUpRecommendationId) {
    const fu = await db.rows(`SELECT outcome::text o, status::text s, asset_id a FROM maintenance_recommendations WHERE id = $1`, r.body.followUpRecommendationId);
    t.check(fu[0]?.o === 'ENGINEERING_REVIEW' && fu[0]?.a === rec.assetId && fu[0]?.s === 'PROPOSED', 'the follow-up is an ENGINEERING_REVIEW proposal on the same asset, for a person to decide', `${fu[0]?.o} ${fu[0]?.s}`);
  }
  const ev = await eventsAbout(db, 'hvactor.assurance.AssuranceOutcomeGenerated.v1', 'assuranceRecordId', rec.recordId);
  t.check(ev.some((e) => e.payload.data.finalOutcome === 'PARTIALLY_SUCCESSFUL' && e.payload.data.classification === 'PARTIALLY_SUCCESSFUL'), 'the outcome event carries the partial result, never a success', `${ev.length} event(s)`);
  t.note(`record ${rec.record.recordNumber} (${rec.recordId}), asset ${rec.tag}`);
}
