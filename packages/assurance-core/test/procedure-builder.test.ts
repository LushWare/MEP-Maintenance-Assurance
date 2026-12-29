import * as fs from 'fs';
import * as path from 'path';
import type { MaintenanceProcedure } from '@tscrm/assurance-contracts';
import { checkProcedure, compareProcedures, compareVersions, nextProcedureVersion, procedureSkeleton, type ProcedureCheckContext } from '../src';
import { PROCEDURES, RULES, TEMPLATES } from './helpers';

const requirementKeys = (JSON.parse(fs.readFileSync(path.resolve(__dirname, '..', '..', '..', 'content', 'maintenance-requirements', 'mvp.requirements.json'), 'utf8')) as { requirementKey: string }[]).map((r) => r.requirementKey);
const ctx: ProcedureCheckContext = { templates: Object.values(TEMPLATES), requirementKeys, ruleKeys: Object.keys(RULES) };
const clone = <T>(x: T): T => JSON.parse(JSON.stringify(x)) as T;
const fan = () => clone(PROCEDURES['AHU.PROC.FAN_MOTOR_INSPECT']!);
const errors = (p: unknown) => checkProcedure(p, ctx).filter((i) => i.level === 'ERROR');

describe('checkProcedure', () => {
  it.each(Object.keys(PROCEDURES))('platform procedure %s has no errors', (key) => {
    expect(errors(PROCEDURES[key])).toEqual([]);
  });

  it('reports schema errors first, without running the reference checks', () => {
    const p = fan() as unknown as Record<string, unknown>;
    delete p.sections;
    const issues = checkProcedure(p, ctx);
    expect(issues.length).toBeGreaterThan(0);
    expect(issues.every((i) => i.level === 'ERROR' && /sections/.test(i.message))).toBe(true);
  });

  it('finds unknown parameters, wrong units, settings, options, requirements and duplicate keys', () => {
    const p = fan();
    const steps = p.sections.flatMap((s) => s.steps);
    const m = steps.find((s) => s.measurement?.parameterKey)!;
    m.measurement!.unit = 'furlong';
    steps[1]!.key = steps[0]!.key;
    p.requirementKeys = ['AHU.REQ.DOES_NOT_EXIST'];
    p.sections[0]!.condition = { option: 'no_such_option', in: ['x'] };
    p.verification.postTelemetryWindowSetting = 'no.such.setting';
    const msgs = errors(p).map((i) => i.message).join('\n');
    expect(msgs).toMatch(/Unit furlong differs/);
    expect(msgs).toMatch(/Duplicate step key/);
    expect(msgs).toMatch(/Requirement AHU.REQ.DOES_NOT_EXIST/);
    expect(msgs).toMatch(/Unknown configuration option no_such_option/);
    expect(msgs).toMatch(/Setting no.such.setting/);
  });

  it('finds criteria that refer to missing measurements or steps', () => {
    const p = fan();
    p.acceptanceCriteria.push({ criterionKey: 'x_missing', label: 'x', significance: 'SECONDARY', kind: 'WITHIN_LIMIT', measurementKey: 'nope', limit: { parameterKey: 'nope.param', level: 'warning_high', op: 'lte' } });
    p.acceptanceCriteria.push({ criterionKey: 'y_missing', label: 'y', significance: 'SECONDARY', kind: 'STEPS_COMPLETED', stepKeys: ['no_step'] });
    const msgs = errors(p).map((i) => i.message).join('\n');
    expect(msgs).toMatch(/Measurement nope is not defined/);
    expect(msgs).toMatch(/Parameter nope.param is not in the template/);
    expect(msgs).toMatch(/Step no_step does not exist/);
  });

  it('requires an isolation gate before work when isolation is required', () => {
    const p = fan();
    for (const s of p.sections) s.steps = s.steps.filter((st) => st.stepType !== 'SAFETY_GATE');
    p.sections = p.sections.filter((s) => s.steps.length);
    expect(errors(p).map((i) => i.message).join('\n')).toMatch(/Isolation is required/);
  });

  it('warns about numbers written into instructions', () => {
    const p = fan();
    p.sections[0]!.steps[0]!.instruction += ' Wait 15 minutes.';
    expect(checkProcedure(p, ctx).some((i) => i.level === 'WARNING' && /Numeric value/.test(i.message))).toBe(true);
  });

  it('the skeleton passes the schema and the reference checks', () => {
    const s = procedureSkeleton({ procedureKey: 'AHU.PROC.TEST', version: '0.1.0', title: 'Test procedure', objective: 'Exercise the skeleton.', equipmentType: 'AHU', requirementKeys: [requirementKeys.find((k) => k.startsWith('AHU'))!] });
    expect(errors(s)).toEqual([]);
  });
});

describe('compareProcedures', () => {
  it('identical documents have no differences (version and status ignored)', () => {
    const a = fan();
    const b = fan();
    b.version = '9.9.9';
    b.status = 'IN_REVIEW';
    expect(compareProcedures(a, b).identical).toBe(true);
  });

  it('reports field, section, step and criterion changes by key', () => {
    const a = fan();
    const b = fan();
    b.title = 'Changed title';
    b.safety.ppe = [...b.safety.ppe, 'Hearing protection'];
    const first = b.sections[0]!;
    first.title = 'Renamed';
    const removed = b.sections[1]!.steps.pop()!;
    first.steps.push({ key: 'new_step', title: 'New', instruction: 'Do it.', stepType: 'CHECK', required: true });
    first.steps[0]!.required = !first.steps[0]!.required;
    b.acceptanceCriteria = b.acceptanceCriteria.slice(1);
    const d = compareProcedures(a, b);
    expect(d.identical).toBe(false);
    expect(d.fields.map((f) => f.path)).toEqual(['safety', 'title']);
    expect(d.sections).toEqual([expect.objectContaining({ key: first.key, change: 'CHANGED', fields: [expect.objectContaining({ path: 'title', after: 'Renamed' })] })]);
    expect(d.steps).toEqual(expect.arrayContaining([
      expect.objectContaining({ key: 'new_step', change: 'ADDED', section: first.key }),
      expect.objectContaining({ key: removed.key, change: 'REMOVED' }),
      expect.objectContaining({ key: first.steps[0]!.key, change: 'CHANGED', fields: [expect.objectContaining({ path: 'required' })] }),
    ]));
    expect(d.criteria).toEqual([expect.objectContaining({ key: a.acceptanceCriteria[0]!.criterionKey, change: 'REMOVED' })]);
  });

  it('reports a step moved to another section as a change of section, and a reorder as a move', () => {
    const a = fan();
    const b = fan();
    const step = b.sections[1]!.steps.shift()!;
    b.sections[0]!.steps.push(step);
    const d = compareProcedures(a, b);
    expect(d.steps.find((s) => s.key === step.key)).toEqual(expect.objectContaining({ change: 'CHANGED', fields: [expect.objectContaining({ path: 'section' })] }));
    const c = fan();
    const steps = c.sections.find((s) => s.steps.length > 1)!.steps;
    steps.reverse();
    expect(compareProcedures(a, c).steps.every((s) => s.change === 'MOVED')).toBe(true);
  });
});

describe('versions', () => {
  it('raises the minor part of the highest version', () => {
    expect(nextProcedureVersion([])).toBe('0.1.0');
    expect(nextProcedureVersion(['0.1.0', '0.10.0', '0.9.3'])).toBe('0.11.0');
    expect(nextProcedureVersion(['1.2.3'])).toBe('1.3.0');
    expect(['0.10.0', '0.2.0', '1.0.0'].sort(compareVersions)).toEqual(['0.2.0', '0.10.0', '1.0.0']);
  });
});

export type { MaintenanceProcedure };
