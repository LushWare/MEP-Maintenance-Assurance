// Scenario 12 (Phase 6 brief, outcome scenario "successful"; Demo 3): pre- and post-maintenance
// measurements are compared against the approved criteria, the outcome is classified SUCCESSFUL by
// the deterministic engine, a supervisor who did not do the work approves it, and the record is
// finalized and sealed. Completion, verification of the work and the outcome stay separate.
import { createRequire } from 'node:module';
import { AS, db, msg, ok } from './lib.mjs';
import { OA, concludedOutcome, criteriaOf, decide, eventsAbout, finalize, outcomeView, verifiedFilterRecord } from './phase6.mjs';

export const title = 'Scenario 12 (Phase 6): successful maintenance outcome, approved and finalized';

export async function run({ actors, report: t, source }) {
  const { A, S, T } = actors;

  t.step('1. Work done and verified: final filter 280 → 120 Pa, pre-filter 170 → 80 Pa (test readings)');
  const rec = await verifiedFilterRecord(actors, source, { tagPrefix: 'SCN12-AHU', name: 'Scenario 12 AHU', criticality: 'MEDIUM' });
  t.check(true, 'the record is issued, the inspection submitted and the work verified', `${rec.record.recordNumber} on ${rec.tag}`);
  let v = await outcomeView(S, rec.recordId);
  t.check(v.record.executionStatus === 'COMPLETED' && v.record.verificationStatus === 'VERIFIED', 'execution and verification of the work are recorded on their own', `${v.record.executionStatus} / ${v.record.verificationStatus}`);
  t.check(v.record.finalOutcome === null && v.record.sealedAt === null, 'completion and verification do not set a final outcome');

  t.step('2. The outcome engine compares before and after and concludes once the observation window closes');
  v = await concludedOutcome(S, rec.recordId);
  t.must(!!v, 'the outcome is assessed after the observation window', v ? v.stage.stage : 'no conclusion in time (is VERIFICATION_WINDOW_CHECK_SECONDS short on this stack?)');
  const crit = criteriaOf(v);
  t.check(v.assessment.classification === 'SUCCESSFUL', 'the classification is SUCCESSFUL', `${v.assessment.classification}: ${v.assessment.explanation}`);
  t.check(['ff_dp_reduced', 'pf_dp_reduced', 'ff_dp_below_warning', 'pf_dp_below_warning', 'required_steps', 'required_evidence', 'no_open_major_defect'].every((k) => crit[k] === 'PASS'), 'every mandatory criterion passed against the approved values', Object.entries(crit).map(([k, x]) => `${k}=${x}`).join(' '));
  const ff = v.assessment.detail.criteria.find((c) => c.criterionKey === 'ff_dp_reduced');
  t.check(ff?.comparison?.verdict === 'IMPROVED' && ff.limitSource?.kind === 'SETTING' && ff.comparability?.status !== 'NOT_COMPARABLE', 'the before/after comparison names the approved minimum it used and its comparability', ff ? `${ff.explanation}; ${ff.comparability?.status}` : 'missing');
  t.check(/^[a-f0-9]{64}$/.test(v.assessment.inputsSha256 ?? '') && !!v.assessment.engineVersion, 'the assessment stores its input hash and engine version (reproducible)', v.assessment.engineVersion);
  const stable = v.assessment.detail.criteria.find((c) => c.criterionKey === 'ff_dp_stable');
  t.check(stable && stable.mandatory === false && stable.result !== 'PASS', 'the telemetry stability criterion is not passed without telemetry: it is stated, not assumed', stable ? `${stable.result}: ${stable.explanation}` : 'missing');
  t.check(v.exceptions.some((x) => x.subjectKey === 'ff_dp_stable' && x.blocking === false), 'the missing telemetry is an open, non-blocking exception for a person to see', v.exceptions.map((x) => `${x.category}:${x.subjectKey}`).join(', '));

  t.check(v.record.assuranceStatus === 'AWAITING_OUTCOME' && v.record.finalOutcome === null, 'an automated SUCCESSFUL is not yet ASSURED: the record awaits the outcome decision (DEF-004)', `${v.record.assuranceStatus}`);

  t.step('3. Review: segregation of duties, then approval by the supervisor');
  t.check(v.review.requirement === 'SUPERVISOR' && v.review.finalize.allowed === false, 'the review policy requires a supervisor approval; finalization waits for it', `${v.review.requirement}: ${v.review.finalize.reason}`);
  let r = await finalize(S, rec.recordId);
  t.check(r.status === 409, 'finalizing before the approval is refused', msg(r));
  r = await decide(T, rec.recordId, { kind: 'APPROVE' });
  t.check(r.status === 403, 'the technician who did the work cannot approve its outcome', `${r.status}`);
  r = await decide(S, rec.recordId, { kind: 'APPROVE', reason: 'Scenario 12: readings and photos reviewed' });
  t.check(ok(r), 'the supervisor approves the SUCCESSFUL outcome', ok(r) ? '' : msg(r));
  r = await decide(S, rec.recordId, { kind: 'APPROVE' });
  t.check(r.status === 409, 'the same person cannot approve twice', msg(r));

  t.step('4. Finalize: the record is sealed with a snapshot hash');
  r = await finalize(S, rec.recordId);
  t.must(ok(r), 'the supervisor finalizes the record', ok(r) ? '' : msg(r));
  t.check(r.body.finalOutcome === 'SUCCESSFUL' && r.body.assuranceStatus === 'ASSURED' && /^[a-f0-9]{64}$/.test(r.body.snapshotSha256 ?? ''), 'final outcome SUCCESSFUL, assurance status ASSURED, sealed snapshot hashed', `${r.body.finalOutcome} ${r.body.assuranceStatus}`);
  t.check(r.body.followUpRecommendationId === null, 'no follow-up is raised for a successful outcome');
  v = await outcomeView(S, rec.recordId);
  t.check(!!v.record.sealedAt && v.record.finalOutcome === 'SUCCESSFUL' && v.record.outcomeStatus === 'SUCCESSFUL', 'the automated result and the final outcome are both on the record', `${v.record.outcomeStatus} / ${v.record.finalOutcome}`);
  t.check(v.decisionIntegrity?.valid === true && v.decisions.map((d) => d.kind).join(',') === 'APPROVE,FINALIZE', 'the decision chain (approve, finalize) is intact', `${v.decisions.map((d) => d.kind).join(',')} ${JSON.stringify(v.decisionIntegrity)}`);
  const sealed = await db.rows(`SELECT final_snapshot fs, snapshot_sha256 sha FROM assurance_records WHERE id = $1`, rec.recordId);
  const { canonicalJson } = createRequire(import.meta.url)('../../packages/assurance-contracts');
  const { createHash } = await import('node:crypto');
  t.check(createHash('sha256').update(canonicalJson(sealed[0].fs)).digest('hex') === sealed[0].sha, 'the stored snapshot re-hashes to the recorded SHA-256', sealed[0].sha.slice(0, 16));

  t.step('5. A final record is not changed: further decisions are refused, an amendment is added');
  r = await finalize(S, rec.recordId);
  t.check(r.status === 409, 'it cannot be finalized again', msg(r));
  r = await decide(S, rec.recordId, { kind: 'REJECT', reason: 'Scenario 12: try to change a final record' });
  t.check(r.status === 409, 'a final record cannot be rejected', msg(r));
  r = await decide(A, rec.recordId, { kind: 'AMEND', note: 'Scenario 12: filter batch certificate added later (test)', reason: 'Supplier certificate arrived after the visit' });
  t.check(ok(r), 'an amendment is appended next to the sealed record', ok(r) ? '' : msg(r));
  const after = await db.rows(`SELECT snapshot_sha256 sha FROM assurance_records WHERE id = $1`, rec.recordId);
  t.check(after[0].sha === sealed[0].sha, 'the sealed snapshot is unchanged by the amendment');
  const ev = await eventsAbout(db, 'hvactor.assurance.AssuranceOutcomeGenerated.v1', 'assuranceRecordId', rec.recordId);
  t.check(ev.some((e) => e.payload.data.finalOutcome === 'SUCCESSFUL'), 'the outcome is published as an event with the final outcome', `${ev.length} event(s)`);
  const hist = (await S('GET', `${OA}/assets/${rec.assetId}`)).body;
  t.check(JSON.stringify(hist).includes(rec.recordId), 'the asset assurance history lists the record');
  const detail = (await S('GET', `${AS}/records/${rec.recordId}`)).body;
  t.check(detail.historyIntegrity?.valid === true, 'the record history hash chain is intact');
  t.note(`record ${rec.record.recordNumber} (${rec.recordId}), asset ${rec.tag}`);
  return { recordId: rec.recordId, assetId: rec.assetId };
}
