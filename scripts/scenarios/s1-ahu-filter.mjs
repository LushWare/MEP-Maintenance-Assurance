// Scenario 1: AHU filter maintenance, end to end (doc 27 §2.1).
import {
  AS, AST, MON, K, completeForm, db, ensureKnowledge, ensureRule, eventTypes, inspection, msg, ok, publishProcedure,
  recommendationToRecord, recordDetail, registerAsset, satisfyReadiness, sha256,
} from './lib.mjs';

export const title = 'Scenario 1: AHU filter maintenance';
const PROC = 'AHU.PROC.FILTER_INSPECT_REPLACE';
const REQ = 'AHU.REQ.FILTER_INSPECT_REPLACE';
const RULE = 'AHU.FILTER_INSPECTION_DUE';

export async function run({ actors, report: t, source }) {
  const { A, S, T } = actors;

  t.step('1-2. Register an AHU from the template and identify its filter components');
  const yearAgo = new Date(Date.now() - 365 * 86_400_000).toISOString();
  const { r: reg, tag, assetId } = await registerAsset(actors, { equipmentType: 'AHU', tagPrefix: 'SCN1-AHU', name: 'Scenario 1 AHU', configuration: { fan_drive: 'BELT', fan_speed_control: 'VFD' }, commissionedAt: yearAgo, criticality: 'HIGH' });
  t.must(reg.status === 201, 'the supervisor registers an AHU from the AHU template', `${tag} status ${reg.status} ${ok(reg) ? '' : msg(reg)}`);
  const asset = (await A('GET', `${AST}/assets/${assetId}`)).body;
  const filters = asset.components.filter((c) => c.type === 'FILTER_BANK');
  t.check(filters.length === 2, 'the asset has its filter components from the template (pre-filter and final filter)', filters.map((c) => c.label).join(', '));
  t.check(['ahu.final_filter.dp', 'ahu.prefilter.dp'].every((k) => asset.parameters.some((p) => p.key === k && p.limitStatus !== 'APPROVED')), 'the filter pressure-drop parameters come with it, with no limits until engineers approve them');

  t.step('3. Add approved filter maintenance knowledge');
  const item = await ensureKnowledge(actors, {
    knowledgeKey: 'SCN.AHU.FILTER_MAINTENANCE', category: 'MAINTENANCE', title: 'Scenario test: AHU filter inspection and replacement',
    equipmentTypes: ['AHU'], componentTypes: ['FILTER_BANK'], parameterKeys: ['ahu.final_filter.dp', 'ahu.prefilter.dp'],
    summary: 'Scenario test content (local test data): inspect filter banks, check seals for bypass, photograph as found and as left.',
    body: 'Filter loading raises the differential pressure across a filter bank. Inspect the filter frames and seals for bypass, and photograph each bank as found and as left.',
    locator: 'page 1',
  }, source);
  const k = (await T('GET', `${K}/${item.id}`)).body;
  t.check(k.status === 'APPROVED' && k.authoritative && k.sources.length > 0, 'the knowledge item is APPROVED by a second engineer and cites an approved source', `${k.knowledgeKey} v${k.version}${item.reused ? ' (from an earlier run)' : ''}`);
  const ctx = (await T('GET', `${K}/context?equipmentType=AHU&componentType=FILTER_BANK`)).body;
  t.check(Object.values(ctx.authoritative ?? {}).flat().some((i) => i.id === item.id), 'it is associated with the AHU filter bank (knowledge context for the component)');

  t.step('4. Configure the maintenance rule');
  const rule = await ensureRule(actors, RULE);
  const ruleNow = (await A('GET', `${MON}/rules/${RULE}`)).body;
  t.check(ruleNow.scope === 'TENANT' && ruleNow.status === 'APPROVED', 'the time-based filter rule is adopted by engineer A and approved by engineer B', `${RULE} v${ruleNow.version}${rule.reused ? ' (from an earlier run)' : ''}`);
  t.check((ruleNow.document?.outcome?.recommendedRequirementKeys ?? []).includes(REQ), 'the rule raises the filter requirement', REQ);

  t.step('5. Associate the rule with an approved maintenance procedure');
  const proc = await publishProcedure(actors, PROC);
  const pv = (await A('GET', `${AS}/procedure-versions/${proc.id}`)).body;
  t.check(pv.status === 'APPROVED' && pv.document.requirementKeys.includes(REQ), 'the filter procedure is published for the tenant (four eyes) and serves the requirement', `v${pv.version}${proc.reused ? ' (from an earlier run)' : ''}`);
  t.check(pv.approvals?.[0]?.subjectSha256 === pv.documentSha256, 'its approval records the exact document hash');
  const ready = await satisfyReadiness(actors, assetId, PROC, source.id, { settings: ['maintenance.filter_inspection.interval_days', 'assessment.filter_dp.min_fan_frequency'] });
  t.check(!ready.before.issuable && ready.before.gaps.some((g) => g.kind === 'LIMIT'), 'before engineering values are approved the procedure cannot be issued for the asset', ready.before.gaps.map((g) => g.key).join(', ').slice(0, 200));
  t.check(ready.after.issuable && ready.after.gaps.filter((g) => g.blocking).length === 0, 'after two engineers approve the values (test fixtures), it can be issued', `${ready.proposals.length} values approved`);

  t.step('6. Trigger the requirement (time-based: interval since commissioning)');
  await S('PATCH', `${AST}/assets/${assetId}/monitoring`, { enabled: true });
  const ev = await S('POST', `${MON}/assets/${assetId}/evaluate`, {});
  t.check(ok(ev), 'the supervisor runs the rule evaluation for the asset', `status ${ev.status} ${ok(ev) ? '' : msg(ev)}`);
  const flow = await recommendationToRecord(actors, assetId, REQ);
  t.must(!!flow.rec, 'the approved rule proposed a maintenance recommendation for the filter requirement');
  t.check(flow.rec.triggerKind === 'TIME_BASED' && flow.detail.basisIntact === true, 'the recommendation is TIME_BASED and its stored basis is intact', `priority ${flow.rec.priority}`);
  t.check(flow.detail.basis?.trigger?.ruleKey === RULE || JSON.stringify(flow.detail.basis ?? {}).includes(RULE), 'the basis names the rule that triggered it');

  let r0;
  t.step('7. Generate the work order (the assurance record is the work unit, ADR-020)');
  t.check(ok(flow.decision) && flow.decision.body.status === 'APPROVED', 'the supervisor approves the recommendation', `status ${flow.decision.status}`);
  t.must(flow.issued.status === 201, 'the supervisor issues the work order (assurance record)', `status ${flow.issued.status} ${ok(flow.issued) ? '' : msg(flow.issued)}`);
  const record = flow.issued.body.record;
  const again = await S('POST', `${MON}/assets/${assetId}/evaluate`, {});
  await new Promise((res) => setTimeout(res, 3000));
  const recs = await db.rows(`SELECT status::text FROM assurance.maintenance_recommendations WHERE asset_id = $1`, assetId);
  t.check(ok(again) && recs.length === 1, 'evaluating the rule again does not raise a second recommendation for the same requirement', recs.map((x) => x.status).join(', '));
  r0 = await S('POST', `${AS}/records`, { recommendationId: flow.rec.id });
  t.check(r0.status === 409, 'a second work order for the same recommendation is refused', msg(r0));
  t.check(record.procedureVersionId === proc.id && flow.issued.body.simulation === false, 'the record pins the exact approved procedure version (not a simulation)', record.recordNumber);
  const preview = (await A('GET', `${AS}/procedure-versions/${proc.id}/preview?assetId=${assetId}`)).body;
  t.check(Array.isArray(preview.checklist) && preview.checklist.length === preview.stepCount, 'the FSM checklist for the work order is generated from the same version', `${preview.checklist?.length} checklist lines`);

  t.step('8. Load the approved filter inspection procedure');
  const insp = inspection(T, record.id);
  let r = await insp.start();
  t.must(r.status === 201, 'the technician starts the inspection', ok(r) ? '' : msg(r));
  r = await insp.submit();
  t.check(r.status === 409 && (r.body.missingSteps ?? []).length > 0, 'an incomplete inspection cannot be submitted', `${(r.body.missingSteps ?? []).length} steps missing`);
  let view = await insp.view();
  const formKeys = view.inspection.sections.flatMap((s) => s.steps.map((x) => x.key));
  t.check(view.inspection.status === 'IN_PROGRESS' && formKeys.length > 20 && formKeys.includes('insp.final_filter'), 'the form is rendered from the approved version for this asset', `${formKeys.length} steps`);

  t.step('9-13. Inspect, measure, photograph, record the replacement');
  const log = await completeForm(insp, {
    'pre.ff_dp': 280, 'pre.pf_dp': 170, 'pre.sensor_crosscheck': 'AGREES',
    'insp.prefilter': 'LOADED', 'insp.final_filter': 'LOADED', 'insp.seals': 'INTACT',
    'exec.decision': 'BOTH', 'exec.batch': 'Replacement batch TEST-0001 (scenario)',
    'post.ff_dp': 120, 'post.pf_dp': 80,
  }, { skip: ['prep.asset_label'], tag });
  const failed = log.filter(([, s]) => typeof s === 'number' && s >= 300);
  t.check(failed.length === 0, 'every applicable step is answered', failed.map((x) => x.join(' ')).join(' | ').slice(0, 300));
  view = await insp.view();
  t.check(view.activity.steps['exec.no_replacement_reason']?.active === false && view.activity.steps['exec.install']?.active, 'answering "replace both" shows the replacement steps and hides the no-replacement reason');
  const m = view.inputs.measurements;
  const val = (k) => (Array.isArray(m) ? m.find((x) => x.measurementKey === k || x.key === k) : m[k])?.value;
  t.check(val('pre.ff_dp') === 280 && val('post.ff_dp') === 120, 'differential pressure is recorded before and after', `final filter ${val('pre.ff_dp')} → ${val('post.ff_dp')} Pa`);
  const photos = view.evidence.filter((e) => e.kind === 'PHOTO');
  t.check(['insp.prefilter', 'insp.final_filter', 'exec.after_photo'].every((s) => photos.some((e) => e.stepKey === s)), 'photographs are attached as found and as left', `${photos.length} photos`);
  t.check(view.inputs.responses['exec.batch']?.value?.includes('TEST-0001'), 'the replacement details are recorded');

  t.step('14. Submit the inspection');
  r = await insp.submit();
  t.must(ok(r), 'the technician submits', `status ${r.status} ${ok(r) ? '' : msg(r)}`);
  t.check(r.body.verificationStatus === 'PENDING_REVIEW', 'the record waits for supervisor review', `verification ${r.body.verificationStatus}, outcome ${r.body.outcomeStatus}`);

  t.step('15-16. Supervisor review and procedural compliance');
  view = (await S('GET', `${AS}/records/${record.id}/inspection`)).body;
  const crit = Object.fromEntries((view.latestEvaluation?.evaluation?.criteria ?? view.preview.criteria).map((c) => [c.criterionKey, c.result]));
  t.check(view.preview.procedural.complete, 'the engine finds the procedure complete: required steps and evidence present', JSON.stringify(view.preview.procedural.missingSteps));
  t.check(crit.required_steps === 'PASS' && crit.required_evidence === 'PASS' && crit.ff_dp_below_warning === 'PASS' && crit.ff_dp_reduced === 'PASS', 'acceptance criteria pass against the approved values', Object.entries(crit).map(([k2, v]) => `${k2}=${v}`).join(' '));
  r = await T('POST', `${AS}/records/${record.id}/verification/review`, { decision: 'VERIFY' });
  t.check(r.status === 403, 'the technician cannot verify their own work', `status ${r.status}`);
  r = await S('POST', `${AS}/records/${record.id}/verification/review`, { decision: 'VERIFY', note: 'Scenario 1: photos and readings checked' });
  t.check(ok(r) && r.body.verificationStatus === 'VERIFIED', 'the supervisor verifies the procedure', `status ${r.status} ${ok(r) ? '' : msg(r)}`);

  t.step('17. Store the complete maintenance and verification record');
  r = await S('POST', `${AS}/records/${record.id}/verification-report`);
  t.check(r.status === 201 && /^[a-f0-9]{64}$/.test(r.body.sha256 ?? ''), 'the supervisor issues the verification report', `status ${r.status} ${ok(r) ? '' : msg(r)}`);
  const rep = r.body;
  const file = await T('GET', `${AS}/reports/${rep.id}/content`, undefined, true);
  const doc = JSON.parse(file.bytes.toString('utf8'));
  t.check(file.status === 200 && sha256(file.bytes) === rep.sha256, 'the stored report bytes match the recorded SHA-256');
  t.check(doc.simulation === false && doc.procedure.status === 'APPROVED' && doc.inspection.evidence.every((e) => e.fileIntegrity === 'VERIFIED'), 'the report is on an approved procedure, with every evidence file re-checked', `${doc.inspection.evidence.length} evidence items`);
  const detail = await recordDetail(S, record.id);
  const types = eventTypes(detail);
  t.check(['RECORD_OPENED', 'INSPECTION_STARTED', 'INSPECTION_SUBMITTED', 'REPORT_ISSUED'].every((x) => types.includes(x)) && detail.historyIntegrity.valid, 'the record history is complete and its hash chain is intact', `${types.length} events`);
  const stored = await db.rows(`SELECT count(*)::int AS n FROM assurance.inspection_measurements WHERE inspection_id = $1`, view.inspection.id);
  t.check(stored[0].n >= 8, 'the measurements are stored with the record', `${stored[0].n} rows`);
  t.note(`record ${record.recordNumber} (${record.id}), asset ${tag}, report ${rep.sha256.slice(0, 12)}`);
  return { recordId: record.id, assetId, recordNumber: record.recordNumber };
}
