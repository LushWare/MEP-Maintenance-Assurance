import {
  PROCEDURAL_CRITERION_KINDS,
  type AcceptanceCriterion,
  type AssuranceExceptionCategory,
  type OutcomeClassification,
  type OutcomeStatus,
} from '@tscrm/assurance-contracts';
import type { ResolvedSetCriteria } from './acceptance-criteria';
import { assessComparability, usableComparability, validateMeasurement, type Comparability, type ComparabilityOptions, type MeasurementSnapshot } from './measurement-comparability';
import { compareValues, directionOf, type ChangeVerdict, type ValueComparison } from './outcome-comparison';
import type { CriterionEvaluation, CriterionResult, VerificationEvaluation } from './verification';

/**
 * Maintenance outcome classification (Phase 5, brief §10). Deterministic and explainable: it reads
 * the verification engine's criterion results, checks every measurement those results rest on, and
 * classes the outcome with the brief's rules:
 *
 *   SUCCESSFUL            every mandatory criterion passed on valid, comparable measurements;
 *                         steps, evidence and findings are in order; no optional criterion failed
 *   PARTIALLY_SUCCESSFUL  a mandatory criterion failed but its parameter measurably improved (and
 *                         any approved minimum improvement was met), or only optional criteria failed
 *   UNSUCCESSFUL          a mandatory criterion failed and its condition did not measurably improve
 *                         (or the approved minimum improvement was not met), or a major or critical
 *                         finding is unresolved
 *   INCONCLUSIVE          a mandatory criterion could not be evaluated (missing, invalid or
 *                         non-comparable measurement, unapproved value, missing evidence), or no
 *                         measurable mandatory criterion applies
 *   PENDING_VERIFICATION  the inspection is not submitted or a required observation window is open
 *
 * No AI takes part. Nothing here sets a status: the service applies the result through the status model.
 */

export interface CriterionMeta {
  source: 'PROCEDURE' | 'CRITERIA_SET';
  setKey?: string;
  version?: number;
  versionId?: string;
  mandatory?: boolean;
}

export interface CriterionAssessment extends CriterionEvaluation {
  source: CriterionMeta['source'];
  setKey: string | null;
  setVersion: number | null;
  mandatory: boolean;
  /** The engine's result before the measurement checks (differs when a check made it NOT_EVALUABLE). */
  engineResult: CriterionResult;
  preKey: string | null;
  postKey: string | null;
  comparability: Comparability | null;
  comparison: ValueComparison | null;
  /** Whether the judged parameter improved, for a failed mandatory criterion (partial vs unsuccessful). */
  improvement: ChangeVerdict | 'NOT_SUFFICIENT' | null;
}

export interface ExceptionDraft {
  category: AssuranceExceptionCategory;
  /** Criterion or measurement key the exception is about ('*' for the record). */
  subjectKey: string;
  detail: string;
  /** Prevents a SUCCESSFUL classification while open. */
  blocking: boolean;
  followUp: 'REQUEST_MEASUREMENT' | 'CONFIGURE_APPROVED_VALUES' | 'PROVIDE_EVIDENCE' | 'INSTRUMENT_CHECK' | 'ENGINEERING_REVIEW' | 'FOLLOW_UP_MAINTENANCE' | 'AREA_INVESTIGATION';
  assignedRole: 'TECHNICIAN' | 'MAINTENANCE_SUPERVISOR' | 'HVAC_ENGINEER' | 'FACILITY_MANAGER';
}

export interface OutcomeAssessment {
  classification: OutcomeClassification;
  /** What the record's outcome status becomes (PENDING_VERIFICATION -> PENDING_MEASUREMENT). */
  outcome: OutcomeStatus;
  explanation: string;
  criteria: CriterionAssessment[];
  passed: string[];
  failed: string[];
  notEvaluated: string[];
  notApplicable: string[];
  pending: string[];
  measurements: {
    used: { measurementKey: string; revision: number | null; measurementId: string | null; criteria: string[] }[];
    rejected: { measurementKey: string; revision: number | null; measurementId: string | null; reason: string }[];
  };
  exceptions: ExceptionDraft[];
  caveats: string[];
  engineeringReviewRequired: boolean;
}

export interface AssessmentInput {
  evaluation: VerificationEvaluation;
  /** Merged criteria (procedure, then pinned sets) the evaluation ran on. */
  criteria: AcceptanceCriterion[];
  meta?: Record<string, CriterionMeta>;
  unresolved?: ResolvedSetCriteria['unresolved'];
  /** Current (latest revision) measurement of each key. */
  measurements: MeasurementSnapshot[];
  /** Earlier revisions, reported as superseded. */
  superseded?: MeasurementSnapshot[];
  submitted: boolean;
  engineeringReview: 'ALWAYS' | 'ON_FAILURE_OR_INCONCLUSIVE' | 'NEVER';
  comparability?: ComparabilityOptions;
  /** Parameters with an open sensor or communication anomaly (monitoring-service). */
  sensorFaults?: { parameterKeys: string[]; detail: string }[];
}

const MEASURED_KEYS = (c: AcceptanceCriterion): (string | undefined)[] => [c.measurementKey, c.preMeasurementKey, c.postMeasurementKey];
const POST_ONLY = new Set(['WITHIN_LIMIT', 'WITHIN_RANGE', 'TARGET_TOLERANCE', 'BASELINE_TOLERANCE']);

/** Exception category and follow-up from a NOT_EVALUABLE explanation of the engine (its wording is code, see verification.ts). */
export function exceptionFor(explanation: string, primary: boolean): Pick<ExceptionDraft, 'category' | 'followUp' | 'assignedRole'> {
  const e = explanation;
  if (/sensor|data quality BAD|no samples|good samples of|not a finite/i.test(e)) return { category: /sensor|samples/i.test(e) ? 'SENSOR_FAULT' : 'INVALID_MEASUREMENT', followUp: /sensor|samples/i.test(e) ? 'INSTRUMENT_CHECK' : 'REQUEST_MEASUREMENT', assignedRole: 'TECHNICIAN' };
  if (/calibration/i.test(e)) return { category: 'ENGINEERING_REVIEW_REQUIRED', followUp: 'ENGINEERING_REVIEW', assignedRole: 'HVAC_ENGINEER' };
  if (/operating point|operating state|was taken while|operating condition|Operating states differ/i.test(e)) return { category: 'INCOMPATIBLE_OPERATING_CONDITION', followUp: 'REQUEST_MEASUREMENT', assignedRole: 'TECHNICIAN' };
  if (/baseline/i.test(e)) return { category: 'MISSING_BASELINE', followUp: 'CONFIGURE_APPROVED_VALUES', assignedRole: 'HVAC_ENGINEER' };
  if (/UNCONFIGURED|NOT_APPROVED|LEVEL_NOT_SET|NOT_VALID_AT_TIME|range is inverted|undefined for a zero/i.test(e)) return { category: 'MISSING_ACCEPTANCE_CRITERIA', followUp: 'CONFIGURE_APPROVED_VALUES', assignedRole: 'HVAC_ENGINEER' };
  if (/not recorded|Needs both|no step of|no response|No pre|No post|is ambiguous|older than|later than/i.test(e)) return { category: 'MISSING_MEASUREMENT', followUp: 'REQUEST_MEASUREMENT', assignedRole: 'TECHNICIAN' };
  if (/evidence/i.test(e)) return { category: 'MISSING_EVIDENCE', followUp: 'PROVIDE_EVIDENCE', assignedRole: 'TECHNICIAN' };
  return { category: 'ENGINEERING_REVIEW_REQUIRED', followUp: 'ENGINEERING_REVIEW', assignedRole: primary ? 'HVAC_ENGINEER' : 'MAINTENANCE_SUPERVISOR' };
}

export function assessOutcome(input: AssessmentInput): OutcomeAssessment {
  const byKey = new Map(input.measurements.map((m) => [m.measurementKey, m]));
  const defs = new Map(input.criteria.map((c) => [c.criterionKey, c]));
  const caveats = [...input.evaluation.caveats];
  const exceptions: ExceptionDraft[] = [];
  const addException = (x: ExceptionDraft) => { if (!exceptions.some((y) => y.category === x.category && y.subjectKey === x.subjectKey)) exceptions.push(x); };

  // ---- 1. criterion results, checked against the measurements they rest on
  const criteria: CriterionAssessment[] = input.evaluation.criteria.map((r) => {
    const def = defs.get(r.criterionKey);
    const meta = input.meta?.[r.criterionKey] ?? { source: 'PROCEDURE' as const };
    const mandatory = r.significance === 'PRIMARY';
    let postKey: string | null = null;
    let preKey: string | null = null;
    if (def && !r.procedural) {
      if (def.kind === 'IMPROVEMENT') { preKey = def.preMeasurementKey ?? null; postKey = def.postMeasurementKey ?? null; }
      else if (POST_ONLY.has(def.kind)) {
        postKey = def.measurementKey ?? null;
        const post = postKey ? byKey.get(postKey) : undefined;
        // The pre-maintenance reading of the same parameter (and component / location), for the change.
        const pre = post?.parameterKey ? input.measurements.find((m) => m.phase === 'PRE' && m.parameterKey === post.parameterKey && (m.componentId ?? null) === (post.componentId ?? null) && (!m.location || !post.location || m.location === post.location)) : undefined;
        preKey = pre?.measurementKey ?? null;
      }
    }
    const base: CriterionAssessment = {
      ...r, source: meta.source, setKey: meta.setKey ?? null, setVersion: meta.version ?? null, mandatory, engineResult: r.result,
      preKey, postKey, comparability: null, comparison: null, improvement: null,
    };
    if (!def || r.procedural || r.result === 'NOT_APPLICABLE' || r.result === 'PENDING') return base;
    // A criterion on a follow-up observation not taken yet is pending, not missing.
    const awaiting = MEASURED_KEYS(def).filter((k): k is string => !!k && k.startsWith('followup.') && !byKey.has(k));
    if (awaiting.length && r.result === 'NOT_EVALUABLE') return { ...base, result: 'PENDING', explanation: `Awaiting follow-up observation ${awaiting.join(', ')}` };

    // Each measurement the result used must be valid on its own.
    for (const k of MEASURED_KEYS(def)) {
      const m = k ? byKey.get(k) : undefined;
      if (!m) continue;
      const problems = validateMeasurement(m).filter((c) => c.result === 'FAIL' || c.result === 'REVIEW');
      if (problems.length && (r.result === 'PASS' || r.result === 'FAIL')) {
        return { ...base, result: 'NOT_EVALUABLE', explanation: `Not evaluated: ${problems.map((p) => p.detail).join('; ')} (the engine's reading was ${r.result})` };
      }
    }
    // The change from before to after, when both exist.
    const pre = preKey ? byKey.get(preKey) : undefined;
    const post = postKey ? byKey.get(postKey) : undefined;
    if (pre || post) {
      const comp = assessComparability(pre, post, input.comparability);
      base.comparability = comp;
      if (comp.normalized && usableComparability(comp.status)) {
        base.comparison = compareValues(comp.normalized.pre, comp.normalized.post, {
          unit: comp.normalized.unit, direction: directionOf(def), preUncertainty: comp.normalized.preUncertainty, postUncertainty: comp.normalized.postUncertainty,
          target: def.kind === 'BASELINE_TOLERANCE' || def.kind === 'TARGET_TOLERANCE' ? r.limitValue : undefined,
          low: def.kind === 'WITHIN_RANGE' && r.limitValue !== null && r.postValue !== null && r.postValue < r.limitValue ? r.limitValue : undefined,
          high: def.kind === 'WITHIN_RANGE' && r.limitValue !== null && (r.postValue === null || r.postValue >= r.limitValue) ? r.limitValue : undefined,
        });
      }
      // An improvement criterion rests on the pair: a pair that cannot be compared cannot pass or fail.
      if (def.kind === 'IMPROVEMENT' && !usableComparability(comp.status) && (r.result === 'PASS' || r.result === 'FAIL')) {
        return { ...base, result: 'NOT_EVALUABLE', explanation: `Not evaluated: before and after are ${comp.status.replaceAll('_', ' ').toLowerCase()} (${comp.reasons.join('; ')})` };
      }
      if (comp.status === 'COMPARABLE_WITH_LIMITATIONS' && (r.result === 'PASS' || r.result === 'FAIL')) caveats.push(`${r.criterionKey}: compared with limitations: ${comp.reasons.join('; ')}`);
    }
    return base;
  });

  // Set criteria that could not be put to the engine.
  for (const u of input.unresolved ?? []) {
    criteria.push({
      criterionKey: u.criterionKey, label: u.label, kind: 'WITHIN_LIMIT', significance: u.mandatory ? 'PRIMARY' : 'SECONDARY', procedural: false,
      result: u.result, engineResult: u.result, preValue: null, postValue: null, limitValue: null, limitSource: null, explanation: `${u.result === 'NOT_APPLICABLE' ? 'Not applicable' : 'Not evaluated'}: ${u.reason}`,
      source: 'CRITERIA_SET', setKey: u.setKey, setVersion: u.version, mandatory: u.mandatory, preKey: null, postKey: null, comparability: null, comparison: null, improvement: null,
    });
  }

  // ---- 2. did the condition of a failed mandatory criterion improve?
  const measured = criteria.filter((c) => !c.procedural && c.result !== 'NOT_APPLICABLE');
  const primary = measured.filter((c) => c.mandatory);
  const secondary = measured.filter((c) => !c.mandatory);
  const improvementCriteria = criteria.filter((c) => defs.get(c.criterionKey)?.kind === 'IMPROVEMENT' && c.result !== 'NOT_APPLICABLE');
  for (const f of primary.filter((c) => c.result === 'FAIL')) {
    const kind = defs.get(f.criterionKey)?.kind;
    if (kind === 'IMPROVEMENT') { f.improvement = 'NOT_SUFFICIENT'; continue; }
    // An approved improvement criterion on the same measurement decides "substantially" for us.
    const i = improvementCriteria.find((x) => x.postKey && x.postKey === f.postKey);
    if (i && (i.result === 'PASS' || i.result === 'FAIL')) { f.improvement = i.result === 'PASS' ? 'IMPROVED' : 'NOT_SUFFICIENT'; continue; }
    f.improvement = f.comparison?.verdict ?? 'NOT_DETERMINED';
  }

  // ---- 3. procedural state, findings, sensor faults
  const proc = input.evaluation.procedural;
  const procPrimary = criteria.filter((c) => c.procedural && c.mandatory && c.result !== 'NOT_APPLICABLE');
  const defect = procPrimary.find((c) => defs.get(c.criterionKey)?.kind === 'NO_OPEN_DEFECT' && c.result === 'FAIL');
  const missingEvidence = proc.missingEvidence.length > 0 || procPrimary.some((c) => defs.get(c.criterionKey)?.kind === 'EVIDENCE_PRESENT' && c.result === 'FAIL');
  const missingSteps = proc.missingSteps.length > 0 || procPrimary.some((c) => defs.get(c.criterionKey)?.kind === 'STEPS_COMPLETED' && c.result === 'FAIL');
  const usedParams = new Set(measured.flatMap((c) => [c.preKey, c.postKey]).filter((k): k is string => !!k).map((k) => byKey.get(k)?.parameterKey).filter((p): p is string => !!p));
  for (const s of input.sensorFaults ?? []) {
    const hit = s.parameterKeys.filter((p) => usedParams.has(p));
    if (hit.length) addException({ category: 'SENSOR_FAULT', subjectKey: hit.join(','), detail: s.detail, blocking: true, followUp: 'INSTRUMENT_CHECK', assignedRole: 'TECHNICIAN' });
  }

  // ---- 4. classification
  const list = (rs: CriterionAssessment[]) => rs.map((r) => r.criterionKey).join(', ');
  const failedPrimary = primary.filter((c) => c.result === 'FAIL');
  let classification: OutcomeClassification;
  let explanation: string;
  if (!input.submitted) {
    classification = 'PENDING_VERIFICATION';
    explanation = 'The inspection has not been submitted.';
  } else if (failedPrimary.length) {
    const improved = failedPrimary.every((c) => c.improvement === 'IMPROVED');
    classification = improved ? 'PARTIALLY_SUCCESSFUL' : 'UNSUCCESSFUL';
    explanation = improved
      ? `Mandatory criteria not met although the condition measurably improved: ${failedPrimary.map((c) => `${c.criterionKey} (${c.comparison?.explanation ?? 'improvement criterion met'})`).join('; ')}.`
      : `Mandatory criteria not met and the condition did not measurably improve: ${failedPrimary.map((c) => `${c.criterionKey} (${c.improvement === 'NOT_SUFFICIENT' ? 'approved improvement not achieved' : c.comparison?.explanation ?? 'no comparable pre-maintenance reading'})`).join('; ')}.`;
  } else if (defect) {
    classification = 'UNSUCCESSFUL';
    explanation = `Unresolved major or critical findings: ${defect.explanation}.`;
  } else if (primary.some((c) => c.result === 'PENDING')) {
    classification = 'PENDING_VERIFICATION';
    explanation = `Awaiting: ${list(primary.filter((c) => c.result === 'PENDING'))}.`;
  } else if (primary.length === 0) {
    classification = 'INCONCLUSIVE';
    explanation = 'No measurable mandatory acceptance criterion applies; the outcome cannot be established from optional criteria or procedure completion.';
    addException({ category: 'MISSING_ACCEPTANCE_CRITERIA', subjectKey: '*', detail: explanation, blocking: true, followUp: 'CONFIGURE_APPROVED_VALUES', assignedRole: 'HVAC_ENGINEER' });
  } else if (primary.some((c) => c.result === 'NOT_EVALUABLE')) {
    classification = 'INCONCLUSIVE';
    explanation = `Mandatory criteria could not be evaluated: ${primary.filter((c) => c.result === 'NOT_EVALUABLE').map((c) => `${c.criterionKey} (${c.explanation})`).join('; ')}.`;
  } else if (missingEvidence || missingSteps) {
    classification = 'INCONCLUSIVE';
    explanation = `Measured criteria met, but required ${[missingSteps && 'steps', missingEvidence && 'evidence'].filter(Boolean).join(' and ')} are missing: ${[...proc.missingSteps, ...proc.missingEvidence].join(', ') || list(procPrimary.filter((c) => c.result === 'FAIL'))}.`;
  } else if (exceptions.some((x) => x.blocking)) {
    classification = 'INCONCLUSIVE';
    explanation = `Measured criteria met, but the readings rest on instrumentation with open faults: ${exceptions.filter((x) => x.blocking).map((x) => x.detail).join('; ')}.`;
  } else if (secondary.some((c) => c.result === 'FAIL')) {
    classification = 'PARTIALLY_SUCCESSFUL';
    explanation = `All ${primary.length} mandatory criteria met; optional criteria not met: ${list(secondary.filter((c) => c.result === 'FAIL'))}.`;
  } else if (secondary.some((c) => c.result === 'PENDING')) {
    classification = 'PENDING_VERIFICATION';
    explanation = `All mandatory criteria met; awaiting: ${list(secondary.filter((c) => c.result === 'PENDING'))}.`;
  } else {
    classification = 'SUCCESSFUL';
    explanation = `All ${primary.length} mandatory and ${secondary.filter((c) => c.result === 'PASS').length} optional measured criteria met on valid measurements; required steps and evidence complete.`;
  }

  // ---- 5. exceptions for what stands in the way
  for (const c of measured.filter((x) => x.result === 'NOT_EVALUABLE')) addException({ ...exceptionFor(c.explanation, c.mandatory), subjectKey: c.criterionKey, detail: `${c.label}: ${c.explanation}`, blocking: c.mandatory });
  for (const c of failedPrimary) addException({ category: 'FAILED_ACCEPTANCE_CRITERION', subjectKey: c.criterionKey, detail: `${c.label}: ${c.explanation}`, blocking: true, followUp: 'FOLLOW_UP_MAINTENANCE', assignedRole: 'HVAC_ENGINEER' });
  for (const c of secondary.filter((x) => x.result === 'FAIL')) addException({ category: 'FAILED_ACCEPTANCE_CRITERION', subjectKey: c.criterionKey, detail: `${c.label} (optional): ${c.explanation}`, blocking: false, followUp: 'ENGINEERING_REVIEW', assignedRole: 'MAINTENANCE_SUPERVISOR' });
  if (missingEvidence) addException({ category: 'MISSING_EVIDENCE', subjectKey: proc.missingEvidence.join(',') || '*', detail: `Required evidence missing: ${proc.missingEvidence.join(', ') || 'see the evidence criteria'}`, blocking: true, followUp: 'PROVIDE_EVIDENCE', assignedRole: 'TECHNICIAN' });
  for (const c of measured.filter((x) => x.comparability?.status === 'REQUIRES_ENGINEERING_REVIEW')) addException({ category: 'ENGINEERING_REVIEW_REQUIRED', subjectKey: c.criterionKey, detail: `${c.label}: ${c.comparability!.reasons.join('; ')}`, blocking: c.mandatory && c.result === 'NOT_EVALUABLE', followUp: 'ENGINEERING_REVIEW', assignedRole: 'HVAC_ENGINEER' });

  // ---- 6. measurements used and rejected
  const used = new Map<string, string[]>();
  const rejected: OutcomeAssessment['measurements']['rejected'] = [];
  for (const c of criteria) {
    const def = defs.get(c.criterionKey);
    if (!def || c.procedural) continue;
    for (const k of [...MEASURED_KEYS(def), c.preKey].filter((x): x is string => !!x)) {
      if (!byKey.has(k)) continue;
      if (c.result === 'PASS' || c.result === 'FAIL') used.set(k, [...new Set([...(used.get(k) ?? []), c.criterionKey])]);
    }
  }
  for (const m of input.measurements) {
    const problems = validateMeasurement(m).filter((x) => x.result === 'FAIL' || x.result === 'REVIEW');
    if (problems.length) { rejected.push({ measurementKey: m.measurementKey, revision: m.revision ?? null, measurementId: m.measurementId ?? null, reason: problems.map((p) => p.detail).join('; ') }); used.delete(m.measurementKey); }
  }
  for (const c of criteria) {
    if (c.comparability && !usableComparability(c.comparability.status) && c.comparability.status !== 'INSUFFICIENT_DATA' && c.preKey && !rejected.some((x) => x.measurementKey === c.preKey)) {
      rejected.push({ measurementKey: c.preKey, revision: byKey.get(c.preKey)?.revision ?? null, measurementId: byKey.get(c.preKey)?.measurementId ?? null, reason: `not compared with ${c.postKey}: ${c.comparability.reasons.join('; ')}` });
    }
  }
  for (const m of input.superseded ?? []) rejected.push({ measurementKey: m.measurementKey, revision: m.revision ?? null, measurementId: m.measurementId ?? null, reason: 'superseded by a later revision (kept, not used)' });

  const outcome: OutcomeStatus = classification === 'PENDING_VERIFICATION' ? 'PENDING_MEASUREMENT' : classification;
  const engineeringReviewRequired =
    input.engineeringReview === 'ALWAYS' ||
    (input.engineeringReview === 'ON_FAILURE_OR_INCONCLUSIVE' && (classification === 'UNSUCCESSFUL' || classification === 'INCONCLUSIVE' || failedPrimary.length > 0)) ||
    proc.openDefects.some((f) => f.defect === 'CRITICAL') ||
    exceptions.some((x) => x.category === 'ENGINEERING_REVIEW_REQUIRED' && x.blocking);

  const by = (r: CriterionResult) => criteria.filter((c) => c.result === r).map((c) => c.criterionKey);
  return {
    classification, outcome, explanation, criteria,
    passed: by('PASS'), failed: by('FAIL'), notEvaluated: by('NOT_EVALUABLE'), notApplicable: by('NOT_APPLICABLE'), pending: by('PENDING'),
    measurements: { used: [...used].map(([k, cs]) => ({ measurementKey: k, revision: byKey.get(k)?.revision ?? null, measurementId: byKey.get(k)?.measurementId ?? null, criteria: cs })), rejected },
    exceptions, caveats: [...new Set(caveats)], engineeringReviewRequired,
  };
}

/** Procedural criteria are not part of the outcome; exported for the screens. */
export const isProceduralKind = (k: string): boolean => (PROCEDURAL_CRITERION_KINDS as readonly string[]).includes(k);
