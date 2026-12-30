import {
  AcceptanceCriterion,
  DefectLevel,
  MaintenanceProcedure,
  OutcomeStatus,
  PROCEDURAL_CRITERION_KINDS,
  VerificationStatus,
} from '@tscrm/assurance-contracts';
import { configurationMatches, EngineeringContext, resolveLimit, resolveSetting } from './engineering-context';
import { answerIn, formActivity, type Activity } from './form-logic';
import type { Sample } from './telemetry';
import { trendSlope } from './outcome-comparison';

/**
 * Evaluates a completed (or partially completed) procedure execution against the
 * procedure version's acceptance criteria.
 *
 * Two separate results come out, and they are never merged:
 *   procedural  -> drives Procedure Verification Status (was the procedure done and evidenced?)
 *   outcome     -> drives Maintenance Outcome Status   (did the equipment reach the intended condition?)
 */

export type CriterionResult = 'PASS' | 'FAIL' | 'NOT_EVALUABLE' | 'PENDING' | 'NOT_APPLICABLE';

export interface MeasurementValue {
  value: number;
  unit: string;
  /** Expanded measurement uncertainty (same unit). Used so noise is not mistaken for change. */
  uncertainty?: number | null;
  method?: string;
  /** Phase 5: operating state when it was taken (criteria with requiredOperatingState check it). */
  operatingState?: string | null;
}

export interface StepResponse {
  completed: boolean;
  /** Selected option (SELECTION), options (MULTI_SELECT), date, scanned code or text. */
  value?: string | number | boolean | string[] | null;
  evidence?: Partial<Record<'PHOTO' | 'DOCUMENT' | 'SIGNATURE', number>>;
}

export interface Finding {
  stepKey: string;
  defect: DefectLevel;
  resolved: boolean;
  description?: string;
}

export interface VerificationInput {
  ctx: EngineeringContext;
  at: string;
  /** Rule that triggered the cycle, if any (for appliesWhen.triggerRuleKeys). */
  triggerRuleKey?: string | null;
  responses: Record<string, StepResponse>;
  measurements: Record<string, MeasurementValue>;
  findings: Finding[];
  /** Post-maintenance telemetry observation window. */
  telemetryWindow?: { status: 'PENDING' | 'COMPLETE'; samples: Record<string, Sample[]>; minSamples?: number } | null;
  submitted: boolean;
}

export interface CriterionEvaluation {
  criterionKey: string;
  label: string;
  kind: AcceptanceCriterion['kind'];
  significance: 'PRIMARY' | 'SECONDARY';
  procedural: boolean;
  result: CriterionResult;
  preValue: number | null;
  postValue: number | null;
  limitValue: number | null;
  limitSource: { kind: 'LIMIT' | 'SETTING'; key: string; id: string; version: number } | null;
  explanation: string;
}

export interface VerificationEvaluation {
  procedureKey: string;
  procedureVersion: string;
  criteria: CriterionEvaluation[];
  procedural: { complete: boolean; missingSteps: string[]; missingEvidence: string[]; openDefects: Finding[] };
  suggestedVerificationStatus: VerificationStatus;
  outcome: OutcomeStatus;
  outcomeExplanation: string;
  caveats: string[];
  engineeringReviewRequired: boolean;
}


/** Sections and steps for this configuration (as rendered), with the answer-based activity. */
function applicableForm(proc: MaintenanceProcedure, configuration: Record<string, string>, responses: VerificationInput['responses']) {
  const sections = proc.sections
    .filter((s) => configurationMatches(configuration, s.condition))
    .map((s) => ({ ...s, steps: s.steps.filter((st) => configurationMatches(configuration, st.condition)) }));
  const all = sections.flatMap((s) => s.steps);
  const activity = formActivity(sections, responses);
  return { all, activity: activity.steps, steps: all.filter((s) => activity.steps[s.key]?.active) };
}

function fmt(n: number | null | undefined): string {
  return n === null || n === undefined ? 'n/a' : String(+n.toFixed(4));
}

function cmp(a: number, op: 'lt' | 'lte' | 'gt' | 'gte', b: number): boolean {
  return op === 'lt' ? a < b : op === 'lte' ? a <= b : op === 'gt' ? a > b : a >= b;
}

export function evaluateVerification(proc: MaintenanceProcedure, input: VerificationInput): VerificationEvaluation {
  const cfg = input.ctx.configuration;
  // Steps that apply: configuration conditions, then the answers (showWhen). Steps that do not
  // apply are not required and their evidence and measurements are not demanded.
  const form = applicableForm(proc, cfg, input.responses);
  const steps = form.steps;
  const stepByKey = new Map(steps.map((s) => [s.key, s]));
  const measurementSteps = new Map<string, { key: string; activity: Activity }[]>();
  for (const s of form.all) {
    if (!s.measurement) continue;
    const list = measurementSteps.get(s.measurement.measurementKey) ?? [];
    list.push({ key: s.key, activity: form.activity[s.key]! });
    measurementSteps.set(s.measurement.measurementKey, list);
  }
  const openDefects = input.findings.filter((f) => !f.resolved && (f.defect === 'MAJOR' || f.defect === 'CRITICAL'));

  const results: CriterionEvaluation[] = proc.acceptanceCriteria.map((c) => {
    const procedural = PROCEDURAL_CRITERION_KINDS.includes(c.kind);
    const base = { criterionKey: c.criterionKey, label: c.label, kind: c.kind, significance: c.significance, procedural, preValue: null, postValue: null, limitValue: null, limitSource: null };
    const out = (result: CriterionResult, explanation: string, extra: Partial<CriterionEvaluation> = {}): CriterionEvaluation => ({ ...base, ...extra, result, explanation });

    // ---- applicability
    if (!configurationMatches(cfg, c.condition)) return out('NOT_APPLICABLE', `Not applicable to configuration ${c.condition!.option}=${cfg[c.condition!.option] ?? '(unset)'}`);
    if (c.appliesWhen) {
      if (c.appliesWhen.stepKey) {
        const v = input.responses[c.appliesWhen.stepKey]?.value;
        if (v === undefined || v === null || (Array.isArray(v) && v.length === 0)) return out('NOT_EVALUABLE', `Depends on step ${c.appliesWhen.stepKey}, which has no response`);
        if (!answerIn(v, c.appliesWhen.in!)) return out('NOT_APPLICABLE', `Step ${c.appliesWhen.stepKey}=${Array.isArray(v) ? v.join(',') : String(v)}; applies only when ${c.appliesWhen.in!.join('/')}`);
      }
      if (c.appliesWhen.triggerRuleKeys && !(input.triggerRuleKey && c.appliesWhen.triggerRuleKeys.includes(input.triggerRuleKey))) {
        return out('NOT_APPLICABLE', `Applies only when triggered by ${c.appliesWhen.triggerRuleKeys.join('/')}`);
      }
    }

    // ---- measurements of steps that do not apply (answer-based conditions)
    if (!procedural) {
      for (const mk of [c.measurementKey, c.preMeasurementKey, c.postMeasurementKey]) {
        const providers = mk ? measurementSteps.get(mk) : undefined;
        if (!providers?.length || providers.some((x) => x.activity.active)) continue;
        const inactive = providers[0]!.activity as Extract<Activity, { active: false }>;
        if (providers.some((x) => !x.activity.active && x.activity.undetermined)) return out('NOT_EVALUABLE', `Measurement ${mk}: ${inactive.reason}`);
        return out('NOT_APPLICABLE', `Measurement ${mk} is not taken: ${inactive.reason}`);
      }
    }

    // ---- Phase 5: the operating state the measurement must have been taken in
    if (!procedural && c.requiredOperatingState?.length) {
      for (const mk of [c.measurementKey, c.preMeasurementKey, c.postMeasurementKey]) {
        const m = mk ? input.measurements[mk] : undefined;
        if (!m) continue;
        if (!m.operatingState) return out('NOT_EVALUABLE', `Measurement ${mk}: operating state not recorded; the criterion requires ${c.requiredOperatingState.join('/')}`);
        if (!c.requiredOperatingState.includes(m.operatingState as never)) return out('NOT_EVALUABLE', `Measurement ${mk} was taken while ${m.operatingState}; the criterion requires ${c.requiredOperatingState.join('/')}`);
      }
    }

    // ---- operating point comparability
    if (c.operatingPointCheck) {
      const opc = c.operatingPointCheck;
      const m = input.measurements[opc.measurementKey];
      const tol = resolveSetting(input.ctx, opc.toleranceSetting);
      let ref: number | null = null;
      let refLabel = '';
      if (opc.referenceMeasurementKey) { ref = input.measurements[opc.referenceMeasurementKey]?.value ?? null; refLabel = opc.referenceMeasurementKey; }
      else if (opc.referenceSetting) { const r = resolveSetting(input.ctx, opc.referenceSetting); ref = r.ok ? r.value : null; refLabel = opc.referenceSetting; }
      if (!m || ref === null) return out('NOT_EVALUABLE', `Operating point cannot be checked: ${!m ? opc.measurementKey : refLabel} missing or unconfigured`);
      if (!tol.ok) return out('NOT_EVALUABLE', `Operating point tolerance ${opc.toleranceSetting}: ${tol.reason}`);
      if (Math.abs(m.value - ref) > tol.value) {
        return out('NOT_EVALUABLE', `Operating points not comparable: ${opc.measurementKey}=${fmt(m.value)} vs ${refLabel}=${fmt(ref)}, tolerance ${fmt(tol.value)} ${tol.unit}`);
      }
    }

    switch (c.kind) {
      case 'STEPS_COMPLETED': {
        const relevant = (c.stepKeys ?? []).filter((k) => stepByKey.has(k));
        const missing = relevant.filter((k) => !input.responses[k]?.completed);
        return missing.length ? out('FAIL', `Required steps not completed: ${missing.join(', ')}`) : out('PASS', `All ${relevant.length} required steps completed`);
      }
      case 'EVIDENCE_PRESENT': {
        const missing: string[] = [];
        for (const k of (c.stepKeys ?? []).filter((x) => stepByKey.has(x))) {
          const step = stepByKey.get(k)!;
          // evidence of a step that was legitimately not completed (optional) is not demanded
          if (!step.required && !input.responses[k]?.completed) continue;
          for (const req of step.evidence ?? []) {
            const have = input.responses[k]?.evidence?.[req.kind] ?? 0;
            if (have < req.minCount) missing.push(`${k}: ${req.label} (${have}/${req.minCount} ${req.kind})`);
          }
        }
        return missing.length ? out('FAIL', `Missing evidence: ${missing.join('; ')}`) : out('PASS', 'All required evidence present');
      }
      case 'NO_OPEN_DEFECT':
        return openDefects.length
          ? out('FAIL', `Unresolved findings: ${openDefects.map((f) => `${f.stepKey} (${f.defect})`).join(', ')}`)
          : out('PASS', 'No unresolved MAJOR or CRITICAL findings');

      case 'WITHIN_LIMIT': {
        const m = input.measurements[c.measurementKey!];
        if (!m) return out('NOT_EVALUABLE', `Measurement ${c.measurementKey} not recorded`);
        const lim = resolveLimit(input.ctx, c.limit!.parameterKey, c.limit!.level, input.at);
        if (!lim.ok) return out('NOT_EVALUABLE', `Limit ${c.limit!.parameterKey}.${c.limit!.level}: ${lim.reason} - ${lim.detail}`, { postValue: m.value });
        const pass = cmp(m.value, c.limit!.op, lim.value);
        return out(pass ? 'PASS' : 'FAIL', `${c.measurementKey}=${fmt(m.value)} ${m.unit} ${c.limit!.op} ${c.limit!.level} ${fmt(lim.value)} ${lim.unit}: ${pass ? 'met' : 'not met'}`, {
          postValue: m.value, limitValue: lim.value, limitSource: { kind: 'LIMIT', key: `${lim.parameterKey}.${lim.level}`, id: lim.limitSetId, version: lim.version },
        });
      }

      case 'IMPROVEMENT': {
        const pre = input.measurements[c.preMeasurementKey!];
        const post = input.measurements[c.postMeasurementKey!];
        if (!pre || !post) return out('NOT_EVALUABLE', `Needs both ${c.preMeasurementKey} and ${c.postMeasurementKey}`, { preValue: pre?.value ?? null, postValue: post?.value ?? null });
        if (pre.unit !== post.unit) return out('NOT_EVALUABLE', `Unit mismatch ${pre.unit} vs ${post.unit}`);
        const u = Math.sqrt((pre.uncertainty ?? 0) ** 2 + (post.uncertainty ?? 0) ** 2);
        const delta = post.value - pre.value;
        const dir = c.improvement!.direction;
        const vals = { preValue: pre.value, postValue: post.value };
        if (dir === 'NOT_INCREASE' || dir === 'NOT_DECREASE') {
          const worse = dir === 'NOT_INCREASE' ? delta > u : -delta > u;
          return out(worse ? 'FAIL' : 'PASS', `pre ${fmt(pre.value)} -> post ${fmt(post.value)} ${post.unit} (uncertainty ${fmt(u)}): ${worse ? 'worse than before' : 'not worse'}`, vals);
        }
        const change = dir === 'DECREASE' ? -delta : delta; // positive = improvement
        if (change <= u) return out('FAIL', `pre ${fmt(pre.value)} -> post ${fmt(post.value)} ${post.unit}: no ${dir.toLowerCase()} beyond measurement uncertainty ${fmt(u)}`, vals);
        if (!c.improvement!.minChangeSetting) return out('PASS', `pre ${fmt(pre.value)} -> post ${fmt(post.value)} ${post.unit}: ${dir.toLowerCase()} of ${fmt(change)}`, vals);
        const min = resolveSetting(input.ctx, c.improvement!.minChangeSetting);
        if (!min.ok) return out('NOT_EVALUABLE', `Minimum change ${c.improvement!.minChangeSetting}: ${min.reason} - ${min.detail}`, vals);
        const mode = c.improvement!.minChangeMode ?? 'ABSOLUTE';
        if (mode === 'PERCENT' && pre.value === 0) return out('NOT_EVALUABLE', 'Percent change undefined for a zero pre-measurement', vals);
        const achieved = mode === 'PERCENT' ? (change / Math.abs(pre.value)) * 100 : change;
        const pass = achieved >= min.value;
        return out(pass ? 'PASS' : 'FAIL', `pre ${fmt(pre.value)} -> post ${fmt(post.value)} ${post.unit}: ${dir.toLowerCase()} ${fmt(achieved)}${mode === 'PERCENT' ? '%' : ` ${post.unit}`}, approved minimum ${fmt(min.value)}${mode === 'PERCENT' ? '%' : ` ${min.unit}`}`, {
          ...vals, limitValue: min.value, limitSource: { kind: 'SETTING', key: min.key, id: min.settingId, version: min.version },
        });
      }

      case 'BASELINE_TOLERANCE': {
        const m = input.measurements[c.measurementKey!];
        if (!m) return out('NOT_EVALUABLE', `Measurement ${c.measurementKey} not recorded`);
        const b = resolveLimit(input.ctx, c.baseline!.parameterKey, 'design', input.at);
        if (!b.ok) return out('NOT_EVALUABLE', `Baseline (design value) of ${c.baseline!.parameterKey}: ${b.reason} - ${b.detail}`, { postValue: m.value });
        const tol = resolveSetting(input.ctx, c.baseline!.toleranceSetting);
        if (!tol.ok) return out('NOT_EVALUABLE', `Tolerance ${c.baseline!.toleranceSetting}: ${tol.reason} - ${tol.detail}`, { postValue: m.value });
        const mode = c.baseline!.toleranceMode ?? 'ABSOLUTE';
        if (mode === 'PERCENT' && b.value === 0) return out('NOT_EVALUABLE', 'Percent tolerance undefined for a zero baseline');
        const dev = mode === 'PERCENT' ? (Math.abs(m.value - b.value) / Math.abs(b.value)) * 100 : Math.abs(m.value - b.value);
        const pass = dev <= tol.value;
        return out(pass ? 'PASS' : 'FAIL', `${c.measurementKey}=${fmt(m.value)} vs approved baseline ${fmt(b.value)} ${b.unit}: deviation ${fmt(dev)}${mode === 'PERCENT' ? '%' : ` ${b.unit}`}, tolerance ${fmt(tol.value)}${mode === 'PERCENT' ? '%' : ''}`, {
          postValue: m.value, limitValue: b.value, limitSource: { kind: 'LIMIT', key: `${b.parameterKey}.design`, id: b.limitSetId, version: b.version },
        });
      }

      case 'WITHIN_RANGE': {
        const m = input.measurements[c.measurementKey!];
        if (!m) return out('NOT_EVALUABLE', `Measurement ${c.measurementKey} not recorded`);
        const r = c.range!;
        const lo = resolveLimit(input.ctx, r.parameterKey, r.lowLevel, input.at);
        if (!lo.ok) return out('NOT_EVALUABLE', `Limit ${r.parameterKey}.${r.lowLevel}: ${lo.reason} - ${lo.detail}`, { postValue: m.value });
        const hi = resolveLimit(input.ctx, r.parameterKey, r.highLevel, input.at);
        if (!hi.ok) return out('NOT_EVALUABLE', `Limit ${r.parameterKey}.${r.highLevel}: ${hi.reason} - ${hi.detail}`, { postValue: m.value });
        if (lo.value > hi.value) return out('NOT_EVALUABLE', `Approved range is inverted: ${r.lowLevel} ${fmt(lo.value)} > ${r.highLevel} ${fmt(hi.value)}`, { postValue: m.value });
        const below = m.value < lo.value;
        const above = m.value > hi.value;
        const bound = below ? lo : hi;
        return out(below || above ? 'FAIL' : 'PASS', `${c.measurementKey}=${fmt(m.value)} ${m.unit} within [${r.lowLevel} ${fmt(lo.value)}, ${r.highLevel} ${fmt(hi.value)}] ${hi.unit}: ${below ? 'below the range' : above ? 'above the range' : 'met'}`, {
          postValue: m.value, limitValue: bound.value, limitSource: { kind: 'LIMIT', key: `${bound.parameterKey}.${bound.level}`, id: bound.limitSetId, version: bound.version },
        });
      }

      case 'TARGET_TOLERANCE': {
        const m = input.measurements[c.measurementKey!];
        if (!m) return out('NOT_EVALUABLE', `Measurement ${c.measurementKey} not recorded`);
        const t = c.target!;
        const target = resolveSetting(input.ctx, t.targetSetting);
        if (!target.ok) return out('NOT_EVALUABLE', `Target ${t.targetSetting}: ${target.reason} - ${target.detail}`, { postValue: m.value });
        const tol = resolveSetting(input.ctx, t.toleranceSetting);
        if (!tol.ok) return out('NOT_EVALUABLE', `Tolerance ${t.toleranceSetting}: ${tol.reason} - ${tol.detail}`, { postValue: m.value });
        const mode = t.toleranceMode ?? 'ABSOLUTE';
        if (mode === 'PERCENT' && target.value === 0) return out('NOT_EVALUABLE', 'Percent tolerance undefined for a zero target', { postValue: m.value });
        const dev = mode === 'PERCENT' ? (Math.abs(m.value - target.value) / Math.abs(target.value)) * 100 : Math.abs(m.value - target.value);
        const pass = dev <= tol.value;
        return out(pass ? 'PASS' : 'FAIL', `${c.measurementKey}=${fmt(m.value)} vs approved target ${fmt(target.value)} ${target.unit}: deviation ${fmt(dev)}${mode === 'PERCENT' ? '%' : ` ${target.unit}`}, tolerance ${fmt(tol.value)}${mode === 'PERCENT' ? '%' : ` ${tol.unit}`}`, {
          postValue: m.value, limitValue: target.value, limitSource: { kind: 'SETTING', key: target.key, id: target.settingId, version: target.version },
        });
      }

      case 'TREND_STABLE': {
        const w = input.telemetryWindow;
        if (!w || w.status === 'PENDING') return out('PENDING', 'Post-maintenance observation window not yet complete');
        const tr = c.trend!;
        const max = resolveSetting(input.ctx, tr.maxRateSetting);
        if (!max.ok) return out('NOT_EVALUABLE', `Maximum rate ${tr.maxRateSetting}: ${max.reason} - ${max.detail}`);
        const slope = trendSlope((w.samples[tr.parameterKey] ?? []).filter((x) => x.quality === 'GOOD' && typeof x.value === 'number'));
        if (!slope.ok) return out('NOT_EVALUABLE', `Trend of ${tr.parameterKey} in the observation window: ${slope.reason}`);
        const dir = tr.direction ?? 'ANY';
        const rate = dir === 'INCREASE' ? slope.perHour : dir === 'DECREASE' ? -slope.perHour : Math.abs(slope.perHour);
        const pass = rate <= max.value;
        return out(pass ? 'PASS' : 'FAIL', `${tr.parameterKey} changing at ${fmt(slope.perHour)}/h over ${slope.samples} samples (${dir === 'ANY' ? 'either direction' : dir.toLowerCase()} counted); approved maximum ${fmt(max.value)} ${max.unit}: ${pass ? 'stable' : 'still changing'}`, {
          postValue: slope.perHour, limitValue: max.value, limitSource: { kind: 'SETTING', key: max.key, id: max.settingId, version: max.version },
        });
      }

      case 'TELEMETRY_STABLE': {
        const w = input.telemetryWindow;
        if (!w || w.status === 'PENDING') return out('PENDING', 'Post-maintenance observation window not yet complete');
        const pk = c.telemetry!.parameterKey;
        const samples = (w.samples[pk] ?? []).filter((s) => s.quality === 'GOOD' && typeof s.value === 'number');
        if (samples.length < (w.minSamples ?? 1)) return out('NOT_EVALUABLE', `${samples.length} good samples of ${pk} in the observation window`);
        const values = samples.map((s) => s.value as number);
        const checks: string[] = [];
        let fail = false;
        for (const [lvl, op] of [[c.telemetry!.limitLevelHigh, 'high'], [c.telemetry!.limitLevelLow, 'low']] as const) {
          if (!lvl) continue;
          const lim = resolveLimit(input.ctx, pk, lvl, input.at);
          if (!lim.ok) return out('NOT_EVALUABLE', `Limit ${pk}.${lvl}: ${lim.reason}`);
          const worst = op === 'high' ? Math.max(...values) : Math.min(...values);
          const breached = op === 'high' ? worst >= lim.value : worst < lim.value;
          if (breached) fail = true;
          checks.push(`${op === 'high' ? 'max' : 'min'} ${fmt(worst)} vs ${lvl} ${fmt(lim.value)} ${lim.unit}`);
        }
        return out(fail ? 'FAIL' : 'PASS', `${samples.length} samples of ${pk}: ${checks.join('; ')}`);
      }
    }
  });

  // ---- procedural completeness (verification status)
  const procedural = results.filter((r) => r.procedural && r.result !== 'NOT_APPLICABLE');
  const missingSteps = steps.filter((s) => s.required && !input.responses[s.key]?.completed).map((s) => s.key);
  const missingEvidence: string[] = [];
  for (const s of steps) {
    if (!s.required && !input.responses[s.key]?.completed) continue;
    for (const req of s.evidence ?? []) {
      if ((input.responses[s.key]?.evidence?.[req.kind] ?? 0) < req.minCount) missingEvidence.push(`${s.key}:${req.kind}`);
    }
  }
  const proceduralComplete = procedural.filter((r) => r.significance === 'PRIMARY').every((r) => r.result === 'PASS') && missingSteps.length === 0;

  let suggestedVerificationStatus: VerificationStatus;
  if (!input.submitted) suggestedVerificationStatus = 'NOT_SUBMITTED';
  else if (!proceduralComplete) suggestedVerificationStatus = 'INCOMPLETE';
  else suggestedVerificationStatus = proc.verification.supervisorReviewRequired ? 'PENDING_REVIEW' : 'VERIFIED';

  // ---- outcome (measurement criteria only)
  const measured = results.filter((r) => !r.procedural && r.result !== 'NOT_APPLICABLE');
  const primary = measured.filter((r) => r.significance === 'PRIMARY');
  const secondary = measured.filter((r) => r.significance === 'SECONDARY');
  const caveats: string[] = [];
  let outcome: OutcomeStatus;
  let outcomeExplanation: string;
  const list = (rs: CriterionEvaluation[]): string => rs.map((r) => r.criterionKey).join(', ');

  if (measured.length === 0) {
    outcome = 'INCONCLUSIVE';
    outcomeExplanation = 'No measurable acceptance criterion applied to this execution.';
  } else if (primary.some((r) => r.result === 'FAIL')) {
    outcome = 'UNSUCCESSFUL';
    outcomeExplanation = `Primary criteria not met: ${list(primary.filter((r) => r.result === 'FAIL'))}.`;
  } else if (primary.some((r) => r.result === 'PENDING')) {
    outcome = 'PENDING_MEASUREMENT';
    outcomeExplanation = `Awaiting: ${list(primary.filter((r) => r.result === 'PENDING'))}.`;
  } else if (primary.some((r) => r.result === 'NOT_EVALUABLE')) {
    outcome = 'INCONCLUSIVE';
    outcomeExplanation = `Primary criteria could not be evaluated: ${list(primary.filter((r) => r.result === 'NOT_EVALUABLE'))}.`;
  } else if (primary.length === 0) {
    outcome = 'INCONCLUSIVE';
    outcomeExplanation = 'No primary measurable criterion applied; secondary results alone cannot establish the outcome.';
  } else if (secondary.some((r) => r.result === 'PENDING')) {
    outcome = 'PENDING_MEASUREMENT';
    outcomeExplanation = `All primary criteria met; awaiting: ${list(secondary.filter((r) => r.result === 'PENDING'))}.`;
  } else if (secondary.some((r) => r.result === 'FAIL')) {
    outcome = 'PARTIALLY_SUCCESSFUL';
    outcomeExplanation = `All primary criteria met; secondary criteria not met: ${list(secondary.filter((r) => r.result === 'FAIL'))}.`;
  } else {
    outcome = 'SUCCESSFUL';
    outcomeExplanation = `All ${primary.length} primary and ${secondary.filter((r) => r.result === 'PASS').length} secondary measurable criteria met.`;
  }
  for (const r of secondary.filter((x) => x.result === 'NOT_EVALUABLE')) caveats.push(`${r.criterionKey}: ${r.explanation}`);

  const review = proc.verification.engineeringReview;
  const engineeringReviewRequired =
    review === 'ALWAYS' || (review === 'ON_FAILURE_OR_INCONCLUSIVE' && (outcome === 'UNSUCCESSFUL' || outcome === 'INCONCLUSIVE')) || openDefects.some((f) => f.defect === 'CRITICAL');

  return {
    procedureKey: proc.procedureKey,
    procedureVersion: proc.version,
    criteria: results,
    procedural: { complete: proceduralComplete, missingSteps, missingEvidence, openDefects },
    suggestedVerificationStatus,
    outcome,
    outcomeExplanation,
    caveats,
    engineeringReviewRequired,
  };
}

/** Raise findings automatically from SELECTION responses whose option carries a defect level. */
export function findingsFromResponses(proc: MaintenanceProcedure, configuration: Record<string, string>, responses: Record<string, StepResponse>): Finding[] {
  const out: Finding[] = [];
  for (const s of applicableForm(proc, configuration, responses).steps) {
    if (!s.options) continue;
    for (const opt of s.options.filter((o) => answerIn(responses[s.key]?.value, [o.value]))) {
      if (opt.defect && opt.defect !== 'NONE') out.push({ stepKey: s.key, defect: opt.defect, resolved: false, description: opt.label });
    }
  }
  return out;
}
