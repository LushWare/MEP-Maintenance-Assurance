// Scenario 4: a measurement fails an approved acceptance criterion; rework keeps everything (doc 27 §2.4).
import { AS, completeForm, db, eventTypes, inspection, msg, ok, prepareRecord, recordDetail, root, sha256 } from './lib.mjs';
import { existsSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import path from 'node:path';

export const title = 'Scenario 4: failed inspection criteria and rework';
const PROC = 'AHU.PROC.FILTER_INSPECT_REPLACE';

export async function run({ actors, report: t, source }) {
  const { S, T, A } = actors;

  t.step('1. Generate an inspection');
  const prep = await prepareRecord(actors, source, {
    equipmentType: 'AHU', tagPrefix: 'SCN4-AHU', name: 'Scenario 4 AHU', configuration: { fan_drive: 'BELT', fan_speed_control: 'VFD' },
    procedureKey: PROC, requirementKey: 'AHU.REQ.FILTER_INSPECT_REPLACE', ruleKey: 'AHU.FILTER_INSPECTION_DUE', trigger: 'EVALUATE',
    settings: ['maintenance.filter_inspection.interval_days', 'assessment.filter_dp.min_fan_frequency'],
  });
  const { record } = prep;
  const limit = prep.ready.proposals.find(([type, , key]) => type === 'LIMIT_SET' && key === 'ahu.final_filter.dp');
  t.check(!!limit && record.procedureVersionId === prep.proc.id, 'a filter work order is issued on the approved procedure, with an approved final-filter warning limit', record.recordNumber);
  const insp = inspection(T, record.id);
  t.must((await insp.start()).status === 201, 'the technician starts the inspection');

  t.step('2. The technician records a measurement that fails an approved criterion');
  const log = await completeForm(insp, {
    'pre.ff_dp': 330, 'pre.pf_dp': 120, 'pre.sensor_crosscheck': 'AGREES', 'insp.prefilter': 'CLEAN', 'insp.final_filter': 'LOADED', 'insp.seals': 'INTACT',
    'exec.decision': 'FINAL_ONLY', 'exec.batch': 'Final filter batch TEST-0004', 'post.ff_dp': 310, 'post.pf_dp': 120,
  }, { skip: ['prep.asset_label'] });
  t.check(log.every(([, s]) => typeof s !== 'number' || s < 300), 'the inspection is completed; the final filter reads 310 Pa after the work');
  let view = await insp.view();
  const original = { measurements: structuredClone(view.inputs.measurements), evidence: view.evidence.map((e) => ({ id: e.id, sha256: e.sha256 })) };

  t.step('3. The system identifies the failed criterion');
  let crit = Object.fromEntries(view.preview.criteria.map((c) => [c.criterionKey, c]));
  t.check(crit.ff_dp_below_warning.result === 'FAIL' && crit.ff_dp_below_warning.limitValue === 250 && crit.ff_dp_below_warning.postValue === 310, 'the final-filter criterion FAILS against the approved warning limit', crit.ff_dp_below_warning.explanation);
  t.check(!!crit.ff_dp_below_warning.limitSource, 'the failure names the approved limit it was judged against', JSON.stringify(crit.ff_dp_below_warning.limitSource).slice(0, 160));
  t.check(crit.ff_dp_reduced.result === 'FAIL' && crit.pf_dp_reduced.result === 'NOT_APPLICABLE', 'the pressure-drop reduction also fails; the pre-filter criterion does not apply (only the final filter was replaced)', `${crit.ff_dp_reduced.explanation}`);

  t.step('4. The system records the exception');
  let r = await insp.submit();
  t.must(ok(r), 'the technician can still submit: a failed criterion is a result, not a missing step', `${r.status} ${ok(r) ? '' : msg(r)}`);
  const first = r.body;
  const ev1 = (await db.rows(`SELECT id, outcome::text, criteria, inputs_sha256 FROM assurance.verification_evaluations WHERE id = $1`, first.evaluationId))[0];
  const failedStored = (ev1?.criteria?.criteria ?? []).filter((c) => c.result === 'FAIL').map((c) => c.criterionKey);
  t.check(failedStored.includes('ff_dp_below_warning'), 'the submission evaluation is stored with the failed criterion (append-only)', `outcome ${ev1?.outcome}; failed ${failedStored.join(', ')}`);
  t.check(first.verificationStatus === 'PENDING_REVIEW' && ['UNSUCCESSFUL', 'PENDING_MEASUREMENT', 'INCONCLUSIVE'].includes(first.outcomeStatus), 'the record goes to review with the exception, not as a pass', `verification ${first.verificationStatus}, outcome ${first.outcomeStatus}`);

  t.step('5-6. The supervisor reviews and requests rework');
  view = (await S('GET', `${AS}/records/${record.id}/inspection`)).body;
  t.check(view.latestEvaluation?.id === first.evaluationId || view.preview.criteria.some((c) => c.criterionKey === 'ff_dp_below_warning' && c.result === 'FAIL'), 'the supervisor sees the failed criterion');
  r = await S('POST', `${AS}/records/${record.id}/verification/review`, { decision: 'RETURN' });
  t.check(r.status === 400, 'returning the work needs a written reason', `status ${r.status}`);
  r = await S('POST', `${AS}/records/${record.id}/verification/review`, { decision: 'RETURN', note: 'Final filter still above the warning limit: check the seating and the frame seal, then re-measure.' });
  t.check(ok(r) && r.body.verificationStatus === 'NOT_SUBMITTED' && r.body.executionStatus === 'IN_PROGRESS', 'the supervisor returns the inspection for rework', `${r.status} ${ok(r) ? '' : msg(r)}`);

  t.step('7. The original measurement and evidence remain preserved');
  r = await insp.respond('insp.seals', { value: 'BYPASS_CORRECTED', notes: 'Frame seal re-seated on the final filter bank' });
  t.check(ok(r), 'the technician corrects an answer: it is stored as a new revision', `${r.status} ${ok(r) ? '' : msg(r)}`);
  r = await insp.measure('post.ff_dp', 140, 'Pa');
  t.check(ok(r), 'the technician re-measures the final filter: 140 Pa', `${r.status} ${ok(r) ? '' : msg(r)}`);
  r = await insp.photo('exec.after_photo', 'Final filter re-seated');
  t.check(ok(r), 'and adds a new as-left photo');
  const rows = await db.rows(`SELECT m.revision, m.value FROM assurance.inspection_measurements m JOIN assurance.inspection_instances i ON i.id = m.inspection_id WHERE i.assurance_record_id = $1 AND m.measurement_key = 'post.ff_dp' ORDER BY m.revision`, record.id);
  t.check(rows.length === 2 && rows[0].value === 310 && rows[1].value === 140, 'the original 310 Pa reading is kept as revision 1; the re-measurement is revision 2', rows.map((x) => `r${x.revision}=${x.value}`).join(', '));
  const seals = await db.rows(`SELECT r.revision, r.value FROM assurance.inspection_responses r JOIN assurance.inspection_instances i ON i.id = r.inspection_id WHERE i.assurance_record_id = $1 AND r.step_key = 'insp.seals' ORDER BY r.revision`, record.id);
  t.check(seals.length === 2 && JSON.stringify(seals[0].value).includes('INTACT'), 'the original seal answer is kept next to the correction', seals.map((x) => `r${x.revision}=${JSON.stringify(x.value)}`).join(', '));
  view = await insp.view();
  t.check(original.evidence.every((e) => view.evidence.some((x) => x.id === e.id && x.sha256 === e.sha256)) && view.evidence.length === original.evidence.length + 1, 'every original evidence item is still there, with its hash; the new photo is added', `${original.evidence.length} → ${view.evidence.length}`);
  const m1 = (await db.rows(`SELECT m.id FROM assurance.inspection_measurements m JOIN assurance.inspection_instances i ON i.id = m.inspection_id WHERE i.assurance_record_id = $1 AND m.measurement_key = 'post.ff_dp' AND m.revision = 1`, record.id))[0].id;
  t.check(await db.refused(`UPDATE assurance.inspection_measurements SET value = 140 WHERE id = '${m1}'`, /append-only/), 'the database refuses to overwrite the original reading');
  t.check(await db.refused(`DELETE FROM assurance.evidence_items WHERE id = '${original.evidence[0].id}'`, /append-only/), 'the database refuses to delete original evidence');
  // The evidence file itself: change its bytes on disk, and the API refuses to serve it.
  const evRow = (await db.rows(`SELECT storage_key FROM assurance.evidence_items WHERE id = $1`, original.evidence[0].id))[0];
  const file = path.join(path.resolve(root, process.env.EVIDENCE_DIR?.trim() || '.data/evidence'), evRow.storage_key);
  if (existsSync(file)) {
    const aside = `${file}.scenario-aside`;
    renameSync(file, aside);
    writeFileSync(file, 'tampered');
    const got = await S('GET', `${AS}/evidence/${original.evidence[0].id}/content`, undefined, true);
    rmSync(file); renameSync(aside, file);
    const back = await S('GET', `${AS}/evidence/${original.evidence[0].id}/content`, undefined, true);
    t.check(got.status >= 400 && back.status === 200 && sha256(back.bytes) === original.evidence[0].sha256, 'evidence bytes changed on disk are refused; the original bytes are served again once restored', `tampered ${got.status}, restored ${back.status}`);
  } else t.check(false, 'the evidence file is on disk', file);

  t.step('8. The subsequent inspection and review history are retained');
  r = await insp.submit();
  t.check(ok(r), 'the technician resubmits', `${r.status} ${ok(r) ? '' : msg(r)}`);
  view = (await S('GET', `${AS}/records/${record.id}/inspection`)).body;
  crit = Object.fromEntries(view.preview.criteria.map((c) => [c.criterionKey, c.result]));
  t.check(crit.ff_dp_below_warning === 'PASS' && crit.ff_dp_reduced === 'PASS', 'the re-measurement passes the criteria', Object.entries(crit).map(([a, b]) => `${a}=${b}`).join(' '));
  r = await S('POST', `${AS}/records/${record.id}/verification/review`, { decision: 'VERIFY', note: 'Scenario 4: rework checked' });
  t.check(ok(r) && r.body.verificationStatus === 'VERIFIED', 'the supervisor verifies the reworked inspection', `${r.status} ${ok(r) ? '' : msg(r)}`);
  const evals = await db.rows(`SELECT trigger::text, outcome::text, criteria FROM assurance.verification_evaluations WHERE assurance_record_id = $1 AND trigger = 'SUBMISSION' ORDER BY evaluated_at`, record.id);
  t.check(evals.length === 2 && evals[0].criteria.criteria.some((c) => c.criterionKey === 'ff_dp_below_warning' && c.result === 'FAIL') && evals[1].criteria.criteria.some((c) => c.criterionKey === 'ff_dp_below_warning' && c.result === 'PASS'), 'both submission evaluations are kept: the failed one and the pass', evals.map((e) => e.outcome).join(' → '));
  const detail = await recordDetail(A, record.id);
  const types = eventTypes(detail);
  t.check(types.filter((x) => x === 'INSPECTION_SUBMITTED').length === 2 && types.includes('INSPECTION_RETURNED') && detail.historyIntegrity.valid, 'the history shows submit, return, resubmit and verify, with an intact hash chain', `${types.length} events`);
  const ret = detail.events.find((e) => e.eventType === 'INSPECTION_RETURNED');
  t.check(/seating/.test(ret?.justification ?? ''), "the supervisor's reason is in the history", ret?.justification);
  r = await S('POST', `${AS}/records/${record.id}/verification-report`);
  const rep = r.status === 201 ? JSON.parse((await T('GET', `${AS}/reports/${r.body.id}/content`, undefined, true)).bytes.toString('utf8')) : null;
  const ffm = rep?.inspection.measurements.find((m) => m.key === 'post.ff_dp');
  const seal = rep?.inspection.sections.flatMap((s) => s.steps).find((s) => s.key === 'insp.seals')?.answer;
  t.check(ffm?.value === 140 && ffm.earlier?.[0]?.value === 310 && seal?.earlier?.[0]?.value === 'INTACT', 'the issued report shows the current values and keeps the originals beside them', `post.ff_dp ${ffm?.value} (earlier ${ffm?.earlier?.map((e) => e.value).join(', ')}); seals ${JSON.stringify(seal?.value)} (earlier ${seal?.earlier?.map((e) => JSON.stringify(e.value)).join(', ')})`);
  t.note(`record ${record.recordNumber} (${record.id}), asset ${prep.tag}`);
}
