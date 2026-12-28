/**
 * Validates every file under /content against its schema, then checks that the
 * content is internally consistent: every parameter, limit, setting, OEM value,
 * step, measurement, rule, requirement and procedure that something refers to
 * actually exists. Also enforces the engineering guard-rails: no content is
 * marked APPROVED, nothing hard-codes a threshold.
 */
import * as fs from 'fs';
import * as path from 'path';
import {
  validate,
  EquipmentTemplate,
  EngineeringRule,
  MaintenanceProcedure,
  MaintenanceRequirement,
  Condition,
  Operand,
  ConfigurationCondition,
} from '../src';

const CONTENT = path.resolve(__dirname, '..', '..', '..', 'content');

function readJson<T>(rel: string): T {
  return JSON.parse(fs.readFileSync(path.join(CONTENT, rel), 'utf8')) as T;
}
function listJson(dir: string): string[] {
  return fs.readdirSync(path.join(CONTENT, dir)).filter((f) => f.endsWith('.json')).map((f) => `${dir}/${f}`);
}

const templates = listJson('equipment-templates').map((f) => ({ file: f, doc: readJson<EquipmentTemplate>(f) }));
const rules = listJson('engineering-rules').flatMap((f) => readJson<EngineeringRule[]>(f).map((doc) => ({ file: f, doc })));
const procedures = listJson('maintenance-procedures').map((f) => ({ file: f, doc: readJson<MaintenanceProcedure>(f) }));
const requirements = listJson('maintenance-requirements').flatMap((f) =>
  readJson<MaintenanceRequirement[]>(f).map((doc) => ({ file: f, doc })),
);

const templateByType = new Map(templates.map((t) => [t.doc.equipmentType, t.doc]));
const ruleKeys = new Set(rules.map((r) => r.doc.ruleKey));
const procedureKeys = new Set(procedures.map((p) => p.doc.procedureKey));
const requirementKeys = new Set(requirements.map((r) => r.doc.requirementKey));

function templateFor(equipmentTypes: string[]): EquipmentTemplate {
  expect(equipmentTypes).toHaveLength(1);
  const t = templateByType.get(equipmentTypes[0]!);
  if (!t) throw new Error(`No template for ${equipmentTypes[0]}`);
  return t;
}

function checkConfigCondition(t: EquipmentTemplate, c: ConfigurationCondition | undefined, where: string): void {
  if (!c) return;
  const opt = (t.configurationOptions ?? []).find((o) => o.key === c.option);
  expect({ where, option: c.option, exists: !!opt }).toEqual({ where, option: c.option, exists: true });
  for (const v of c.in) expect({ where, value: v, allowed: opt!.values.includes(v) }).toEqual({ where, value: v, allowed: true });
}

describe('content validates against schemas', () => {
  it.each(templates.map((t) => [t.file, t.doc]))('template %s', (_f, doc) => {
    expect(validate('equipmentTemplate', doc).errors).toEqual([]);
  });
  it.each(rules.map((r) => [`${r.file}#${r.doc.ruleKey}`, r.doc]))('rule %s', (_f, doc) => {
    expect(validate('engineeringRule', doc).errors).toEqual([]);
  });
  it.each(procedures.map((p) => [p.file, p.doc]))('procedure %s', (_f, doc) => {
    expect(validate('maintenanceProcedure', doc).errors).toEqual([]);
  });
  it.each(requirements.map((r) => [`${r.file}#${r.doc.requirementKey}`, r.doc]))('requirement %s', (_f, doc) => {
    expect(validate('maintenanceRequirement', doc).errors).toEqual([]);
  });
  it('example documents validate', () => {
    for (const f of listJson('examples')) {
      const doc = readJson<Record<string, unknown>>(f);
      const name = f.includes('telemetry')
        ? 'telemetryBatch'
        : f.includes('event')
          ? 'domainEvent'
          : f.includes('assurance-record')
            ? 'assuranceRecord'
            : null;
      if (!name) throw new Error(`Unclassified example ${f}`);
      const docs = Array.isArray(doc) ? doc : [doc];
      for (const d of docs) expect({ f, errors: validate(name, d).errors }).toEqual({ f, errors: [] });
    }
  });
});

describe('MVP scope', () => {
  it('has the two MVP equipment templates', () => {
    expect([...templateByType.keys()].sort()).toEqual(['AHU', 'CHW_PUMP']);
  });
  it('has at least five rules covering every rule type', () => {
    expect(rules.length).toBeGreaterThanOrEqual(5);
    const types = new Set(rules.map((r) => r.doc.ruleType));
    for (const t of ['THRESHOLD', 'OPERATING_RANGE', 'TIME_BASED', 'RUNTIME_BASED', 'CONDITION_BASED', 'TREND', 'MULTI_PARAMETER']) {
      expect(types).toContain(t);
    }
    expect(rules.some((r) => (r.doc.applicability.context ?? []).length > 0)).toBe(true);
  });
  it('has the four MVP procedures', () => {
    expect([...procedureKeys].sort()).toEqual([
      'AHU.PROC.FAN_MOTOR_INSPECT', 'AHU.PROC.FILTER_INSPECT_REPLACE', 'CHWP.PROC.PERFORMANCE_INSPECT', 'CHWP.PROC.PUMP_BEARING_INSPECT',
    ]);
  });
});

describe('engineering guard-rails', () => {
  const all = [...templates, ...rules, ...procedures, ...requirements].map((x) => x.doc);
  it('no content is APPROVED or presented as real (all illustrative, awaiting engineering approval)', () => {
    for (const d of all) {
      expect(d.status).not.toBe('APPROVED');
      expect(d.illustrative).toBe(true);
    }
  });

  function operands(c: Condition): Operand[] {
    if ('all' in c) return c.all.flatMap(operands);
    if ('any' in c) return c.any.flatMap(operands);
    if ('not' in c) return operands(c.not);
    if ('compare' in c) return [c.compare.left, c.compare.right];
    if ('outsideRange' in c) return [c.outsideRange.low, c.outsideRange.high];
    if ('trend' in c) return [c.trend.right];
    if ('elapsedSince' in c) return [c.elapsedSince.right];
    if ('runtimeSince' in c) return [c.runtimeSince.right];
    if ('cyclesSince' in c) return [c.cyclesSince.right];
    if ('eventSince' in c) return c.eventSince.right ? [c.eventSince.right] : [];
    return [];
  }

  it('rules contain no numeric constants: thresholds come only from approved limits and settings', () => {
    for (const { doc } of rules) {
      const conds = [doc.condition, ...(doc.clearCondition ? [doc.clearCondition] : [])];
      for (const op of conds.flatMap(operands)) {
        if ('constant' in op) expect({ rule: doc.ruleKey, constant: typeof op.constant.value }).not.toEqual({ rule: doc.ruleKey, constant: 'number' });
      }
    }
  });
  it('templates never carry limit values', () => {
    for (const { doc } of templates) {
      const text = JSON.stringify(doc.parameters);
      for (const lvl of ['warning_high', 'warning_low', 'critical_high', 'critical_low', 'expected_min', 'expected_max', 'designValue']) {
        expect(text).not.toContain(`"${lvl}"`);
      }
    }
  });
});

describe('referential integrity', () => {
  it('templates: components, parameters, slots, derivations and conditions resolve', () => {
    for (const { doc: t } of templates) {
      const comps = new Set(t.components.map((c) => c.key));
      const params = new Set(t.parameters.map((p) => p.key));
      const modes = new Set(t.operatingModes.map((m) => m.key));
      expect(comps.size).toBe(t.components.length);
      expect(params.size).toBe(t.parameters.length);
      for (const c of t.components) {
        if (c.parentKey) expect(comps).toContain(c.parentKey);
        checkConfigCondition(t, c.condition, `${t.templateKey} component ${c.key}`);
      }
      for (const f of t.specificationFields) {
        if (f.componentKey) expect(comps).toContain(f.componentKey);
        checkConfigCondition(t, f.condition, `${t.templateKey} spec ${f.key}`);
      }
      for (const p of t.parameters) {
        if (p.componentKey) expect(comps).toContain(p.componentKey);
        for (const m of p.operatingModes ?? []) expect(modes).toContain(m);
        for (const o of p.derivation?.operands ?? []) expect(params).toContain(o);
        checkConfigCondition(t, p.condition, `${t.templateKey} parameter ${p.key}`);
      }
      for (const s of t.sensorSlots) {
        expect(params).toContain(s.parameterKey);
        checkConfigCondition(t, s.condition, `${t.templateKey} slot ${s.key}`);
      }
      for (const k of t.ruleKeys ?? []) expect(ruleKeys).toContain(k);
      for (const k of t.procedureKeys ?? []) expect(procedureKeys).toContain(k);
    }
  });

  it('rules: inputs, limits, settings, modes and requirements resolve', () => {
    for (const { doc: r } of rules) {
      const t = templateFor(r.applicability.equipmentTypes);
      const params = new Map(t.parameters.map((p) => [p.key, p]));
      const settings = new Set((t.settings ?? []).map((s) => s.key));
      const modes = new Set(t.operatingModes.map((m) => m.key));
      const components = new Set(t.components.map((c) => c.componentType));
      const aliases = new Map(r.inputs.map((i) => [i.alias, i.parameterKey]));
      for (const i of r.inputs) expect({ rule: r.ruleKey, param: i.parameterKey, ok: params.has(i.parameterKey) }).toEqual({ rule: r.ruleKey, param: i.parameterKey, ok: true });
      for (const m of r.applicability.operatingModes ?? []) expect(modes).toContain(m);
      for (const ct of r.applicability.componentTypes ?? []) expect(components).toContain(ct);
      for (const c of r.applicability.configuration ?? []) checkConfigCondition(t, c, r.ruleKey);
      for (const k of r.outcome.recommendedRequirementKeys ?? []) expect(requirementKeys).toContain(k);

      const visit = (c: Condition, other?: string): void => {
        const checkOperand = (op: Operand, sibling?: string): void => {
          if ('input' in op) expect(aliases.has(op.input)).toBe(true);
          if ('setting' in op) expect({ rule: r.ruleKey, setting: op.setting, ok: settings.has(op.setting) }).toEqual({ rule: r.ruleKey, setting: op.setting, ok: true });
          if ('limit' in op) {
            const pk = op.limit.parameterKey ?? (sibling ? aliases.get(sibling) : undefined);
            expect(pk).toBeDefined();
            expect({ rule: r.ruleKey, pk, policy: params.get(pk!)?.limitsPolicy }).toEqual({ rule: r.ruleKey, pk, policy: 'REQUIRES_APPROVAL' });
          }
        };
        if ('all' in c) return c.all.forEach((x) => visit(x));
        if ('any' in c) return c.any.forEach((x) => visit(x));
        if ('not' in c) return visit(c.not);
        if ('compare' in c) {
          const l = 'input' in c.compare.left ? c.compare.left.input : undefined;
          const rr = 'input' in c.compare.right ? c.compare.right.input : undefined;
          checkOperand(c.compare.left, rr);
          checkOperand(c.compare.right, l);
          return;
        }
        if ('outsideRange' in c) {
          expect(aliases.has(c.outsideRange.input)).toBe(true);
          checkOperand(c.outsideRange.low, c.outsideRange.input);
          checkOperand(c.outsideRange.high, c.outsideRange.input);
          return;
        }
        if ('trend' in c) { expect(aliases.has(c.trend.input)).toBe(true); return checkOperand(c.trend.right, c.trend.input); }
        if ('elapsedSince' in c) { expect(requirementKeys).toContain(c.elapsedSince.requirementKey); return checkOperand(c.elapsedSince.right); }
        if ('runtimeSince' in c) { expect(requirementKeys).toContain(c.runtimeSince.requirementKey); return checkOperand(c.runtimeSince.right); }
        if ('cyclesSince' in c) {
          expect(requirementKeys).toContain(c.cyclesSince.requirementKey);
          // Starts are counted on a boolean run-status parameter: the given one, or the template's.
          const pk = c.cyclesSince.parameterKey ?? t.parameters.find((p) => p.key.endsWith('.run_status'))?.key;
          expect({ rule: r.ruleKey, pk, unit: pk ? params.get(pk)?.unit : undefined }).toEqual({ rule: r.ruleKey, pk: expect.any(String), unit: 'bool' });
          return checkOperand(c.cyclesSince.right);
        }
        if ('eventSince' in c) {
          expect(requirementKeys).toContain(c.eventSince.requirementKey);
          for (const ct of c.eventSince.componentTypes ?? []) expect({ rule: r.ruleKey, ct, ok: components.has(ct) }).toEqual({ rule: r.ruleKey, ct, ok: true });
          if (c.eventSince.right) checkOperand(c.eventSince.right);
          return;
        }
        if ('state' in c) { expect(aliases.has(c.state.input)).toBe(true); void other; }
      };
      visit(r.condition);
      if (r.clearCondition) visit(r.clearCondition);
    }
  });

  it('procedures: measurements, criteria, steps, OEM values and settings resolve', () => {
    for (const { doc: p } of procedures) {
      const t = templateFor(p.equipmentTypes);
      const params = new Map(t.parameters.map((x) => [x.key, x]));
      const settings = new Set((t.settings ?? []).map((s) => s.key));
      const specs = new Set(t.specificationFields.map((s) => s.key));
      const steps = p.sections.flatMap((s) => s.steps);
      const stepKeys = new Set(steps.map((s) => s.key));
      const toolKeys = new Set(p.tools.map((x) => x.key));
      expect(stepKeys.size).toBe(steps.length);
      const measurementKeys = new Set<string>();
      for (const s of steps) {
        checkConfigCondition(t, s.condition, `${p.procedureKey} ${s.key}`);
        if (s.measurement) {
          measurementKeys.add(s.measurement.measurementKey);
          if (s.measurement.parameterKey) {
            const param = params.get(s.measurement.parameterKey);
            expect({ step: s.key, param: s.measurement.parameterKey, ok: !!param }).toEqual({ step: s.key, param: s.measurement.parameterKey, ok: true });
            expect({ step: s.key, unit: s.measurement.unit }).toEqual({ step: s.key, unit: param!.unit });
          }
          if (s.measurement.instrumentToolKey) expect(toolKeys).toContain(s.measurement.instrumentToolKey);
        }
        for (const k of s.oemValueKeys ?? []) expect({ step: s.key, oem: k, ok: specs.has(k) }).toEqual({ step: s.key, oem: k, ok: true });
      }
      for (const o of p.oemValuesRequired ?? []) expect({ proc: p.procedureKey, oem: o.key, ok: specs.has(o.key) }).toEqual({ proc: p.procedureKey, oem: o.key, ok: true });
      if (p.verification.postTelemetryWindowSetting) expect(settings).toContain(p.verification.postTelemetryWindowSetting);
      for (const r of p.requirementKeys) expect(requirementKeys).toContain(r);
      for (const tr of p.triggers ?? []) if (tr.ruleKey) expect(ruleKeys).toContain(tr.ruleKey);

      const criteriaKeys = new Set<string>();
      for (const c of p.acceptanceCriteria) {
        expect(criteriaKeys.has(c.criterionKey)).toBe(false);
        criteriaKeys.add(c.criterionKey);
        const where = `${p.procedureKey}/${c.criterionKey}`;
        for (const mk of [c.measurementKey, c.preMeasurementKey, c.postMeasurementKey, c.operatingPointCheck?.measurementKey, c.operatingPointCheck?.referenceMeasurementKey]) {
          if (mk) expect({ where, mk, ok: measurementKeys.has(mk) }).toEqual({ where, mk, ok: true });
        }
        for (const sk of c.stepKeys ?? []) expect({ where, sk, ok: stepKeys.has(sk) }).toEqual({ where, sk, ok: true });
        for (const s of [c.improvement?.minChangeSetting, c.baseline?.toleranceSetting, c.operatingPointCheck?.toleranceSetting, c.operatingPointCheck?.referenceSetting]) {
          if (s) expect({ where, s, ok: settings.has(s) }).toEqual({ where, s, ok: true });
        }
        for (const pk of [c.limit?.parameterKey, c.baseline?.parameterKey, c.telemetry?.parameterKey]) {
          if (pk) expect({ where, pk, policy: params.get(pk)?.limitsPolicy }).toEqual({ where, pk, policy: 'REQUIRES_APPROVAL' });
        }
        if (c.appliesWhen?.stepKey) {
          const s = steps.find((x) => x.key === c.appliesWhen!.stepKey);
          expect(s?.options?.map((o) => o.value)).toEqual(expect.arrayContaining(c.appliesWhen.in!));
        }
        for (const rk of c.appliesWhen?.triggerRuleKeys ?? []) expect(ruleKeys).toContain(rk);
        checkConfigCondition(t, c.condition, where);
        if (c.kind === 'EVIDENCE_PRESENT') {
          for (const sk of c.stepKeys!) expect({ where, sk, hasEvidence: (steps.find((x) => x.key === sk)?.evidence ?? []).length > 0 }).toEqual({ where, sk, hasEvidence: true });
        }
      }
      // every PRE measurement used in an improvement criterion has a POST twin on the same parameter
      for (const c of p.acceptanceCriteria.filter((x) => x.kind === 'IMPROVEMENT')) {
        const pre = steps.find((s) => s.measurement?.measurementKey === c.preMeasurementKey)!.measurement!;
        const post = steps.find((s) => s.measurement?.measurementKey === c.postMeasurementKey)!.measurement!;
        expect(pre.phase).toBe('PRE');
        expect(post.phase).toBe('POST');
        expect(pre.parameterKey).toBe(post.parameterKey);
      }
      // safety: isolation-requiring procedures must have a SAFETY_GATE before any INSPECTION/EXECUTION step
      if (p.safety.isolationRequired) {
        const firstWork = p.sections.findIndex((s) => s.phase === 'INSPECTION' || s.phase === 'EXECUTION');
        const gates = p.sections.slice(0, firstWork).flatMap((s) => s.steps).filter((s) => s.stepType === 'SAFETY_GATE' && /lock|isolat/i.test(s.instruction));
        expect({ proc: p.procedureKey, isolationGateBeforeWork: gates.length > 0 }).toEqual({ proc: p.procedureKey, isolationGateBeforeWork: true });
      }
    }
  });

  it('requirements: procedures, rules and interval settings resolve', () => {
    for (const { doc: r } of requirements) {
      const t = templateFor(r.equipmentTypes);
      const settings = new Set((t.settings ?? []).map((s) => s.key));
      expect(procedureKeys).toContain(r.procedureKey);
      for (const tr of r.triggers) {
        if (tr.ruleKey) expect(ruleKeys).toContain(tr.ruleKey);
        // A trigger's kind matches the rule type behind it.
        const rt = rules.find((x) => x.doc.ruleKey === tr.ruleKey)?.doc.ruleType;
        if (rt && ['TIME_BASED', 'RUNTIME_BASED', 'CYCLE_BASED', 'EVENT_BASED'].includes(rt)) expect({ rule: tr.ruleKey, kind: tr.kind }).toEqual({ rule: tr.ruleKey, kind: rt });
        if (tr.intervalSetting) expect(settings).toContain(tr.intervalSetting);
      }
      if (r.maintenanceCategory) expect(t.maintenanceCategories).toContain(r.maintenanceCategory);
    }
  });
});
