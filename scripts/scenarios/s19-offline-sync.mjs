// Scenario 19 (Phase 6 brief: offline synchronization validation): a technician captures answers,
// measurements and a photo without a connection; the device sends them later in one batch. The
// capture times are kept, a batch or item sent twice is not stored twice, an offline answer older
// than one already recorded online does not replace it (conflict, kept in the batch only), an
// invalid item does not block the others, and nothing can be added once the inspection is submitted.
import { randomUUID } from 'node:crypto';
import { AS, completeForm, db, inspection, jpeg, msg, ok, prepareRecord } from './lib.mjs';

export const title = 'Scenario 19 (Phase 6): offline capture and synchronization';

export async function run({ actors, report: t, source }) {
  const { S, T } = actors;
  // A record issued from an approved recommendation, not yet worked.
  const prep = await prepareRecord(actors, source, {
    equipmentType: 'AHU', tagPrefix: 'SCN19-AHU', name: 'Scenario 19 AHU', configuration: { fan_drive: 'BELT', fan_speed_control: 'VFD' }, criticality: 'LOW',
    procedureKey: 'AHU.PROC.FILTER_INSPECT_REPLACE', requirementKey: 'AHU.REQ.FILTER_INSPECT_REPLACE', ruleKey: 'AHU.FILTER_INSPECTION_DUE', trigger: 'EVALUATE',
    settings: ['maintenance.filter_inspection.interval_days', 'assessment.filter_dp.min_fan_frequency'],
  });
  const recordId = prep.record.id;
  const insp = inspection(T, recordId);
  const sync = (items, clientBatchId = randomUUID()) => T('POST', `${AS}/records/${recordId}/inspection/sync`, { clientBatchId, deviceId: 'scenario-tablet-01', items });

  t.step('1. Offline capture needs a started inspection (the form is fixed when it starts)');
  let r = await sync([{ type: 'RESPONSE', clientMutationId: randomUUID(), capturedAt: new Date().toISOString(), payload: { stepKey: 'prep.materials', completed: true } }]);
  t.check(r.status === 409, 'a batch for an inspection that was not started online is refused', msg(r));
  t.must((await insp.start()).status === 201, 'the technician starts the inspection online');
  const startedAt = Date.now();
  // The device then works offline; its captures fall between the start and the later online answer.
  await new Promise((res) => setTimeout(res, 4000));

  t.step('2. The technician answers one step online (connected)');
  r = await insp.respond('insp.seals', { value: 'INTACT' });
  t.check(ok(r), 'an online answer to the seal check is recorded now', ok(r) ? '' : msg(r));

  t.step('3. One offline batch, captured after the start and before the online answer, sent now');
  // Capture times: seconds after the online start (the device clock), all earlier than the online answer.
  const at = (k) => new Date(startedAt + 300 + (10 - k) * 250).toISOString();
  const ids = { mat: randomUUID(), ff: randomUUID(), pf: randomUUID(), xc: randomUUID(), photo: randomUUID(), pre: randomUUID(), seals: randomUUID(), bad: randomUUID() };
  const items = [
    { type: 'RESPONSE', clientMutationId: ids.mat, capturedAt: at(10), payload: { stepKey: 'prep.materials', completed: true } },
    { type: 'MEASUREMENT', clientMutationId: ids.ff, capturedAt: at(9), payload: { stepKey: 'pre.ff_dp', value: 282, unit: 'Pa', method: 'MANUAL_INSTRUMENT', operatingConditionConfirmed: true, measuredAt: at(9) } },
    { type: 'MEASUREMENT', clientMutationId: ids.pf, capturedAt: at(9), payload: { stepKey: 'pre.pf_dp', value: 168, unit: 'Pa', method: 'MANUAL_INSTRUMENT', operatingConditionConfirmed: true, measuredAt: at(9) } },
    { type: 'RESPONSE', clientMutationId: ids.xc, capturedAt: at(8), payload: { stepKey: 'pre.sensor_crosscheck', completed: true, value: 'AGREES' } },
    { type: 'EVIDENCE', clientMutationId: ids.photo, capturedAt: at(7), payload: { stepKey: 'insp.prefilter', kind: 'PHOTO', mimeType: 'image/jpeg', contentBase64: jpeg('offline prefilter'), capturedAt: at(7) } },
    { type: 'RESPONSE', clientMutationId: ids.pre, capturedAt: at(7), payload: { stepKey: 'insp.prefilter', completed: true, value: 'LOADED' } },
    // Captured offline five minutes ago: older than the online answer recorded in step 2.
    { type: 'RESPONSE', clientMutationId: ids.seals, capturedAt: at(5), payload: { stepKey: 'insp.seals', completed: true, value: 'BYPASS_CORRECTED' } },
    // Invalid: a unit the step does not take.
    { type: 'MEASUREMENT', clientMutationId: ids.bad, capturedAt: at(6), payload: { stepKey: 'pre.fan_current', value: 12, unit: 'mA', method: 'VFD_READING', operatingConditionConfirmed: true } },
  ];
  const batchId = randomUUID();
  r = await sync(items, batchId);
  t.must(ok(r), 'the batch is accepted for processing', ok(r) ? '' : msg(r));
  const res = Object.fromEntries((r.body.results ?? []).map((x) => [x.clientMutationId, x]));
  t.check([ids.mat, ids.ff, ids.pf, ids.xc, ids.photo, ids.pre].every((id) => res[id]?.status === 'APPLIED'), 'answers, measurements and the photo are applied', Object.values(res).map((x) => `${x.stepKey}:${x.status}`).join(' '));
  t.check(res[ids.seals]?.status === 'CONFLICT', 'the older offline seal answer conflicts with the later online one and does not replace it', res[ids.seals]?.message);
  t.check(res[ids.bad]?.status === 'REJECTED', 'the invalid item is rejected with its reason; the rest of the batch is not blocked', res[ids.bad]?.message);

  r = await sync([{ type: 'RESPONSE', clientMutationId: randomUUID(), capturedAt: new Date(startedAt - 10 * 60_000).toISOString(), payload: { stepKey: 'close.notes', completed: true, value: 'Captured before the start' } }]);
  t.check(ok(r) && r.body.results?.[0]?.status === 'REJECTED' && /before the inspection started/.test(r.body.results[0].message), 'an item captured 10 min before the inspection started (beyond the 5 min device-clock tolerance) is rejected', `${r.status} ${JSON.stringify(r.body).slice(0, 300)}`);

  t.step('4. Capture times are kept');
  const view = await insp.view();
  const m = view.inputs.measurements;
  const get = (k) => (Array.isArray(m) ? m.filter((x) => x.measurementKey === k || x.key === k).pop() : m[k]);
  const ff = get('pre.ff_dp');
  t.check(ff?.value === 282 && Math.abs(Date.parse(ff.measuredAt) - Date.parse(items[1].capturedAt)) < 1000, 'the measurement keeps the time it was taken offline, not the sync time', `${ff?.value} at ${ff?.measuredAt}`);
  t.check(view.inputs.responses['insp.seals']?.value === 'INTACT', 'the seal answer is still the later online one', view.inputs.responses['insp.seals']?.value);
  const photo = view.evidence.find((e) => e.stepKey === 'insp.prefilter');
  t.check(!!photo && Math.abs(Date.parse(photo.capturedAt) - Date.parse(items[4].payload.capturedAt)) < 1000 && /^[a-f0-9]{64}$/.test(photo.sha256 ?? ''), 'the photo keeps its capture time and is stored by its hash', `${photo?.capturedAt} ${photo?.sha256?.slice(0, 12)}`);

  t.step('5. The batch, or its items, sent again are not stored twice');
  r = await sync(items, batchId);
  t.check(ok(r) && (r.body.results ?? []).length === items.length, 'the same batch id returns the stored results', `${r.status}`);
  r = await sync(items.slice(0, 6));
  t.check(ok(r) && (r.body.results ?? []).every((x) => x.status === 'REPLAYED'), 'the same items in a new batch are REPLAYED, not applied again', (r.body.results ?? []).map((x) => x.status).join(','));
  const n = await db.rows(`SELECT count(*)::int n FROM inspection_measurements WHERE inspection_id = $1 AND measurement_key = 'pre.ff_dp'`, view.inspection.id);
  t.check(n[0].n === 1, 'exactly one pre-maintenance final filter reading is stored', `${n[0].n}`);
  const batches = (await T('GET', `${AS}/records/${recordId}/inspection/sync-batches`)).body;
  const b = (Array.isArray(batches) ? batches : batches?.batches ?? []).find((x) => x.clientBatchId === batchId);
  t.check(!!b && b.applied === 6 && b.rejected === 2, 'the sync log keeps the batch with its counts (6 applied, 1 conflict and 1 rejection)', b ? `applied ${b.applied}, replayed ${b.replayed}, rejected ${b.rejected}` : JSON.stringify(batches).slice(0, 160));

  t.step('6. The technician completes online and submits; offline items after submission are refused');
  await completeForm(insp, { 'insp.final_filter': 'LOADED', 'insp.seals': 'INTACT', 'exec.decision': 'BOTH', 'exec.batch': 'Scenario 19 filter batch (test)', 'post.ff_dp': 120, 'post.pf_dp': 80 }, { skip: ['prep.asset_label', 'prep.materials', 'pre.ff_dp', 'pre.pf_dp', 'pre.sensor_crosscheck', 'insp.prefilter', 'insp.seals'], tag: prep.tag });
  r = await insp.submit();
  t.check(ok(r), 'the inspection is submitted with the offline-captured values', ok(r) ? r.body.verificationStatus : msg(r));
  r = await sync([{ type: 'RESPONSE', clientMutationId: randomUUID(), capturedAt: new Date().toISOString(), payload: { stepKey: 'close.notes', completed: true, value: 'Late note' } }]);
  const refused = r.status === 409 || (ok(r) && r.body.results?.[0]?.status === 'REJECTED');
  t.check(refused, 'an offline item that arrives after submission is refused', ok(r) ? r.body.results?.[0]?.message : msg(r));
  const detail = (await S('GET', `${AS}/records/${recordId}`)).body;
  t.check(detail.historyIntegrity?.valid === true && (detail.events ?? []).some((e) => e.eventType === 'OFFLINE_SYNC' || /SYNC/.test(e.eventType)), 'the sync is in the record history; the hash chain is intact', (detail.events ?? []).map((e) => e.eventType).filter((x) => /SYNC/.test(x)).join(','));
  t.note(`record ${prep.record.recordNumber} (${recordId}), asset ${prep.tag}`);
}
