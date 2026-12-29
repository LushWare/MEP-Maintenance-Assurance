import {
  type AnswerCondition,
  canonicalJson,
  validate,
  type AcceptanceCriterion,
  type ConfigurationCondition,
  type EquipmentTemplate,
  type MaintenanceProcedure,
  type ProcedureStep,
} from '@tscrm/assurance-contracts';

// ---------------------------------------------------------------- checks

export type IssueLevel = 'ERROR' | 'WARNING';
export interface ProcedureIssue { level: IssueLevel; path: string; message: string }

/** What a procedure may refer to: the equipment templates it applies to and the tenant's catalogue. */
export interface ProcedureCheckContext {
  templates: EquipmentTemplate[];
  requirementKeys: string[];
  ruleKeys: string[];
}

/**
 * Everything that must hold before a procedure version can be submitted: the JSON schema, and
 * that every key it uses exists (parameters with matching units, settings, OEM fields,
 * configuration options and values, requirements, rules, steps, measurements, tools). The same
 * checks run over the platform content in the contracts tests.
 *
 * Errors block submission. Warnings are for the reviewer, for example a numeric value written
 * into an instruction (limits and tolerances belong in approved limit sets and settings).
 */
export function checkProcedure(doc: unknown, ctx: ProcedureCheckContext): ProcedureIssue[] {
  const schema = validate('maintenanceProcedure', doc);
  if (!schema.valid) return schema.errors.map((e) => ({ level: 'ERROR' as const, path: e.split(' ')[0] ?? '', message: e }));
  const p = doc as MaintenanceProcedure;
  const issues: ProcedureIssue[] = [];
  const err = (path: string, message: string) => issues.push({ level: 'ERROR', path, message });
  const warn = (path: string, message: string) => issues.push({ level: 'WARNING', path, message });

  const templates = ctx.templates.filter((t) => p.equipmentTypes.includes(t.equipmentType));
  for (const et of p.equipmentTypes) if (!templates.some((t) => t.equipmentType === et)) err('/equipmentTypes', `No equipment template for ${et}`);
  const params = new Map(templates.flatMap((t) => t.parameters.map((x) => [x.key, x] as const)));
  const settings = new Set(templates.flatMap((t) => (t.settings ?? []).map((s) => s.key)));
  const specs = new Set(templates.flatMap((t) => t.specificationFields.map((s) => s.key)));
  const componentTypes = new Set(templates.flatMap((t) => t.components.map((c) => c.componentType)));
  const options = new Map<string, Set<string>>();
  for (const t of templates) for (const o of t.configurationOptions ?? []) options.set(o.key, new Set([...(options.get(o.key) ?? []), ...o.values]));
  const requirementKeys = new Set(ctx.requirementKeys);
  const ruleKeys = new Set(ctx.ruleKeys);
  const condition = (c: ConfigurationCondition | undefined, path: string) => {
    if (!c) return;
    const vals = options.get(c.option);
    if (!vals) return err(`${path}/condition`, `Unknown configuration option ${c.option}`);
    for (const v of c.in) if (!vals.has(v)) err(`${path}/condition`, `${c.option} has no value ${v}`);
  };

  for (const c of p.componentTypes ?? []) if (!componentTypes.has(c)) err('/componentTypes', `Component type ${c} is not in the template`);
  for (const r of p.requirementKeys) if (!requirementKeys.has(r)) err('/requirementKeys', `Requirement ${r} is not in the catalogue`);
  (p.triggers ?? []).forEach((t, i) => { if (t.ruleKey && !ruleKeys.has(t.ruleKey)) err(`/triggers/${i}`, `Rule ${t.ruleKey} is not in the catalogue`); });

  const toolKeys = new Set<string>();
  p.tools.forEach((t, i) => {
    if (toolKeys.has(t.key)) err(`/tools/${i}`, `Duplicate tool key ${t.key}`);
    toolKeys.add(t.key);
    condition(t.condition, `/tools/${i}`);
  });
  (p.materials ?? []).forEach((m, i) => condition(m.condition, `/materials/${i}`));
  (p.oemValuesRequired ?? []).forEach((o, i) => {
    if (!specs.has(o.key)) err(`/oemValuesRequired/${i}`, `OEM value ${o.key} is not a specification field of the template`);
    condition(o.condition, `/oemValuesRequired/${i}`);
  });
  if (p.verification.postTelemetryWindowSetting && !settings.has(p.verification.postTelemetryWindowSetting)) {
    err('/verification', `Setting ${p.verification.postTelemetryWindowSetting} is not in the template`);
  }

  const sectionKeys = new Set<string>();
  const stepKeys = new Set<string>();
  const steps: { s: ProcedureStep; path: string }[] = [];
  const measurements = new Map<string, NonNullable<ProcedureStep['measurement']>>();
  const allStepKeys = new Set(p.sections.flatMap((x) => x.steps.map((s) => s.key)));
  /** Steps whose answers decide whether something applies, keyed by step key. */
  const conditional = new Set<string>();
  const answer = (c: AnswerCondition | undefined, path: string, earlier: Map<string, ProcedureStep>) => {
    if (!c) return;
    const at = `${path}/showWhen`;
    const ctl = earlier.get(c.stepKey);
    if (!ctl) return err(at, allStepKeys.has(c.stepKey) ? `showWhen must refer to an earlier step; ${c.stepKey} comes later` : `Step ${c.stepKey} does not exist`);
    if (ctl.stepType !== 'SELECTION' && ctl.stepType !== 'MULTI_SELECT') return err(at, `Step ${c.stepKey} is ${ctl.stepType}; showWhen needs a SELECTION or MULTI_SELECT step`);
    for (const v of c.in) if (!(ctl.options ?? []).some((o) => o.value === v)) err(at, `Step ${c.stepKey} has no option ${v}`);
  };
  const earlier = new Map<string, ProcedureStep>();
  p.sections.forEach((sec, si) => {
    const sp = `/sections/${si}`;
    if (sectionKeys.has(sec.key)) err(sp, `Duplicate section key ${sec.key}`);
    sectionKeys.add(sec.key);
    condition(sec.condition, sp);
    answer(sec.showWhen, sp, earlier);
    const sectionConditional = !!sec.showWhen;
    sec.steps.forEach((s, i) => {
      const path = `${sp}/steps/${i}`;
      steps.push({ s, path });
      if (stepKeys.has(s.key)) err(path, `Duplicate step key ${s.key}`);
      stepKeys.add(s.key);
      condition(s.condition, path);
      answer(s.showWhen, path, earlier);
      if (sectionConditional || s.showWhen) conditional.add(s.key);
      if ((s.stepType === 'SAFETY_GATE' || s.stepType === 'SIGNOFF') && (s.showWhen || sec.showWhen)) {
        warn(path, `This ${s.stepType === 'SAFETY_GATE' ? 'safety gate' : 'sign-off'} depends on an answer, so it is skipped for other answers; check that this is intended`);
      }
      fieldChecks(s, path);
      earlier.set(s.key, s);
      if (s.measurement) {
        const m = s.measurement;
        if (s.stepType !== 'MEASUREMENT') warn(path, 'A measurement is defined on a step that is not a MEASUREMENT step');
        if (measurements.has(m.measurementKey)) err(path, `Duplicate measurement key ${m.measurementKey}`);
        measurements.set(m.measurementKey, m);
        if (m.parameterKey) {
          const param = params.get(m.parameterKey);
          if (!param) err(path, `Parameter ${m.parameterKey} is not in the template`);
          else if (param.unit !== m.unit) err(path, `Unit ${m.unit} differs from the parameter's unit ${param.unit}`);
        }
        if (m.instrumentToolKey && !toolKeys.has(m.instrumentToolKey)) err(path, `Instrument ${m.instrumentToolKey} is not in the tools list`);
        if (m.methods.includes('TELEMETRY_WINDOW') && !m.parameterKey) err(path, 'A telemetry-window measurement needs a parameter');
      }
      for (const k of s.oemValueKeys ?? []) if (!specs.has(k)) err(path, `OEM value ${k} is not a specification field of the template`);
      if ((s.stepType === 'SELECTION' || s.stepType === 'MULTI_SELECT') && new Set((s.options ?? []).map((o) => o.value)).size !== (s.options ?? []).length) err(path, 'Duplicate option values');
      if (NUMBER.test(`${s.title} ${s.instruction}`)) warn(path, 'Numeric value in the text: limits, tolerances and intervals belong in approved limit sets and settings, not in the procedure');
    });
  });

  function fieldChecks(s: ProcedureStep, path: string) {
    if (s.dateMode && s.stepType !== 'DATE') warn(path, 'dateMode is used only by DATE steps');
    if (s.minSelections !== undefined && s.stepType !== 'MULTI_SELECT') warn(path, 'minSelections is used only by MULTI_SELECT steps');
    if (s.scan && s.stepType !== 'SCAN') warn(path, 'scan is used only by SCAN steps');
    if (s.options && s.stepType !== 'SELECTION' && s.stepType !== 'MULTI_SELECT') warn(path, 'Options are used only by SELECTION and MULTI_SELECT steps');
    if (s.stepType === 'MULTI_SELECT') {
      const n = (s.options ?? []).length;
      if (n < 2) err(path, 'A MULTI_SELECT step needs at least two options');
      if ((s.minSelections ?? 1) > n) err(path, `minSelections ${s.minSelections} is more than the ${n} options`);
    }
  }

  const criteria = new Set<string>();
  p.acceptanceCriteria.forEach((c, i) => criterion(c, `/acceptanceCriteria/${i}`));
  function criterion(c: AcceptanceCriterion, path: string) {
    if (criteria.has(c.criterionKey)) err(path, `Duplicate criterion key ${c.criterionKey}`);
    criteria.add(c.criterionKey);
    for (const mk of [c.measurementKey, c.preMeasurementKey, c.postMeasurementKey, c.operatingPointCheck?.measurementKey, c.operatingPointCheck?.referenceMeasurementKey]) {
      if (mk && !measurements.has(mk)) err(path, `Measurement ${mk} is not defined by any step`);
    }
    for (const sk of c.stepKeys ?? []) if (!stepKeys.has(sk)) err(path, `Step ${sk} does not exist`);
    for (const s of [c.improvement?.minChangeSetting, c.baseline?.toleranceSetting, c.operatingPointCheck?.toleranceSetting, c.operatingPointCheck?.referenceSetting]) {
      if (s && !settings.has(s)) err(path, `Setting ${s} is not in the template`);
    }
    for (const pk of [c.limit?.parameterKey, c.baseline?.parameterKey, c.telemetry?.parameterKey]) {
      if (!pk) continue;
      const param = params.get(pk);
      if (!param) err(path, `Parameter ${pk} is not in the template`);
      else if (param.limitsPolicy !== 'REQUIRES_APPROVAL') err(path, `Parameter ${pk} has no approved limits (limits policy ${param.limitsPolicy})`);
    }
    if (c.appliesWhen?.stepKey) {
      const s = steps.find((x) => x.s.key === c.appliesWhen!.stepKey)?.s;
      if (!s) err(path, `Step ${c.appliesWhen.stepKey} does not exist`);
      else if (s.stepType !== 'SELECTION' && s.stepType !== 'MULTI_SELECT') err(path, `Step ${s.key} is ${s.stepType}; appliesWhen needs a SELECTION or MULTI_SELECT step`);
      else for (const v of c.appliesWhen.in ?? []) if (!(s.options ?? []).some((o) => o.value === v)) err(path, `Step ${s.key} has no option ${v}`);
    }
    if (c.significance === 'PRIMARY' && !c.appliesWhen) {
      const dependent = [c.measurementKey, c.preMeasurementKey, c.postMeasurementKey].filter((mk) => mk && steps.some((x) => x.s.measurement?.measurementKey === mk && conditional.has(x.s.key)));
      if (dependent.length) warn(path, `Measurement ${dependent.join(', ')} is taken only for some answers; for the others this PRIMARY criterion does not apply and the outcome may be INCONCLUSIVE`);
    }
    for (const rk of c.appliesWhen?.triggerRuleKeys ?? []) if (!ruleKeys.has(rk)) err(path, `Rule ${rk} is not in the catalogue`);
    condition(c.condition, path);
    if (c.kind === 'EVIDENCE_PRESENT') {
      if (!c.stepKeys?.length) err(path, 'EVIDENCE_PRESENT needs the steps whose evidence is checked');
      for (const sk of c.stepKeys ?? []) {
        const s = steps.find((x) => x.s.key === sk)?.s;
        if (s && !(s.evidence ?? []).length) err(path, `Step ${sk} asks for no evidence`);
      }
    }
    if (c.kind === 'STEPS_COMPLETED' && !c.stepKeys?.length) err(path, 'STEPS_COMPLETED needs the steps that must be completed');
    if (c.kind === 'WITHIN_LIMIT' && (!c.measurementKey || !c.limit)) err(path, 'WITHIN_LIMIT needs a measurement and a limit');
    if (c.kind === 'IMPROVEMENT') {
      if (!c.preMeasurementKey || !c.postMeasurementKey || !c.improvement) err(path, 'IMPROVEMENT needs a pre and a post measurement and a direction');
      else {
        const pre = measurements.get(c.preMeasurementKey);
        const post = measurements.get(c.postMeasurementKey);
        if (pre && pre.phase !== 'PRE') err(path, `${c.preMeasurementKey} is not a PRE measurement`);
        if (post && post.phase !== 'POST') err(path, `${c.postMeasurementKey} is not a POST measurement`);
        if (pre && post && pre.parameterKey !== post.parameterKey) err(path, 'The pre and post measurements are of different parameters');
      }
    }
    if (c.kind === 'BASELINE_TOLERANCE' && !c.baseline) err(path, 'BASELINE_TOLERANCE needs a baseline');
    if (c.kind === 'TELEMETRY_STABLE' && !c.telemetry) err(path, 'TELEMETRY_STABLE needs a telemetry parameter');
  }
  if (!p.acceptanceCriteria.some((c) => c.significance === 'PRIMARY')) err('/acceptanceCriteria', 'At least one PRIMARY acceptance criterion is required');

  // Safety: work on isolated equipment starts only after an isolation gate.
  if (p.safety.isolationRequired) {
    const firstWork = p.sections.findIndex((s) => s.phase === 'INSPECTION' || s.phase === 'EXECUTION');
    const before = (firstWork < 0 ? p.sections : p.sections.slice(0, firstWork)).flatMap((s) => s.steps);
    if (!before.some((s) => s.stepType === 'SAFETY_GATE' && /lock|isolat/i.test(`${s.title} ${s.instruction}`))) {
      err('/sections', 'Isolation is required: add a SAFETY_GATE step about isolation or lockout before the first inspection or execution section');
    }
  }
  if (p.safety.lockoutTagoutRequired && !p.safety.isolationRequired) err('/safety', 'Lockout/tagout requires isolation');
  const order = ['PREPARATION', 'PRE_MEASUREMENT', 'INSPECTION', 'EXECUTION', 'POST_MEASUREMENT', 'CLOSE_OUT'];
  for (let i = 1; i < p.sections.length; i++) {
    if (order.indexOf(p.sections[i]!.phase) < order.indexOf(p.sections[i - 1]!.phase)) warn(`/sections/${i}`, `Phase ${p.sections[i]!.phase} comes after ${p.sections[i - 1]!.phase}`);
  }
  if (!p.references.length) warn('/references', 'No source is cited: at least one approved source is needed for approval');
  return issues;
}

/** A number in prose, other than step numbering such as "step 2" or a phase count ("3-phase"). */
const NUMBER = /(?<![A-Za-z_.-])\d+(?:[.,]\d+)?\s*(?:%|°|mm|cm|m\b|bar|kPa|Pa|psi|V\b|A\b|Hz|rpm|kW|W\b|h\b|hours?|min|minutes?|s\b|seconds?|days?|months?|years?|mm\/s|°C|K\b)/i;

// ---------------------------------------------------------------- comparison

export interface FieldChange { path: string; before: unknown; after: unknown }
export interface ItemDiff<T> { key: string; title: string; change: 'ADDED' | 'REMOVED' | 'CHANGED' | 'MOVED'; fields?: FieldChange[]; before?: T; after?: T }
export interface ProcedureDiff {
  identical: boolean;
  fields: FieldChange[];
  sections: ItemDiff<unknown>[];
  steps: (ItemDiff<ProcedureStep> & { section?: string })[];
  criteria: ItemDiff<AcceptanceCriterion>[];
}

const same = (a: unknown, b: unknown) => canonicalJson(a ?? null) === canonicalJson(b ?? null);

function fieldChanges(a: object, b: object, ignore: string[] = [], prefix = ''): FieldChange[] {
  const keys = [...new Set([...Object.keys(a), ...Object.keys(b)])].filter((k) => !ignore.includes(k)).sort();
  return keys
    .filter((k) => !same((a as Record<string, unknown>)[k], (b as Record<string, unknown>)[k]))
    .map((k) => ({ path: `${prefix}${k}`, before: (a as Record<string, unknown>)[k] ?? null, after: (b as Record<string, unknown>)[k] ?? null }));
}

function diffKeyed<T>(before: T[], after: T[], key: (x: T) => string, title: (x: T) => string, ignore: string[] = []): ItemDiff<T>[] {
  const out: ItemDiff<T>[] = [];
  const a = new Map(before.map((x, i) => [key(x), { x, i }]));
  const b = new Map(after.map((x, i) => [key(x), { x, i }]));
  const keptA = before.map(key).filter((k) => b.has(k));
  const keptB = after.map(key).filter((k) => a.has(k));
  for (const [k, { x }] of a) if (!b.has(k)) out.push({ key: k, title: title(x), change: 'REMOVED', before: x });
  for (const [k, { x }] of b) {
    const prev = a.get(k);
    if (!prev) { out.push({ key: k, title: title(x), change: 'ADDED', after: x }); continue; }
    const fields = fieldChanges(prev.x as object, x as object, ignore);
    if (fields.length) out.push({ key: k, title: title(x), change: 'CHANGED', fields, before: prev.x, after: x });
    else if (keptA.indexOf(k) !== keptB.indexOf(k)) out.push({ key: k, title: title(x), change: 'MOVED', before: prev.x, after: x });
  }
  return out;
}

/** What changed between two procedure versions, by key: fields, sections, steps and acceptance criteria. */
export function compareProcedures(before: MaintenanceProcedure, after: MaintenanceProcedure): ProcedureDiff {
  const ignore = ['version', 'status', 'approval', 'sections', 'acceptanceCriteria'];
  const fields = fieldChanges(before, after, ignore);
  const sections = diffKeyed(before.sections, after.sections, (s) => s.key, (s) => s.title, ['steps']);
  const stepsOf = (p: MaintenanceProcedure) => p.sections.flatMap((s) => s.steps.map((st) => ({ ...st, __section: s.key })));
  const steps = diffKeyed(stepsOf(before), stepsOf(after), (s) => s.key, (s) => s.title).map((d) => {
    const strip = (s?: ProcedureStep & { __section: string }) => (s ? (({ __section: _s, ...rest }) => rest)(s) : undefined);
    const fieldsOut = d.fields?.map((f) => (f.path === '__section' ? { ...f, path: 'section' } : f));
    return { ...d, fields: fieldsOut, section: (d.after ?? d.before)?.__section, before: strip(d.before), after: strip(d.after) } as ItemDiff<ProcedureStep> & { section?: string };
  });
  const criteria = diffKeyed(before.acceptanceCriteria, after.acceptanceCriteria, (c) => c.criterionKey, (c) => c.label);
  return { identical: !fields.length && !sections.length && !steps.length && !criteria.length, fields, sections, steps, criteria };
}

// ---------------------------------------------------------------- versions and skeleton

const SEMVER = /^(\d+)\.(\d+)\.(\d+)$/;
const parse = (v: string) => (SEMVER.exec(v) ?? [v, '0', '0', '0']).slice(1).map(Number) as [number, number, number];
export const compareVersions = (a: string, b: string): number => {
  const [x, y] = [parse(a), parse(b)];
  return x[0] - y[0] || x[1] - y[1] || x[2] - y[2];
};

/** Next version number of a procedure: the highest existing version with the minor part raised. */
export function nextProcedureVersion(existing: string[]): string {
  if (!existing.length) return '0.1.0';
  const [major, minor] = parse([...existing].sort(compareVersions).at(-1)!);
  return `${major}.${minor + 1}.0`;
}

export interface ProcedureSkeletonInput { procedureKey: string; version: string; title: string; objective: string; equipmentType: string; requirementKeys: string[] }

/**
 * A minimal procedure that passes the schema: an isolation gate before work, one inspection
 * step and a sign-off, with a steps-completed criterion. The engineer builds on it; nothing in
 * it is engineering content, and it is marked illustrative until the engineer says otherwise.
 */
export function procedureSkeleton(i: ProcedureSkeletonInput): MaintenanceProcedure {
  return {
    schema: 'hvactor.assurance.maintenance-procedure/v1',
    procedureKey: i.procedureKey,
    version: i.version,
    status: 'DRAFT',
    title: i.title,
    objective: i.objective,
    illustrative: true,
    equipmentTypes: [i.equipmentType],
    requirementKeys: i.requirementKeys,
    competency: ['To be defined by the engineer'],
    tools: [],
    safety: { isolationRequired: true, lockoutTagoutRequired: true, permitsRequired: [], hazards: ['To be defined'], precautions: ['To be defined'], ppe: ['To be defined'], siteRulesApply: true },
    sections: [
      { key: 'preparation', title: 'Preparation', phase: 'PREPARATION', steps: [
        { key: 'isolate', title: 'Isolate and lock out', instruction: 'Isolate the equipment and apply lockout/tagout under the site procedure before any work.', stepType: 'SAFETY_GATE', required: true, safetyCritical: true },
      ] },
      { key: 'inspection', title: 'Inspection', phase: 'INSPECTION', steps: [
        { key: 'inspect', title: 'Inspect', instruction: 'Describe what to inspect.', stepType: 'CHECK', required: true, onDefect: 'RAISE_FINDING' },
      ] },
      { key: 'close_out', title: 'Close-out', phase: 'CLOSE_OUT', steps: [
        { key: 'signoff', title: 'Technician sign-off', instruction: 'Confirm the work is complete and the equipment is returned to service.', stepType: 'SIGNOFF', required: true, evidence: [{ kind: 'SIGNATURE', minCount: 1, label: 'Technician signature' }] },
      ] },
    ],
    acceptanceCriteria: [
      { criterionKey: 'steps_completed', label: 'All required steps completed', significance: 'PRIMARY', kind: 'STEPS_COMPLETED', stepKeys: ['isolate', 'inspect', 'signoff'] },
    ],
    verification: { supervisorReviewRequired: true, engineeringReview: 'ON_FAILURE_OR_INCONCLUSIVE' },
    references: [],
    approval: null,
  };
}
