import type { AcceptanceCriteriaSetDocument, AcceptanceCriterion, MaintenanceProcedure, MeasurementSelector, SetCriterion } from '@tscrm/assurance-contracts';
import { configurationMatches } from './engineering-context';

/**
 * Acceptance criteria sets (Phase 5, brief §9). A set adds tenant-governed criteria to those of
 * the procedure version. It is written in the same criterion contract and resolves its values
 * from the same approved limit sets and settings, so it cannot introduce an unapproved number.
 * Each record pins the set versions that applied when it was issued (`pinnedCriteriaVersions`).
 */

export interface CriteriaSetVersion {
  id: string;
  setKey: string;
  version: number;
  status: string;
  effectiveFrom: string | null;
  effectiveTo: string | null;
  document: AcceptanceCriteriaSetDocument;
}

/** Semantic checks the JSON Schema cannot express. An empty list means the document is acceptable. */
export function checkCriteriaSet(doc: AcceptanceCriteriaSetDocument): string[] {
  const errors: string[] = [];
  const seen = new Set<string>();
  for (const c of doc.criteria) {
    const at = `criteria.${c.criterionKey}`;
    if (seen.has(c.criterionKey)) errors.push(`${at}: duplicate criterion key`);
    seen.add(c.criterionKey);
    if (c.kind === 'IMPROVEMENT') {
      if (c.preMeasurement && c.postMeasurement && c.preMeasurement.parameterKey !== c.postMeasurement.parameterKey) errors.push(`${at}: pre and post must measure the same parameter`);
      if (c.preMeasurement && c.preMeasurement.phase !== 'PRE') errors.push(`${at}: preMeasurement must be a PRE measurement`);
      if (c.postMeasurement && !['POST', 'FOLLOW_UP'].includes(c.postMeasurement.phase)) errors.push(`${at}: postMeasurement must be a POST or FOLLOW_UP measurement`);
    }
    if (c.kind === 'WITHIN_RANGE' && c.range && c.range.lowLevel === c.range.highLevel) errors.push(`${at}: the range needs two different limit levels`);
    for (const [name, sel, param] of [['limit', c.measurement, c.limit?.parameterKey], ['range', c.measurement, c.range?.parameterKey], ['baseline', c.measurement, c.baseline?.parameterKey]] as const) {
      if (sel && param && sel.parameterKey !== param) errors.push(`${at}: the ${name} is for ${param} but the measurement is ${sel.parameterKey}`);
    }
    if (c.measurement && c.measurement.phase === 'PRE' && ['WITHIN_LIMIT', 'WITHIN_RANGE', 'TARGET_TOLERANCE', 'BASELINE_TOLERANCE'].includes(c.kind)) {
      errors.push(`${at}: an acceptance criterion judges the condition after maintenance; use a POST or FOLLOW_UP measurement`);
    }
    if (c.evidenceRequired && !c.stepKeys?.length && !c.measurement) errors.push(`${at}: evidenceRequired needs stepKeys or a measurement whose step carries the evidence`);
  }
  return errors;
}

export interface CriteriaTarget {
  equipmentType: string;
  procedureKey: string;
  requirementKey?: string | null;
  triggerRuleKey?: string | null;
  componentType?: string | null;
}

/** Whether a set applies to a record (every list given must match). */
export function criteriaSetApplies(doc: AcceptanceCriteriaSetDocument, t: CriteriaTarget): { applies: boolean; reason: string } {
  const a = doc.applicability;
  if (!a.equipmentTypes.includes(t.equipmentType)) return { applies: false, reason: `for ${a.equipmentTypes.join('/')}, not ${t.equipmentType}` };
  if (a.procedureKeys && !a.procedureKeys.includes(t.procedureKey)) return { applies: false, reason: `for procedures ${a.procedureKeys.join('/')}` };
  if (a.requirementKeys && !(t.requirementKey && a.requirementKeys.includes(t.requirementKey))) return { applies: false, reason: `for requirements ${a.requirementKeys.join('/')}` };
  if (a.triggerRuleKeys && !(t.triggerRuleKey && a.triggerRuleKeys.includes(t.triggerRuleKey))) return { applies: false, reason: `only when triggered by ${a.triggerRuleKeys.join('/')}` };
  if (a.componentTypes && !(t.componentType && a.componentTypes.includes(t.componentType))) return { applies: false, reason: `for components ${a.componentTypes.join('/')}` };
  return { applies: true, reason: 'applies' };
}

export function versionEffective(v: Pick<CriteriaSetVersion, 'effectiveFrom' | 'effectiveTo'>, at: string): boolean {
  const t = Date.parse(at);
  if (v.effectiveFrom && Date.parse(v.effectiveFrom) > t) return false;
  if (v.effectiveTo && Date.parse(v.effectiveTo) <= t) return false;
  return true;
}

/**
 * The criteria set versions to pin on a record issued at `at`: per set, the newest APPROVED
 * version effective then, if the set applies. Drafts, superseded and future versions are never pinned.
 */
export function selectCriteriaVersions(versions: CriteriaSetVersion[], t: CriteriaTarget, at: string): { pinned: CriteriaSetVersion[]; skipped: { setKey: string; reason: string }[] } {
  const bySet = new Map<string, CriteriaSetVersion[]>();
  for (const v of versions) bySet.set(v.setKey, [...(bySet.get(v.setKey) ?? []), v]);
  const pinned: CriteriaSetVersion[] = [];
  const skipped: { setKey: string; reason: string }[] = [];
  for (const [setKey, list] of bySet) {
    const v = list.filter((x) => x.status === 'APPROVED' && versionEffective(x, at)).sort((a, b) => b.version - a.version)[0];
    if (!v) { skipped.push({ setKey, reason: 'no approved version effective at issue' }); continue; }
    const app = criteriaSetApplies(v.document, t);
    if (app.applies) pinned.push(v); else skipped.push({ setKey, reason: app.reason });
  }
  return { pinned, skipped };
}

export interface ResolvedSetCriteria {
  criteria: AcceptanceCriterion[];
  /** Origin of each criterion key. */
  meta: Record<string, { source: 'CRITERIA_SET'; setKey: string; version: number; versionId: string; mandatory: boolean }>;
  /** Criteria that cannot be put to the engine, with the result they get instead. */
  unresolved: { criterionKey: string; label: string; mandatory: boolean; result: 'NOT_APPLICABLE' | 'NOT_EVALUABLE'; reason: string; setKey: string; version: number; versionId: string }[];
}

/** Key of a set criterion in the merged criteria list: `<SET_KEY>/<criterionKey>`. */
export const setCriterionKey = (setKey: string, criterionKey: string): string => `${setKey}/${criterionKey}`;

/** Measurement key of a follow-up observation of a step's measurement. */
export const followUpKey = (measurementKey: string): string => `followup.${measurementKey}`;

/**
 * Turns set criteria into engine criteria for one procedure: parameter-and-stage selectors become
 * the measurement keys of the steps that measure them. A selector no step (or more than one step)
 * matches is reported, never guessed.
 */
export function resolveSetCriteria(v: CriteriaSetVersion, proc: MaintenanceProcedure, configuration: Record<string, string>, componentType?: string | null): ResolvedSetCriteria {
  const steps = proc.sections.filter((s) => configurationMatches(configuration, s.condition)).flatMap((s) => s.steps.filter((st) => configurationMatches(configuration, st.condition)));
  const out: ResolvedSetCriteria = { criteria: [], meta: {}, unresolved: [] };
  const base = { setKey: v.setKey, version: v.version, versionId: v.id };

  const keyFor = (sel: MeasurementSelector): { ok: true; key: string; stepKey: string } | { ok: false; reason: string } => {
    const phase = sel.phase === 'FOLLOW_UP' ? 'POST' : sel.phase;
    const m = steps.filter((s) => s.measurement?.parameterKey === sel.parameterKey && s.measurement.phase === phase);
    if (m.length === 0) return { ok: false, reason: `no step of ${proc.procedureKey} v${proc.version} measures ${sel.parameterKey} in phase ${phase}` };
    if (m.length > 1) return { ok: false, reason: `several steps measure ${sel.parameterKey} in phase ${phase} (${m.map((s) => s.key).join(', ')}); the selector is ambiguous` };
    const key = m[0]!.measurement!.measurementKey;
    return { ok: true, key: sel.phase === 'FOLLOW_UP' ? followUpKey(key) : key, stepKey: m[0]!.key };
  };

  for (const c of v.document.criteria) {
    const key = setCriterionKey(v.setKey, c.criterionKey);
    const fail = (result: 'NOT_APPLICABLE' | 'NOT_EVALUABLE', reason: string) => out.unresolved.push({ criterionKey: key, label: c.label, mandatory: c.mandatory, result, reason, ...base });
    if (c.componentTypes && !(componentType && c.componentTypes.includes(componentType))) { fail('NOT_APPLICABLE', `applies to components ${c.componentTypes.join('/')}, the work is on ${componentType ?? 'no named component'}`); continue; }
    const crit: AcceptanceCriterion = {
      criterionKey: key, label: c.label, significance: c.mandatory ? 'PRIMARY' : 'SECONDARY', kind: c.kind,
      ...(c.limit ? { limit: c.limit } : {}), ...(c.range ? { range: c.range } : {}), ...(c.target ? { target: c.target } : {}),
      ...(c.improvement ? { improvement: c.improvement } : {}), ...(c.baseline ? { baseline: c.baseline } : {}),
      ...(c.telemetry ? { telemetry: c.telemetry } : {}), ...(c.trend ? { trend: c.trend } : {}),
      ...(c.requiredOperatingState ? { requiredOperatingState: c.requiredOperatingState } : {}),
      ...(c.stepKeys ? { stepKeys: c.stepKeys } : {}), ...(c.explanation ? { explanation: c.explanation } : {}),
    };
    const evidenceSteps: string[] = [...(c.stepKeys ?? [])];
    let ok = true;
    for (const [field, sel] of [['measurementKey', c.measurement], ['preMeasurementKey', c.preMeasurement], ['postMeasurementKey', c.postMeasurement]] as const) {
      if (!sel) continue;
      const r = keyFor(sel);
      if (!r.ok) { fail('NOT_EVALUABLE', r.reason); ok = false; break; }
      (crit as unknown as Record<string, string>)[field] = r.key;
      if (field !== 'preMeasurementKey') evidenceSteps.push(r.stepKey);
    }
    if (!ok) continue;
    out.criteria.push(crit);
    out.meta[key] = { source: 'CRITERIA_SET', ...base, mandatory: c.mandatory };
    if (c.evidenceRequired && c.kind !== 'EVIDENCE_PRESENT') {
      const ek = `${key}.evidence`;
      out.criteria.push({ criterionKey: ek, label: `${c.label}: required evidence`, significance: 'PRIMARY', kind: 'EVIDENCE_PRESENT', stepKeys: [...new Set(evidenceSteps)] });
      out.meta[ek] = { source: 'CRITERIA_SET', ...base, mandatory: true };
    }
  }
  return out;
}

/** Selector form of a set criterion, for display (which parameter and stage it judges). */
export const criterionParameter = (c: SetCriterion): string | null => c.measurement?.parameterKey ?? c.postMeasurement?.parameterKey ?? c.trend?.parameterKey ?? c.telemetry?.parameterKey ?? null;
