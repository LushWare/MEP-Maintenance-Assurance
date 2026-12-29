// Scenario 2: chilled-water pump bearing inspection, end to end (doc 27 §2.2).
import {
  AS, AST, K, MON, completeForm, ensureKnowledge, ensureRule, eventTypes, inspection, msg, ok, publishProcedure,
  recommendationToRecord, recordDetail, registerAsset, satisfyReadiness, sha256,
} from './lib.mjs';

export const title = 'Scenario 2: pump bearing inspection';
const PROC = 'CHWP.PROC.PUMP_BEARING_INSPECT';
const REQ = 'CHWP.REQ.PUMP_BEARING_INSPECT';
const RULE = 'CHWP.FAULT_OR_ABNORMAL_SHUTDOWN';

export async function run({ actors, report: t, source }) {
  const { A, S, T } = actors;

  t.step('1-2. Register a chilled-water pump and identify its bearings');
  const { r: reg, tag, assetId } = await registerAsset(actors, { equipmentType: 'CHW_PUMP', tagPrefix: 'SCN2-CHWP', name: 'Scenario 2 chilled-water pump', configuration: { speed_control: 'VFD', bearing_lubrication: 'GREASE' }, commissionedAt: new Date(Date.now() - 180 * 86_400_000).toISOString(), criticality: 'HIGH' });
  t.must(reg.status === 201, 'the supervisor registers a chilled-water circulation pump from the pump template', `${tag} status ${reg.status} ${ok(reg) ? '' : msg(reg)}`);
  const asset = (await A('GET', `${AST}/assets/${assetId}`)).body;
  const bearings = asset.components.filter((c) => c.type === 'BEARING');
  t.check(bearings.length === 4 && asset.components.some((c) => c.type === 'BEARING_HOUSING'), 'the pump has its bearing components (pump inboard and outboard, motor DE and NDE, bearing frame)', bearings.map((c) => c.label).join(', '));
  t.check(['chwp.vibration.pump_bearing', 'chwp.bearing_temperature.pump'].every((k) => asset.parameters.some((p) => p.key === k)), 'bearing vibration and temperature parameters come with it');

  t.step('3. Add approved bearing inspection knowledge');
  const item = await ensureKnowledge(actors, {
    knowledgeKey: 'SCN.CHWP.BEARING_INSPECTION', category: 'MAINTENANCE', title: 'Scenario test: chilled-water pump bearing inspection',
    equipmentTypes: ['CHW_PUMP'], componentTypes: ['BEARING'], parameterKeys: ['chwp.vibration.pump_bearing', 'chwp.bearing_temperature.pump'],
    summary: 'Scenario test content (local test data): bearing condition is detected by vibration, bearing temperature and noise.',
    body: 'Pump bearing condition is detected by vibration, bearing temperature and noise. Record vibration on the pump bearing housing and inspect the coupling and guard.',
    locator: 'page 2',
  }, source);
  const k = (await T('GET', `${K}/${item.id}`)).body;
  t.check(k.status === 'APPROVED' && k.authoritative, 'the bearing knowledge is APPROVED by a second engineer', `${k.knowledgeKey} v${k.version}${item.reused ? ' (from an earlier run)' : ''}`);

  t.step('4-5. Configure the inspection rule and associate the bearing procedure');
  const rule = await ensureRule(actors, RULE);
  const ruleNow = (await A('GET', `${MON}/rules/${RULE}`)).body;
  t.check(ruleNow.scope === 'TENANT' && ruleNow.status === 'APPROVED', 'the event-based rule (fault or abnormal shutdown) is approved for the tenant', `${RULE}${rule.reused ? ' (from an earlier run)' : ''}`);
  const proc = await publishProcedure(actors, PROC);
  const pv = (await A('GET', `${AS}/procedure-versions/${proc.id}`)).body;
  t.check(pv.status === 'APPROVED' && pv.document.requirementKeys.includes(REQ), 'the pump bearing procedure is published and serves the bearing requirement', `v${pv.version}`);
  const ready = await satisfyReadiness(actors, assetId, PROC, source.id);
  t.check(ready.after.issuable, 'with the pump values approved by two engineers, it can be issued for this pump', `${ready.proposals.length} values`);
  t.check(ready.before.gaps.some((g) => g.key === 'pump_bearing_lubricant') && !ready.before.gaps.some((g) => g.key === 'vfd_dc_bus_discharge_time' && g.blocking), 'a greased pump needs its lubricant specification; optional OEM values do not block');

  t.step('6. Generate the inspection task');
  await S('PATCH', `${AST}/assets/${assetId}/monitoring`, { enabled: true });
  const bearing = bearings.find((c) => /inboard/i.test(c.label)) ?? bearings[0];
  let r = await T('POST', `${AST}/assets/${assetId}/events`, { eventType: 'ABNORMAL_SHUTDOWN', occurredAt: new Date(Date.now() - 60_000).toISOString(), componentId: bearing.id, description: 'Scenario 2: pump tripped; operator reports bearing noise', externalRef: `SCN-${tag}` });
  t.check(r.status === 201, 'the technician records an abnormal shutdown on the pump bearing', `status ${r.status} ${ok(r) ? '' : msg(r)}`);
  const flow = await recommendationToRecord(actors, assetId, REQ);
  t.must(!!flow.rec, 'the event-based rule proposed a bearing inspection');
  t.check(flow.rec.triggerKind === 'EVENT_BASED' && flow.detail.basis?.trigger?.events?.length > 0, 'the recommendation names the event that triggered it', flow.rec.explanation?.split('\n')[1]?.slice(0, 120));
  t.check(flow.rec.priority !== 'NORMAL' || flow.detail.basis?.priority?.reasons?.length > 0, 'its priority is explained (criticality and severity)', `${flow.rec.priority}: ${flow.detail.basis?.priority?.reasons?.join('; ').slice(0, 120)}`);
  t.must(flow.issued.status === 201, 'the supervisor approves it and issues the work order', `${flow.issued.status} ${ok(flow.issued) ? '' : msg(flow.issued)}`);
  const record = flow.issued.body.record;

  t.step('7-10. The technician follows the procedure: measurements, observations, evidence');
  const insp = inspection(T, record.id);
  r = await insp.start();
  t.must(r.status === 201, 'the technician starts the inspection', ok(r) ? '' : msg(r));
  let view = await insp.view();
  const keys = view.inspection.sections.flatMap((s) => s.steps.map((x) => x.key));
  t.check(keys.includes('pre.freq') && keys.includes('insp.lubrication'), 'the form includes the VFD and greased-bearing steps for this pump', `${keys.length} steps`);
  const log = await completeForm(insp, {
    'pre.vib_pump': 3.1, 'pre.vib_motor': 1.9, 'pre.brg_temp': 52, 'pre.current': 21, 'pre.freq': 48,
    'pre.noise': 'NORMAL', 'pre.seal': 'NONE', 'pre.mounting': 'OK',
    'insp.coupling': 'OK', 'insp.rotation': 'OK', 'insp.alignment': 'WITHIN_TOLERANCE', 'insp.alignment_values': 'Within the tolerance of the scenario test source',
    'insp.lubrication': 'RELUBRICATED',
    'post.vib_pump': 2.2, 'post.vib_motor': 1.8, 'post.brg_temp': 47, 'post.current': 20, 'post.freq': 48, 'post.seal': 'NONE',
    'close.notes': 'Bearing relubricated; noise not reproduced after restart.',
  });
  const failed = log.filter(([, s]) => typeof s === 'number' && s >= 300);
  t.check(failed.length === 0, 'every applicable step is answered', failed.map((x) => x.join(' ')).join(' | ').slice(0, 300));
  view = await insp.view();
  const ms = view.inputs.measurements;
  const val = (key) => (Array.isArray(ms) ? ms.find((x) => x.measurementKey === key) : ms[key])?.value;
  t.check(val('pre.vib_pump') === 3.1 && val('post.vib_pump') === 2.2 && val('post.brg_temp') === 47, 'vibration and bearing temperature are captured before and after', `vibration ${val('pre.vib_pump')} → ${val('post.vib_pump')} mm/s, bearing ${val('pre.brg_temp')} → ${val('post.brg_temp')} °C`);
  t.check(view.inputs.responses['pre.noise']?.value === 'NORMAL' && view.inputs.responses['pre.seal']?.value === 'NONE', 'noise and visible condition observations are recorded');
  t.check(['pre.seal', 'insp.coupling', 'insp.guard'].every((s) => view.evidence.some((e) => e.stepKey === s && e.kind === 'PHOTO')), 'evidence photos are uploaded', `${view.evidence.length} evidence items`);

  t.step('11. Submit the inspection');
  r = await insp.submit();
  t.must(ok(r), 'the technician submits', `${r.status} ${ok(r) ? '' : msg(r)}`);
  t.check(r.body.verificationStatus === 'PENDING_REVIEW', 'it waits for supervisor review', `outcome ${r.body.outcomeStatus}`);

  t.step('12. Supervisor review: a question, then approval');
  r = await S('POST', `${AS}/records/${record.id}/clarifications`, { question: 'Which alignment method was used, and were the readings taken hot or cold?', stepKey: 'insp.alignment_values' });
  t.check(r.status === 201, 'the supervisor asks the technician about the alignment readings', `status ${r.status}`);
  const question = r.body;
  r = await S('POST', `${AS}/records/${record.id}/verification/review`, { decision: 'VERIFY' });
  t.check(r.status === 409, 'the procedure cannot be approved while the question is open', msg(r));
  r = await T('POST', `${AS}/records/${record.id}/clarifications/${question.id}/answer`, { answer: 'Dial indicator, reverse-rim method; readings taken cold before the restart.' });
  t.check(ok(r), 'the technician answers', `status ${r.status}`);
  view = (await S('GET', `${AS}/records/${record.id}/inspection`)).body;
  const crit = Object.fromEntries(view.preview.criteria.map((c) => [c.criterionKey, c.result]));
  t.check(crit.pump_vib_within_limit === 'PASS' && crit.brg_temp_within_limit === 'PASS' && crit.required_steps === 'PASS' && crit.required_evidence === 'PASS', 'bearing criteria pass against the approved values; steps and evidence are complete', Object.entries(crit).map(([a, b]) => `${a}=${b}`).join(' '));
  t.check(crit.pump_vib_reduced === 'NOT_APPLICABLE', 'the vibration-reduction criterion does not apply: this work was raised by a shutdown, not by a vibration rule');
  r = await S('POST', `${AS}/records/${record.id}/verification/review`, { decision: 'VERIFY', note: 'Scenario 2: readings and alignment answer checked' });
  t.check(ok(r) && r.body.verificationStatus === 'VERIFIED', 'the supervisor approves (verifies) the inspection', `${r.status} ${ok(r) ? '' : msg(r)}`);

  t.step('13. Store the verification record');
  r = await S('POST', `${AS}/records/${record.id}/verification-report`);
  t.check(r.status === 201, 'the verification report is issued', `${r.status} ${ok(r) ? '' : msg(r)}`);
  const file = await T('GET', `${AS}/reports/${r.body.id}/content`, undefined, true);
  const doc = JSON.parse(file.bytes.toString('utf8'));
  t.check(sha256(file.bytes) === r.body.sha256 && doc.clarifications.length === 1 && doc.inspection.measurements.length >= 10, 'the stored report holds the measurements, the evidence and the clarification', `${doc.inspection.measurements.length} measurements`);
  const detail = await recordDetail(S, record.id);
  const types = eventTypes(detail);
  t.check(types.includes('CLARIFICATION_ANSWERED') && types.includes('REPORT_ISSUED') && detail.historyIntegrity.valid, 'the record history, with the question and answer, is hash-chained and intact', `${types.length} events`);
  t.note(`record ${record.recordNumber} (${record.id}), asset ${tag}`);
  return { recordId: record.id };
}
