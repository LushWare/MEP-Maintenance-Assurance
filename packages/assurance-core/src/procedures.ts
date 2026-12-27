import type { LimitLevel, MaintenanceProcedure, ProcedureStep } from '@tscrm/assurance-contracts';
import { configurationMatches, EngineeringContext, resolveLimit, resolveSetting } from './engineering-context';

export interface ReadinessGap {
  kind: 'PROCEDURE_NOT_APPROVED' | 'OEM_VALUE' | 'LIMIT' | 'SETTING';
  key: string;
  blocking: boolean;
  detail: string;
}

export interface ReadinessResult {
  issuable: boolean;
  gaps: ReadinessGap[];
}

/**
 * Can this procedure version be issued for this asset? It cannot while any engineering
 * value it depends on is missing or unapproved: that is how "unconfigured limits require
 * engineering approval" is enforced at the point of work, not only in the rule engine.
 */
export function checkProcedureReadiness(proc: MaintenanceProcedure, ctx: EngineeringContext, at: string, opts: { allowUnapprovedProcedure?: boolean } = {}): ReadinessResult {
  const cfg = ctx.configuration;
  const gaps: ReadinessGap[] = [];
  if (proc.status !== 'APPROVED') {
    gaps.push({ kind: 'PROCEDURE_NOT_APPROVED', key: proc.procedureKey, blocking: !opts.allowUnapprovedProcedure, detail: `Procedure ${proc.procedureKey} v${proc.version} is ${proc.status}` });
  }
  const specs = new Map((ctx.specifications ?? []).map((s) => [s.key, s]));
  for (const o of proc.oemValuesRequired ?? []) {
    if (!configurationMatches(cfg, o.condition)) continue;
    const s = specs.get(o.key);
    const blocking = o.blocking !== false;
    if (!s || s.value === null || s.value === '') gaps.push({ kind: 'OEM_VALUE', key: o.key, blocking, detail: `${o.label} not recorded for this asset` });
    else if (!s.verified) gaps.push({ kind: 'OEM_VALUE', key: o.key, blocking, detail: `${o.label} recorded but not verified against a source document` });
  }
  const limitRefs = new Map<string, LimitLevel>();
  const settingRefs = new Set<string>();
  for (const c of proc.acceptanceCriteria) {
    if (!configurationMatches(cfg, c.condition)) continue;
    if (c.limit) limitRefs.set(`${c.limit.parameterKey}|${c.limit.level}`, c.limit.level);
    if (c.baseline) { limitRefs.set(`${c.baseline.parameterKey}|design`, 'design'); settingRefs.add(c.baseline.toleranceSetting); }
    if (c.telemetry?.limitLevelHigh) limitRefs.set(`${c.telemetry.parameterKey}|${c.telemetry.limitLevelHigh}`, c.telemetry.limitLevelHigh);
    if (c.telemetry?.limitLevelLow) limitRefs.set(`${c.telemetry.parameterKey}|${c.telemetry.limitLevelLow}`, c.telemetry.limitLevelLow);
    if (c.improvement?.minChangeSetting) settingRefs.add(c.improvement.minChangeSetting);
    if (c.operatingPointCheck) { settingRefs.add(c.operatingPointCheck.toleranceSetting); if (c.operatingPointCheck.referenceSetting) settingRefs.add(c.operatingPointCheck.referenceSetting); }
  }
  if (proc.verification.postTelemetryWindowSetting) settingRefs.add(proc.verification.postTelemetryWindowSetting);
  for (const [k, level] of limitRefs) {
    const pk = k.split('|')[0]!;
    const r = resolveLimit(ctx, pk, level, at);
    if (!r.ok) gaps.push({ kind: 'LIMIT', key: `${pk}.${level}`, blocking: true, detail: r.detail });
  }
  for (const key of settingRefs) {
    const r = resolveSetting(ctx, key);
    if (!r.ok) gaps.push({ kind: 'SETTING', key, blocking: true, detail: r.detail });
  }
  return { issuable: !gaps.some((g) => g.blocking), gaps };
}

export interface RenderedSection { key: string; title: string; phase: string; steps: ProcedureStep[] }

/** The digital inspection form for one asset: the procedure with configuration conditions applied. */
export function renderInspectionForm(proc: MaintenanceProcedure, configuration: Record<string, string>): RenderedSection[] {
  return proc.sections
    .filter((s) => configurationMatches(configuration, s.condition))
    .map((s) => ({ key: s.key, title: s.title, phase: s.phase, steps: s.steps.filter((st) => configurationMatches(configuration, st.condition)) }))
    .filter((s) => s.steps.length > 0);
}

/** Shape of jobs.job_template_tasks / work_order_task_completions in the HVACtor FSM. */
export interface FsmChecklistTask {
  taskName: string;
  description: string;
  taskOrder: number;
  isRequired: boolean;
  photoRequired: boolean;
  safetyNote: string | null;
  /** Stable back-reference so FSM completions can be mapped to procedure steps. */
  assuranceStepKey: string;
}

/**
 * Fallback representation of a procedure in the existing FSM checklist, used until the
 * technician app renders full digital inspections. Measurements become tasks whose notes
 * carry the value; the assurance service parses them back (see 10-fsm-integration-api-specification.md).
 */
export function toFsmChecklist(proc: MaintenanceProcedure, configuration: Record<string, string>): FsmChecklistTask[] {
  const tasks: FsmChecklistTask[] = [];
  let order = 1;
  for (const section of renderInspectionForm(proc, configuration)) {
    for (const s of section.steps) {
      const unit = s.measurement ? ` [${s.measurement.unit}]` : '';
      tasks.push({
        taskName: `${s.title}${unit}`.slice(0, 200),
        description: s.measurement
          ? `${s.instruction}\nRecord the value in the task notes as: ${s.measurement.measurementKey}=<number> ${s.measurement.unit}`
          : s.options
            ? `${s.instruction}\nRecord one of: ${s.options.map((o) => o.value).join(' | ')}`
            : s.instruction,
        taskOrder: order++,
        isRequired: s.required,
        photoRequired: (s.evidence ?? []).some((e) => e.kind === 'PHOTO'),
        safetyNote: s.stepType === 'SAFETY_GATE' || s.safetyCritical ? s.instruction : null,
        assuranceStepKey: s.key,
      });
    }
  }
  return tasks;
}

/** Parse a measurement recorded in FSM task notes ("pre.ff_dp=212 Pa"). Returns null unless exactly one well-formed value is present. */
export function parseChecklistMeasurement(notes: string | null | undefined, measurementKey: string, expectedUnit: string): { value: number; unit: string } | null {
  if (!notes) return null;
  const esc = measurementKey.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const matches = [...notes.matchAll(new RegExp(`(?:^|\\s)${esc}\\s*=\\s*(-?\\d+(?:\\.\\d+)?)\\s*(\\S+)?`, 'g'))];
  if (matches.length !== 1) return null;
  const value = Number(matches[0]![1]);
  const unit = matches[0]![2] ?? expectedUnit;
  if (!Number.isFinite(value) || unit !== expectedUnit) return null;
  return { value, unit };
}
