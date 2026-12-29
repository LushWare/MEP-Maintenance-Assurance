import * as fs from 'fs';
import * as path from 'path';
import type { MaintenanceProcedure, ProcedureStep } from '@tscrm/assurance-contracts';
import {
  activeSteps, answerIn, checkAnswer, checkProcedure, evaluateVerification, formActivity, renderInspectionForm, scanIdentifiesAsset,
  type ProcedureCheckContext, type StepResponse, type VerificationInput,
} from '../src';
import { ctx, limit, NOW, PROCEDURES, RULES, setting, TEMPLATES } from './helpers';

const CONFIG = { fan_drive: 'BELT', fan_speed_control: 'VFD', heating: 'NONE', airflow_measurement: 'NONE' };
const clone = <T>(x: T): T => JSON.parse(JSON.stringify(x)) as T;
const filter = () => clone(PROCEDURES['AHU.PROC.FILTER_INSPECT_REPLACE']!);
const form = (p: MaintenanceProcedure) => renderInspectionForm(p, CONFIG);
const step = (over: Partial<ProcedureStep>): ProcedureStep => ({ key: 's', title: 'S', instruction: 'Do it', stepType: 'TEXT', required: true, ...over });

describe('formActivity (answer-based conditions)', () => {
  it('leaves dependent steps undetermined until the controlling step is answered', () => {
    const a = formActivity(form(filter()), {});
    expect(a.steps['exec.decision']).toEqual({ active: true });
    expect(a.steps['exec.install']).toMatchObject({ active: false, undetermined: true });
    expect(a.steps['exec.no_replacement_reason']).toMatchObject({ active: false, undetermined: true });
  });

  it('shows the replacement steps for a replacement and the reason step for none', () => {
    const replaced = formActivity(form(filter()), { 'exec.decision': { value: 'PRE_ONLY' } });
    expect(replaced.steps['exec.install']!.active).toBe(true);
    expect(replaced.steps['exec.after_photo']!.active).toBe(true);
    expect(replaced.steps['exec.no_replacement_reason']).toMatchObject({ active: false, undetermined: false });

    const none = formActivity(form(filter()), { 'exec.decision': { value: 'NONE' } });
    expect(none.steps['exec.no_replacement_reason']!.active).toBe(true);
    const install = none.steps['exec.install']!;
    expect(install.active).toBe(false);
    expect(!install.active && install.reason).toMatch(/answered NONE; applies only for BOTH or PRE_ONLY or FINAL_ONLY/);
  });

  it('applies section conditions, chains and multi-select answers', () => {
    const sections = [
      { key: 'a', steps: [step({ key: 'a.kind', stepType: 'MULTI_SELECT', options: [{ value: 'X', label: 'X' }, { value: 'Y', label: 'Y' }] })] },
      { key: 'b', showWhen: { stepKey: 'a.kind', in: ['Y'] }, steps: [step({ key: 'b.sel', stepType: 'SELECTION', options: [{ value: 'P', label: 'P' }, { value: 'Q', label: 'Q' }] })] },
      { key: 'c', steps: [step({ key: 'c.dep', showWhen: { stepKey: 'b.sel', in: ['Q'] } })] },
    ];
    const x = formActivity(sections, { 'a.kind': { value: ['X'] }, 'b.sel': { value: 'Q' } });
    expect(x.sections.b!.active).toBe(false);
    expect(x.steps['b.sel']!.active).toBe(false);
    // b.sel does not apply, so its (stale) answer does not switch c.dep on
    expect(x.steps['c.dep']).toMatchObject({ active: false, undetermined: false, reason: expect.stringMatching(/does not apply/) });

    const y = formActivity(sections, { 'a.kind': { value: ['X', 'Y'] }, 'b.sel': { value: 'Q' } });
    expect(activeSteps(sections, { 'a.kind': { value: ['X', 'Y'] }, 'b.sel': { value: 'Q' } }).map((s) => s.key)).toEqual(['a.kind', 'b.sel', 'c.dep']);
    expect(y.steps['c.dep']!.active).toBe(true);
  });

  it('never lets a step depend on a later one', () => {
    const sections = [{ key: 'a', steps: [step({ key: 'first', showWhen: { stepKey: 'second', in: ['A'] } }), step({ key: 'second', stepType: 'SELECTION', options: [{ value: 'A', label: 'A' }] })] }];
    expect(formActivity(sections, { second: { value: 'A' } }).steps.first).toMatchObject({ active: false, undetermined: false });
  });

  it('matches answers by value', () => {
    expect(answerIn(['A', 'B'], ['B'])).toBe(true);
    expect(answerIn('A', ['B'])).toBe(false);
    expect(answerIn(null, ['B'])).toBe(false);
  });
});

describe('checkAnswer (field types)', () => {
  const multi = step({ key: 'm', stepType: 'MULTI_SELECT', minSelections: 2, options: [{ value: 'A', label: 'A' }, { value: 'B', label: 'B' }, { value: 'C', label: 'C' }] });

  it('checks selections', () => {
    const sel = step({ stepType: 'SELECTION', options: [{ value: 'OK', label: 'OK' }] });
    expect(checkAnswer(sel, { value: 'OK', completed: true })).toEqual({ ok: true, value: 'OK' });
    expect(checkAnswer(sel, { value: 'NO', completed: true })).toMatchObject({ ok: false });
    expect(checkAnswer(sel, { completed: true })).toMatchObject({ ok: false, message: 'Choose one of the options' });
  });

  it('checks multi-select answers, keeping the procedure order', () => {
    expect(checkAnswer(multi, { values: ['C', 'A', 'A'], completed: true })).toEqual({ ok: true, value: ['A', 'C'] });
    expect(checkAnswer(multi, { values: ['A'], completed: true })).toMatchObject({ ok: false, message: 'Choose at least 2 options' });
    expect(checkAnswer(multi, { values: ['A'], completed: false })).toEqual({ ok: true, value: ['A'] });
    expect(checkAnswer(multi, { values: ['Z'], completed: false })).toMatchObject({ ok: false });
  });

  it('checks dates and date-times', () => {
    const d = step({ stepType: 'DATE' });
    expect(checkAnswer(d, { value: '2026-02-28', completed: true })).toEqual({ ok: true, value: '2026-02-28' });
    expect(checkAnswer(d, { value: '2026-02-30', completed: true })).toMatchObject({ ok: false });
    expect(checkAnswer(d, { value: '28/02/2026', completed: true })).toMatchObject({ ok: false });
    const dt = step({ stepType: 'DATE', dateMode: 'DATETIME' });
    expect(checkAnswer(dt, { value: '2026-05-01T14:30+04:00', completed: true })).toEqual({ ok: true, value: '2026-05-01T10:30:00.000Z' });
    expect(checkAnswer(dt, { value: '2026-05-01T14:30', completed: true })).toMatchObject({ ok: false });
  });

  it('checks scanned codes and keeps values only for value-carrying steps', () => {
    expect(checkAnswer(step({ stepType: 'SCAN' }), { value: ' AHU-01 ', completed: true })).toEqual({ ok: true, value: 'AHU-01' });
    expect(checkAnswer(step({ stepType: 'SCAN' }), { completed: true })).toMatchObject({ ok: false });
    expect(checkAnswer(step({ stepType: 'CHECK' }), { value: 'x', completed: true })).toEqual({ ok: true, value: null });
  });

  it('recognises the asset from its tag, id or a link', () => {
    const asset = { assetId: '12bc370d-1407-411e-8a4a-94dbf91413aa', assetTag: 'AHU-L2-01' };
    expect(scanIdentifiesAsset(' ahu-l2-01 ', asset)).toBe(true);
    expect(scanIdentifiesAsset(asset.assetId, asset)).toBe(true);
    expect(scanIdentifiesAsset(`https://example.test/assets/${asset.assetId}`, asset)).toBe(true);
    expect(scanIdentifiesAsset('https://example.test/scan?asset=AHU-L2-01', asset)).toBe(true);
    expect(scanIdentifiesAsset('AHU-L2-02', asset)).toBe(false);
  });
});

describe('verification with answer-based steps', () => {
  const engineCtx = ctx('AHU', CONFIG, [limit('ahu.final_filter.dp', 'Pa', { warning_high: 200 }), limit('ahu.prefilter.dp', 'Pa', { warning_high: 120 }), limit('ahu.supply_fan.motor_current', 'A', { expected_min: 10, expected_max: 20 })], [
    setting('verification.filter_dp.min_reduction_percent', 20, '%'),
    setting('assessment.operating_point.frequency_tolerance', 2, 'Hz'),
    setting('verification.post_telemetry_window_seconds', 86400, 's'),
  ]);
  const base = (responses: Record<string, StepResponse>): VerificationInput => ({ ctx: engineCtx, at: NOW, responses, measurements: {}, findings: [], telemetryWindow: null, submitted: true });

  it('does not demand the replacement steps or their photo when nothing is replaced', () => {
    const ev = evaluateVerification(filter(), base({ 'exec.decision': { completed: true, value: 'NONE' } }));
    expect(ev.procedural.missingSteps).toContain('exec.no_replacement_reason');
    expect(ev.procedural.missingSteps).not.toContain('exec.install');
    expect(ev.procedural.missingEvidence.some((e) => e.startsWith('exec.after_photo'))).toBe(false);
    expect(ev.criteria.find((c) => c.criterionKey === 'required_steps')!.explanation).toMatch(/exec.no_replacement_reason/);
  });

  it('demands them when filters are replaced', () => {
    const ev = evaluateVerification(filter(), base({ 'exec.decision': { completed: true, value: 'BOTH' } }));
    expect(ev.procedural.missingSteps).toEqual(expect.arrayContaining(['exec.install', 'exec.disposal', 'exec.after_photo']));
    expect(ev.procedural.missingSteps).not.toContain('exec.no_replacement_reason');
    expect(ev.procedural.missingEvidence).toContain('exec.after_photo:PHOTO');
  });

  it('treats a measurement of a step that does not apply as not applicable, and undecided as not evaluable', () => {
    const p = filter();
    const post = p.sections.find((s) => s.key === 'post')!;
    post.steps.find((s) => s.key === 'post.fan_current')!.showWhen = { stepKey: 'exec.decision', in: ['BOTH'] };
    const crit = (decision?: string) => evaluateVerification(p, base(decision ? { 'exec.decision': { completed: true, value: decision } } : {})).criteria.find((c) => c.criterionKey === 'fan_current_not_above_max')!;
    expect(crit('NONE')).toMatchObject({ result: 'NOT_APPLICABLE', explanation: expect.stringMatching(/post.fan_current is not taken/) });
    expect(crit().result).toBe('NOT_EVALUABLE');
    expect(crit('BOTH').result).toBe('NOT_EVALUABLE'); // applies, but not measured
  });
});

describe('checkProcedure: answer conditions and field types', () => {
  const requirementKeys = (JSON.parse(fs.readFileSync(path.resolve(__dirname, '..', '..', '..', 'content', 'maintenance-requirements', 'mvp.requirements.json'), 'utf8')) as { requirementKey: string }[]).map((r) => r.requirementKey);
  const cctx: ProcedureCheckContext = { templates: Object.values(TEMPLATES), requirementKeys, ruleKeys: Object.keys(RULES) };
  const issues = (p: MaintenanceProcedure) => checkProcedure(p, cctx);
  const find = (p: MaintenanceProcedure, key: string) => p.sections.flatMap((s) => s.steps).find((s) => s.key === key)!;

  it('accepts the platform filter procedure with its conditions', () => {
    expect(issues(filter()).filter((i) => i.level === 'ERROR')).toEqual([]);
  });

  it('refuses conditions on later, missing or non-choice steps and on unknown options', () => {
    const p = filter();
    find(p, 'prep.notify').showWhen = { stepKey: 'exec.decision', in: ['BOTH'] };
    find(p, 'exec.install').showWhen = { stepKey: 'exec.decision', in: ['SOME'] };
    find(p, 'exec.batch').showWhen = { stepKey: 'insp.housing', in: ['x'] };
    find(p, 'exec.disposal').showWhen = { stepKey: 'nope', in: ['x'] };
    const msgs = issues(p).filter((i) => i.level === 'ERROR').map((i) => i.message).join('\n');
    expect(msgs).toMatch(/must refer to an earlier step; exec.decision comes later/);
    expect(msgs).toMatch(/exec.decision has no option SOME/);
    expect(msgs).toMatch(/insp.housing is CHECK; showWhen needs a SELECTION or MULTI_SELECT step/);
    expect(msgs).toMatch(/Step nope does not exist/);
  });

  it('checks the new field types and warns about conditional safety gates and primary criteria', () => {
    const p = filter();
    const exec = p.sections.find((s) => s.key === 'exec')!;
    exec.steps.push({ key: 'exec.which', title: 'Which', instruction: 'Choose', stepType: 'MULTI_SELECT', required: true, minSelections: 3, options: [{ value: 'A', label: 'A' }] });
    exec.steps.push({ key: 'exec.gate', title: 'Gate', instruction: 'Confirm', stepType: 'SAFETY_GATE', required: true, showWhen: { stepKey: 'exec.decision', in: ['BOTH'] } });
    find(p, 'post.ff_dp').showWhen = { stepKey: 'exec.decision', in: ['BOTH'] };
    find(p, 'close.notes').dateMode = 'DATE';
    const all = issues(p);
    const errs = all.filter((i) => i.level === 'ERROR').map((i) => i.message).join('\n');
    const warns = all.filter((i) => i.level === 'WARNING').map((i) => i.message).join('\n');
    expect(errs).toMatch(/MULTI_SELECT step needs at least two options/);
    expect(errs).toMatch(/minSelections 3 is more than the 1 options/);
    expect(warns).toMatch(/safety gate depends on an answer/);
    expect(warns).toMatch(/post.ff_dp is taken only for some answers/);
    expect(warns).toMatch(/dateMode is used only by DATE steps/);
  });
});
