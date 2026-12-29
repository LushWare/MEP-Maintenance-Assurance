// Scenario 3: conditional inspection, belt-driven against direct-drive fans (doc 27 §2.3).
import { AS, completeForm, inspection, msg, ok, prepareRecord, publishProcedure } from './lib.mjs';

export const title = 'Scenario 3: conditional inspection';
const PROC = 'AHU.PROC.FAN_MOTOR_INSPECT';
const BELT_ONLY = ['pre.vib_fan', 'insp.bearings', 'insp.lubrication', 'insp.belts', 'insp.belt_tension', 'insp.alignment'];
const DIRECT_ONLY = ['insp.direct_fan_mount'];

export async function run({ actors, report: t, source }) {
  const { A, T } = actors;

  t.step('1-2. An AHU procedure with steps for belt-driven and for direct-drive fans');
  const proc = await publishProcedure(actors, PROC, {
    marker: 'scenario 3 conditional steps',
    changeNote: 'Adds a direct-drive check next to the belt-drive steps',
    edit: (doc) => {
      const insp = doc.sections.find((s) => s.key === 'insp');
      if (!insp.steps.some((s) => s.key === 'insp.direct_fan_mount')) {
        insp.steps.splice(insp.steps.findIndex((s) => s.key === 'insp.motor'), 0, {
          key: 'insp.direct_fan_mount', title: 'Fan wheel secure on the motor shaft', stepType: 'SELECTION', required: true,
          instruction: 'Direct-drive fans only: check the fan wheel is secure on the motor shaft and the hub fixings are tight.',
          condition: { option: 'fan_drive', in: ['DIRECT'] },
          options: [{ value: 'SECURE', label: 'Secure' }, { value: 'LOOSE', label: 'Loose', defect: 'MAJOR' }],
        });
      }
    },
  });
  const pv = (await A('GET', `${AS}/procedure-versions/${proc.id}`)).body;
  const steps = pv.document.sections.flatMap((s) => s.steps);
  t.check(pv.status === 'APPROVED', 'the procedure version with conditional steps is published (four eyes)', `v${pv.version}${proc.reused ? ' (from an earlier run)' : ''}`);
  t.check(BELT_ONLY.every((k) => steps.find((s) => s.key === k)?.condition?.in?.includes('BELT')) && steps.find((s) => s.key === DIRECT_ONLY[0])?.condition?.in?.includes('DIRECT'), 'belt-drive steps and the direct-drive step each carry a configuration condition');
  const preview = async (fan_drive) => (await A('GET', `${AS}/procedure-versions/${proc.id}/preview?configuration=${encodeURIComponent(JSON.stringify({ fan_drive }))}`)).body;
  const [pb, pd] = [await preview('BELT'), await preview('DIRECT')];
  const keysOf = (p) => (p.sections ?? []).flatMap((s) => s.steps.map((x) => x.key));
  t.check(BELT_ONLY.every((k) => keysOf(pb).includes(k)) && !keysOf(pb).includes(DIRECT_ONLY[0]) && BELT_ONLY.every((k) => !keysOf(pd).includes(k)) && keysOf(pd).includes(DIRECT_ONLY[0]), 'the builder preview renders different forms for the two configurations', `BELT ${pb.stepCount} steps, DIRECT ${pd.stepCount} steps`);

  t.step('3. Generate an inspection for each configuration');
  const common = { equipmentType: 'AHU', procedureKey: PROC, requirementKey: 'AHU.REQ.FAN_MOTOR_INSPECT', ruleKey: 'AHU.FAN_FAULT_OR_ABNORMAL_SHUTDOWN', procedure: proc, trigger: { eventType: 'EQUIPMENT_FAULT', componentType: 'FAN', description: 'Scenario 3: supply fan tripped' } };
  const belt = await prepareRecord(actors, source, { ...common, tagPrefix: 'SCN3-BELT', name: 'Scenario 3 belt-drive AHU', configuration: { fan_drive: 'BELT', fan_speed_control: 'VFD' } });
  const direct = await prepareRecord(actors, source, { ...common, tagPrefix: 'SCN3-DIRECT', name: 'Scenario 3 direct-drive AHU', configuration: { fan_drive: 'DIRECT', fan_speed_control: 'EC' } });
  t.check(belt.record.procedureVersionId === proc.id && direct.record.procedureVersionId === proc.id, 'both work orders pin the same approved procedure version', `${belt.record.recordNumber}, ${direct.record.recordNumber}`);
  const gapKeys = (x) => x.ready.before.gaps.map((g) => g.key);
  t.check(gapKeys(belt).includes('belt_tension_specification') && !gapKeys(direct).includes('belt_tension_specification') && !gapKeys(direct).some((k) => k.startsWith('ahu.supply_fan.vibration.fan_bearing')), 'only the belt-drive unit needs belt and fan-bearing values approved before issue');
  const ib = inspection(T, belt.record.id);
  const id = inspection(T, direct.record.id);
  t.must((await ib.start()).status === 201 && (await id.start()).status === 201, 'the technician starts both inspections');
  const [vb, vd] = [await ib.view(), await id.view()];
  const formOf = (v) => v.inspection.sections.flatMap((s) => s.steps.map((x) => x.key));

  t.step('4. Irrelevant steps are excluded');
  t.check(BELT_ONLY.every((k) => formOf(vb).includes(k)) && !formOf(vb).includes(DIRECT_ONLY[0]), 'the belt-drive form has the belt, pulley and fan-bearing steps and not the direct-drive check', `${formOf(vb).length} steps`);
  t.check(BELT_ONLY.every((k) => !formOf(vd).includes(k)) && formOf(vd).includes(DIRECT_ONLY[0]), 'the direct-drive form has none of them, and has the direct-drive check', `${formOf(vd).length} steps`);
  let r = await id.respond('insp.belts', { value: 'OK' });
  t.check(r.status >= 400 && r.status < 500, 'an answer to a belt step is refused on the direct-drive inspection', `${r.status} ${ok(r) ? '' : msg(r)}`);
  const critD = Object.fromEntries(vd.preview.criteria.map((c) => [c.criterionKey, c.result]));
  t.check(!('fan_vib_within_limit' in critD) || critD.fan_vib_within_limit === 'NOT_APPLICABLE', 'the belt-only acceptance criteria do not apply to the direct-drive unit', `fan_vib_within_limit: ${critD.fan_vib_within_limit ?? 'absent'}`);

  t.step('5. All required steps remain mandatory');
  r = await ib.submit();
  const missB = r.body.missingSteps ?? [];
  t.check(r.status === 409 && ['insp.belts', 'insp.motor', 'restore.guards'].every((k) => missB.includes(k)), 'the belt-drive inspection cannot be submitted without its belt and common steps', `${missB.length} missing`);
  r = await id.submit();
  const missD = r.body.missingSteps ?? [];
  t.check(r.status === 409 && ['insp.direct_fan_mount', 'insp.motor', 'restore.guards'].every((k) => missD.includes(k)) && !missD.some((k) => BELT_ONLY.includes(k)), 'the direct-drive inspection demands its own required steps and none of the excluded ones', `${missD.length} missing`);
  const answers = { 'pre.noise': 'NORMAL', 'insp.motor': 'OK', 'insp.direct_fan_mount': 'SECURE' };
  await completeForm(ib, answers, { tag: belt.tag, skip: ['pre.vib_fan'] });
  r = await ib.submit();
  t.check(r.status === 409 && (r.body.missingSteps ?? []).includes('pre.vib_fan'), 'leaving one required belt-drive measurement out still blocks the submission', JSON.stringify(r.body.missingSteps));
  await ib.measure('pre.vib_fan', 2.1, 'mm/s');
  r = await ib.submit();
  t.check(ok(r), 'with it recorded, the belt-drive inspection is submitted', `${r.status} ${ok(r) ? '' : msg(r)}`);
  await completeForm(id, answers, { tag: direct.tag });
  r = await id.submit();
  t.check(ok(r), 'the direct-drive inspection is submitted with fewer steps', `${r.status} ${ok(r) ? '' : msg(r)}`);
  const optional = ['pre.brg_temp', 'insp.electrical_test'];
  const vb2 = await ib.view();
  t.check(optional.every((k) => !vb2.inputs.responses[k] && !(Array.isArray(vb2.inputs.measurements) ? vb2.inputs.measurements.some((m) => m.measurementKey === k) : vb2.inputs.measurements[k])), 'optional steps were skipped and did not block either submission');
  r = await actors.S('POST', `${AS}/records/${direct.record.id}/verification/review`, { decision: 'REJECT' });
  t.check(r.status === 400, 'a supervisor rejection needs a written reason', `status ${r.status}`);
  r = await actors.S('POST', `${AS}/records/${direct.record.id}/verification/review`, { decision: 'REJECT', note: 'Scenario 3: the fault cause is not recorded; the inspection does not show why the fan tripped.' });
  t.check(ok(r) && r.body.verificationStatus === 'REJECTED', 'the supervisor rejects the direct-drive submission, with a reason', `${r.status} ${ok(r) ? '' : msg(r)}`);
  r = await actors.S('POST', `${AS}/records/${belt.record.id}/verification/review`, { decision: 'VERIFY', note: 'Scenario 3: belt-drive steps checked' });
  t.check(ok(r) && r.body.verificationStatus === 'VERIFIED', 'and verifies the belt-drive one', `${r.status} ${ok(r) ? '' : msg(r)}`);
  const hist = (await A('GET', `${AS}/records/${direct.record.id}`)).body;
  t.check(hist.events.some((e) => e.toStatus === 'REJECTED' && /fault cause/.test(e.justification ?? '')) && hist.historyIntegrity.valid, 'the rejection and its reason are in the hash-chained history');
  t.note(`records ${belt.record.recordNumber} (belt), ${direct.record.recordNumber} (direct); procedure v${pv.version}`);
}
